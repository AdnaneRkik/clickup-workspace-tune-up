// Keeps the workspace clean after the tune-up. ClickUp calls it when a task changes.
// Started work without an owner or a date gets one comment and the tag "needs info".
// When the task is complete, the tag goes away again.
//
// It can not loop on its own changes: it looks at the task as it is now, not at the event.
// After its own change the task already has the tag, so there is nothing left to do.

import { missingInfo } from './check.js?v=9beb5273';
import { toTask } from './read.js?v=9beb5273';

export const EVENTS = ['taskCreated', 'taskUpdated', 'taskStatusUpdated', 'taskAssigneeUpdated', 'taskDueDateUpdated', 'taskMoved'];

const answer = (status, text) => new Response(text, { status });

/** ClickUp signs the raw body: HMAC SHA-256 in hex, in the header X-Signature. */
export async function isSigned(body, signature, secret) {
  if (!secret || !/^[0-9a-f]{64}$/i.test(signature ?? '')) return false;
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.match(/../g), h => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', key, bytes, text.encode(body));
}

export function commentText(missing, tag) {
  const what = missing.length === 2 ? 'an owner and a due date' : missing[0] === 'owner' ? 'an owner' : 'a due date';
  return `Work on this task has started, but it still needs ${what}. The tag "${tag}" goes away by itself when this is filled in.`;
}

/**
 * @param store  { claim(key) -> true for the first caller only, release(key) }
 */
export function createGuard({ client, secret, store, rules }) {
  const tag = rules.guardTag;
  const isOurs = comment => comment.comment_text.includes(`The tag "${tag}" goes away by itself`);

  async function look(taskId) {
    let raw;
    try { raw = await client.task(taskId); } catch (error) { if (error.status === 404) return 'the task is gone'; throw error; }
    const task = toTask(raw);
    const missing = missingInfo(task, rules);
    const tagged = task.tags.includes(tag);

    if (missing.length === 0) {
      if (!tagged) return 'nothing to do';
      await client.removeTag(taskId, tag);
      return 'complete, tag removed';
    }
    if (tagged) return 'already marked';

    const key = `comment:${taskId}`;
    if (await store.claim(key)) {
      try {
        // Also look in ClickUp, for the case that an earlier try got no answer.
        if (!(await client.comments(taskId)).some(isOurs)) await client.addComment(taskId, commentText(missing, tag));
      } catch (error) {
        await store.release(key);
        throw error;
      }
    }
    const spaceId = raw.space.id;
    if (!(await client.spaceTags(spaceId)).some(t => t.name === tag)) await client.createSpaceTag(spaceId, tag);
    await client.addTag(taskId, tag);
    return `marked, needs ${missing.join(' and ')}`;
  }

  return async function handle(request) {
    if (request.method !== 'POST') return answer(405, 'POST only');
    const body = await request.text();
    // Not 401 and not 410: ClickUp switches a webhook off at once when it gets one of those.
    if (!(await isSigned(body, request.headers.get('X-Signature'), secret))) return answer(403, 'wrong signature');

    let event;
    try { event = JSON.parse(body); } catch { return answer(400, 'not JSON'); }
    if (!EVENTS.includes(event.event) || !event.task_id) return answer(200, 'not for the guard');

    // One change can arrive several times, and as two events with the same history id.
    const keys = (event.history_items ?? []).map(h => `event:${event.webhook_id}:${h.id}`);
    const claimed = [];
    for (const key of keys) if (await store.claim(key)) claimed.push(key);
    if (keys.length && !claimed.length) return answer(200, 'seen before');

    try {
      return answer(200, await look(String(event.task_id)));
    } catch (error) {
      // Give the event back, so the next try of ClickUp (it tries five times) is not seen as a repeat.
      for (const key of claimed) await store.release(key);
      return answer(500, 'try again later');
    }
  };
}

export function memoryStore() {
  const seen = new Set();
  return {
    claim: async key => !seen.has(key) && Boolean(seen.add(key)),
    release: async key => { seen.delete(key); }
  };
}

/** For Cloudflare D1. Table: CREATE TABLE seen (key TEXT PRIMARY KEY, at INTEGER NOT NULL) */
export function d1Store(db, now = Date.now) {
  return {
    claim: async key => (await db.prepare('INSERT OR IGNORE INTO seen (key, at) VALUES (?, ?)').bind(key, now()).run()).meta.changes === 1,
    release: async key => { await db.prepare('DELETE FROM seen WHERE key = ?').bind(key).run(); }
  };
}
