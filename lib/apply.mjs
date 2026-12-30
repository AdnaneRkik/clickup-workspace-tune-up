// Carries out the steps a person approved. For each step: read the task again, skip it if somebody changed it,
// write the old value to the undo file, change it, and read it back.

import { allTasks, isFinished } from './check.mjs';
import { readLive, differences, sameSet } from './live.mjs';

/**
 * @param save  async (entry) => void. Must store the entry before it returns. It is called BEFORE each write.
 * @returns one result for each approved step: { stepId, status: 'done' | 'skipped' | 'failed' | 'not-started', text }
 */
export async function applyPlan(client, snapshot, steps, { approved, save, now = Date.now }) {
  if (!(approved instanceof Set)) throw new Error('approved must be a Set of step ids.');
  if (typeof save !== 'function') throw new Error('Without a place for the undo file nothing is changed.');

  const known = new Map(allTasks(snapshot).map(x => [x.task.id, { ...x.task, listId: x.list.id }]));
  const touched = new Set();
  const results = [];
  let entryNo = 0;
  let stopped = false;

  // Write one thing. The undo entry goes first, so a crash can never leave an unknown change.
  async function write(step, entry, action) {
    const n = ++entryNo;
    await save({ n, stepId: step.id, state: 'start', at: now(), ...entry });
    touched.add(entry.taskId);
    let extra = {};
    try {
      extra = (await action()) ?? {};
    } catch (error) {
      // No clear answer: the read back below shows what really happened. Never send the write again.
      if (!error.unsure) throw error;
    }
    await save({ n, stepId: step.id, state: 'sent', at: now(), ...extra });
  }

  /** Null if the task is still as we know it, else the reason to skip. */
  async function changedSince(taskId) {
    const live = await readLive(client, taskId);
    if (!live) return { reason: 'the task is gone' };
    const before = known.get(taskId);
    const diff = differences(before, live);
    if (diff.length) return { reason: `somebody changed it since the snapshot (${diff.join(', ')})` };
    if (!touched.has(taskId) && live.updated !== before.updated) return { reason: 'somebody worked on it since the snapshot' };
    return { live };
  }

  const kinds = {
    async assign(step, live) {
      const { taskId } = step.target;
      const add = step.change.addOwnerIds;
      await write(step, { op: 'owner', taskId, before: live.ownerIds, after: [...live.ownerIds, ...add] },
        async () => { await client.updateTask(taskId, { assignees: { add: add.map(Number), rem: [] } }); });
      return after => sameSet(after.ownerIds, [...live.ownerIds, ...add]);
    },

    async retag(step, live) {
      const { taskId } = step.target;
      let tags = live.tags;
      // The new tag goes on first, so the task is never without one.
      for (const tag of step.change.addTags) {
        const next = [...tags, tag];
        await write(step, { op: 'tag-add', taskId, tag, before: tags, after: next }, async () => { await client.addTag(taskId, tag); });
        tags = next;
      }
      for (const tag of step.change.removeTags) {
        const next = tags.filter(t => t !== tag);
        await write(step, { op: 'tag-remove', taskId, tag, before: tags, after: next }, async () => { await client.removeTag(taskId, tag); });
        tags = next;
      }
      return after => sameSet(after.tags, tags);
    },

    async move(step, live) {
      const { taskId } = step.target;
      const c = step.change;
      const statusAfter = c.statusTo ?? c.statusFrom;
      const options = {};
      if (c.statusTo) options.status_mappings = [{ source_status: c.statusFrom, destination_status: c.statusTo }];
      if (c.bringFieldIds.length) Object.assign(options, { move_custom_fields: true, custom_fields_to_move: c.bringFieldIds });
      await write(step, { op: 'move', taskId, teamId: snapshot.workspace.id, before: { listId: c.fromListId, status: c.statusFrom }, after: { listId: c.toListId, status: statusAfter } },
        async () => { await client.moveTask(snapshot.workspace.id, taskId, c.toListId, options); });
      return after => differences({ ...live, listId: c.toListId, status: { name: statusAfter } }, after).length === 0;
    },

    async 'close-duplicate'(step, live) {
      const { taskId } = step.target;
      const { keepTaskId, comment, statusTo } = step.change;
      const wasLinked = live.links.includes(keepTaskId);
      if (!wasLinked) {
        touched.add(keepTaskId);
        await write(step, { op: 'link', taskId, otherId: keepTaskId }, async () => { await client.addLink(taskId, keepTaskId); });
      }
      await write(step, { op: 'comment', taskId, text: comment }, async () => ({ commentId: String((await client.addComment(taskId, comment)).id) }));
      await write(step, { op: 'status', taskId, before: live.status.name, after: statusTo }, async () => { await client.updateTask(taskId, { status: statusTo }); });
      return async after => after.status.name === statusTo && after.links.includes(keepTaskId)
        && (await client.comments(taskId)).some(c => c.comment_text.trim() === comment);
    }
  };

  for (const step of steps) {
    if (!approved.has(step.id)) continue;
    const say = (status, text) => results.push({ stepId: step.id, status, text });
    if (stopped) { say('not-started', 'An earlier step failed, so the run stopped.'); continue; }
    if (step.needs !== 'approval') { say('skipped', 'Only a person can do this one.'); continue; }

    try {
      const { live, reason } = await changedSince(step.target.taskId);
      if (reason) { say('skipped', `Skipped: ${reason}.`); continue; }
      if (step.kind === 'close-duplicate') {
        // The task that stays must still be there and open. Else both copies would be gone.
        const keep = await changedSince(step.change.keepTaskId);
        if (keep.reason) { say('skipped', `Skipped: the task to keep is not the same any more: ${keep.reason}.`); continue; }
        if (isFinished(keep.live)) { say('skipped', 'Skipped: the task to keep is finished.'); continue; }
        // Files and comments are not in the snapshot, so look now. Closing would hide them.
        const attached = [...(live.attached ?? []), ...((await client.comments(live.id)).length ? ['comment'] : [])];
        if (attached.length) { say('skipped', `Skipped: the copy has its own ${attached.join(', ')}. A person has to look first.`); continue; }
      }

      const isRight = await kinds[step.kind](step, live);
      const after = await readLive(client, step.target.taskId);
      if (after && await isRight(after)) {
        known.set(after.id, after);
        say('done', 'Changed and read back.');
      } else {
        say('failed', 'The task does not show the change when it is read back. Look at it in ClickUp.');
        stopped = true;
      }
    } catch (error) {
      say('failed', error.message);
      stopped = true;
    }
  }
  return results;
}
