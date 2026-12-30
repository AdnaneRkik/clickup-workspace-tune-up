// Puts back what apply changed, newest change first. It looks at each task before it touches it:
//   still as we left it        -> put the old value back
//   already the old value      -> nothing to do (also when the program stopped halfway)
//   something else             -> a person changed it since, so leave it alone

import { readLive, sameSet } from './live.mjs';

/** @param log all entries of the undo file, in the order they were written. */
export async function undo(client, log) {
  const sent = new Map(log.filter(e => e.state === 'sent').map(e => [e.n, e]));
  // A tag change is two writes (add, remove), so also know the tags from before the first one.
  const firstTags = new Map();
  for (const e of log) if (e.state === 'start' && e.op.startsWith('tag-') && !firstTags.has(e.taskId)) firstTags.set(e.taskId, e.before);
  const results = [];

  for (const e of log.filter(x => x.state === 'start').toSorted((a, b) => b.n - a.n)) {
    const say = (status, text) => results.push({ n: e.n, stepId: e.stepId, op: e.op, taskId: e.taskId, status, text });
    try {
      const live = await readLive(client, e.taskId);
      if (!live) { say('skipped', 'The task is gone.'); continue; }
      const personChanged = what => say('skipped', `Somebody changed the ${what} since. Left alone.`);
      const already = () => say('nothing-to-do', 'Already the old value.');
      const check = async isBack => (isBack(await readLive(client, e.taskId)) ? say('undone', 'Put back and read back.') : say('failed', 'The old value does not show when the task is read back.'));

      if (e.op === 'owner') {
        if (sameSet(live.ownerIds, e.before)) already();
        else if (!sameSet(live.ownerIds, e.after)) personChanged('owner');
        else {
          await client.updateTask(e.taskId, { assignees: { add: [], rem: e.after.filter(id => !e.before.includes(id)).map(Number) } });
          await check(t => sameSet(t.ownerIds, e.before));
        }
      } else if (e.op === 'tag-add' || e.op === 'tag-remove') {
        if (sameSet(live.tags, e.before) || sameSet(live.tags, firstTags.get(e.taskId))) already();
        else if (!sameSet(live.tags, e.after)) personChanged('tags');
        else {
          await (e.op === 'tag-add' ? client.removeTag(e.taskId, e.tag) : client.addTag(e.taskId, e.tag));
          await check(t => sameSet(t.tags, e.before));
        }
      } else if (e.op === 'status') {
        if (live.status.name === e.before) already();
        else if (live.status.name !== e.after) personChanged('status');
        else {
          await client.updateTask(e.taskId, { status: e.before });
          await check(t => t.status.name === e.before);
        }
      } else if (e.op === 'move') {
        if (live.listId === e.before.listId) already();
        else if (live.listId !== e.after.listId) personChanged('list');
        else if (live.status.name !== e.after.status) personChanged('status');
        else {
          const mapping = e.after.status === e.before.status ? {} : { status_mappings: [{ source_status: e.after.status, destination_status: e.before.status }] };
          await client.moveTask(e.teamId, e.taskId, e.before.listId, mapping);
          await check(t => t.listId === e.before.listId && t.status.name === e.before.status);
        }
      } else if (e.op === 'link') {
        if (!live.links.includes(e.otherId)) already();
        else {
          await client.deleteLink(e.taskId, e.otherId);
          await check(t => !t.links.includes(e.otherId));
        }
      } else if (e.op === 'comment') {
        const id = sent.get(e.n)?.commentId;
        const find = async () => (await client.comments(e.taskId)).find(c => (id ? String(c.id) === id : c.comment_text.trim() === e.text));
        const comment = await find();
        if (!comment) already();
        else if (comment.comment_text.trim() !== e.text || Number(comment.reply_count ?? 0) > 0) personChanged('comment');
        else {
          await client.deleteComment(comment.id);
          if (await find()) say('failed', 'The comment is still there.'); else say('undone', 'Comment removed.');
        }
      }
    } catch (error) {
      say('failed', error.message);
    }
  }
  return results;
}
