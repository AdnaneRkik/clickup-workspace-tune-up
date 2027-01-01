// Shows what the workspace looks like after the steps, without touching ClickUp. Pure code, for the page.

import { allTasks, allLists } from './check.js?v=9beb5273';

export function applyToSnapshot(snapshot, steps) {
  const next = structuredClone(snapshot);
  const lists = new Map(allLists(next).map(x => [x.list.id, x.list]));
  const spaceOf = new Map(allLists(next).map(x => [x.list.id, x.space.name]));
  const statusIn = (list, name) => ({ ...list.statuses.find(s => s.name === name) });

  for (const step of steps) {
    if (step.needs !== 'approval') continue;
    const found = allTasks(next).find(x => x.task.id === step.target.taskId);
    if (!found) continue;
    const { task, list } = found;
    const c = step.change;
    if (step.kind === 'assign') task.ownerIds = [...new Set([...task.ownerIds, ...c.addOwnerIds])];
    if (step.kind === 'retag') task.tags = [...new Set([...task.tags.filter(t => !c.removeTags.includes(t)), ...c.addTags])];
    if (step.kind === 'close-duplicate') task.status = statusIn(list, c.statusTo);
    if (step.kind === 'move') {
      const to = lists.get(c.toListId);
      list.tasks.splice(list.tasks.indexOf(task), 1);
      task.status = statusIn(to, c.statusTo ?? task.status.name);
      to.tasks.push(task);
    }
  }

  const tagCount = new Map(next.tags.map(t => [`${t.space}|${t.name}`, { ...t, used: 0 }]));
  for (const { task, list } of allTasks(next)) {
    for (const name of task.tags) {
      const space = spaceOf.get(list.id);
      const key = `${space}|${name}`;
      tagCount.set(key, { space, name, used: (tagCount.get(key)?.used ?? 0) + 1 });
    }
  }
  next.tags = [...tagCount.values()];
  return next;
}
