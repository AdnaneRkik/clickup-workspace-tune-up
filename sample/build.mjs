// Turns sample/workspace.mjs into the Snapshot shape that lib/read.mjs returns.
import { COMPANY, PEOPLE, FIELDS, SPACES } from './workspace.mjs';

export const DAY = 86400000;
export const TAKEN_AT = Date.UTC(2026, 11, 30, 10, 0, 0);

/** A due date without an hour. ClickUp stores those as 4 in the morning. */
export const dueDate = (days, now) => {
  const d = new Date(now + days * DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 4);
};

/** All tasks of a list, parents before their subtasks. */
export function flatten(tasks, parent = null) {
  return tasks.flatMap(t => [{ ...t, parentRef: parent }, ...flatten(t.sub ?? [], t.ref)]);
}

export function buildSnapshot(now = TAKEN_AT) {
  const personId = Object.fromEntries(Object.keys(PEOPLE).map((k, i) => [k, String(501 + i)]));
  const fieldId = Object.fromEntries(FIELDS.map((f, i) => [f.key, `field-${i + 1}`]));
  const used = {};
  const tags = new Map();
  const total = SPACES.flatMap(s => [...s.folders.flatMap(f => f.lists), ...s.lists]).flatMap(l => flatten(l.tasks)).length;
  let n = 0;
  let listNo = 0;

  const makeList = (list, space) => ({
    id: `list-${++listNo}`,
    name: list.name,
    statuses: space.statuses.map(s => ({ ...s })),
    tasks: flatten(list.tasks).map(t => {
      const name = t.s ?? 'to do';
      const status = space.statuses.find(s => s.name === name);
      if (!status) throw new Error(`${t.ref}: the space ${space.name} has no status "${name}"`);
      // Written one after the other, like the seed script does it.
      const created = now - (total - n++) * 20000 - 3600000;
      for (const tag of t.tags ?? []) {
        const k = `${space.name}|${tag}`;
        tags.set(k, { space: space.name, name: tag, used: (tags.get(k)?.used ?? 0) + 1 });
      }
      const fields = {};
      for (const [k, v] of Object.entries(t.f ?? {})) {
        fields[fieldId[k]] = v;
        used[k] = (used[k] ?? 0) + 1;
      }
      return {
        id: `task-${t.ref}`,
        name: t.name,
        text: t.text ?? '',
        url: `#task-${t.ref}`,
        status: { ...status },
        ownerIds: t.o ? [personId[t.o]] : [],
        due: t.d === undefined ? null : dueDate(t.d, now),
        start: null,
        priority: t.p ?? null,
        tags: [...(t.tags ?? [])],
        parent: t.parentRef ? `task-${t.parentRef}` : null,
        created,
        updated: created,
        fields
      };
    })
  });

  const spaces = SPACES.map((space, i) => ({
    id: `space-${i + 1}`,
    name: space.name,
    statuses: space.statuses.map(s => ({ ...s })),
    folders: space.folders.map((f, j) => ({ id: `folder-${i + 1}${j + 1}`, name: f.name, lists: f.lists.map(l => makeList(l, space)) })),
    lists: space.lists.map(l => makeList(l, space))
  }));

  const listsOf = s => [...s.folders.flatMap(f => f.lists), ...s.lists];
  return {
    takenAt: now,
    workspace: { id: 'sample', name: COMPANY },
    people: Object.entries(PEOPLE).map(([k, name]) => ({ id: personId[k], name })),
    spaces,
    fields: FIELDS.map(f => ({
      id: fieldId[f.key], name: f.key, type: f.type,
      listIds: listsOf(spaces.find(s => s.name === f.space)).map(l => l.id),
      used: used[f.key] ?? 0
    })),
    tags: [...tags.values()]
  };
}
