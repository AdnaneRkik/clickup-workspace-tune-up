// The current state of one task, and the words for what is different. Used by apply and undo.
import { toTask } from './read.mjs';

export async function readLive(client, taskId) {
  let raw;
  try { raw = await client.task(taskId); } catch (error) { if (error.status === 404) return null; throw error; }
  if (raw.archived === true) return null;
  const links = (raw.linked_tasks ?? []).flatMap(l => [String(l.task_id), String(l.link_id)]).filter(id => id !== String(taskId));
  return { ...toTask(raw), listId: String(raw.list.id), links: [...new Set(links)] };
}

export const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

/** What is different between the task as we know it and the task as it is now. */
export function differences(known, live) {
  const out = [];
  for (const [key, label] of [['name', 'name'], ['text', 'text'], ['due', 'due date'], ['start', 'start date'], ['priority', 'priority'], ['parent', 'main task'], ['listId', 'list']]) {
    if (known[key] !== live[key]) out.push(label);
  }
  if (known.status.name !== live.status.name) out.push('status');
  if (!sameSet(known.ownerIds, live.ownerIds)) out.push('owner');
  if (!sameSet(known.tags, live.tags)) out.push('tags');
  if (JSON.stringify(Object.entries(known.fields).sort()) !== JSON.stringify(Object.entries(live.fields).sort())) out.push('custom fields');
  return out;
}
