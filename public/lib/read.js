// Reads a whole workspace into one snapshot. Only GET requests. Names are kept, email addresses are not.

const number = value => (value === null || value === undefined || value === '' ? null : Number(value));

// The docs show the types open, custom, done and closed. "unstarted" is read as "open", to be on the safe side.
const statusType = type => ({ open: 'open', unstarted: 'open', done: 'done', closed: 'closed' })[type] ?? 'custom';
const toStatus = s => ({ name: s.status, type: statusType(s.type) });

/** Things that hang on a task and would be left behind when it is closed as a copy. */
function attachedTo(raw) {
  const things = [];
  if (raw.checklists?.length) things.push('checklist');
  if (raw.dependencies?.length) things.push('dependency');
  if (Number(raw.time_spent) > 0) things.push('tracked time');
  if (Number(raw.time_estimate) > 0) things.push('time estimate');
  if (raw.attachments?.length) things.push('attachment'); // ClickUp only tells this when one task is read
  return things;
}

/** One task of the API in the short form that the rest of the code uses. */
export function toTask(raw) {
  const fields = {};
  for (const f of raw.custom_fields ?? []) if (f.value !== undefined && f.value !== null && f.value !== '') fields[f.id] = f.value;
  const attached = attachedTo(raw);
  return {
    id: String(raw.id),
    name: raw.name,
    text: (raw.text_content ?? raw.description ?? '').trim(),
    url: raw.url ?? '',
    status: toStatus(raw.status),
    ownerIds: (raw.assignees ?? []).map(a => String(a.id)),
    due: number(raw.due_date),
    start: number(raw.start_date),
    priority: raw.priority ? number(raw.priority.id) : null,
    tags: (raw.tags ?? []).map(t => t.name),
    parent: raw.parent ?? null,
    created: number(raw.date_created),
    updated: number(raw.date_updated),
    fields,
    ...(attached.length ? { attached } : {})
  };
}

export async function readWorkspace(client, teamId, { now = Date.now, onList = () => {} } = {}) {
  const team = (await client.teams()).find(t => String(t.id) === String(teamId));
  if (!team) throw new Error(`This token has no access to the workspace ${teamId}.`);
  const takenAt = now();
  const fields = new Map();
  const tags = [];
  const spaces = [];

  async function readList(short) {
    const list = await client.list(short.id);
    const tasks = (await client.tasks(short.id)).map(toTask).sort((a, b) => a.created - b.created);
    for (const f of await client.listFields(short.id)) {
      const known = fields.get(f.id) ?? { id: f.id, name: f.name, type: f.type, listIds: [], used: 0 };
      known.listIds.push(String(list.id));
      known.used += tasks.filter(t => Object.hasOwn(t.fields, f.id)).length;
      fields.set(f.id, known);
    }
    onList(list.name, tasks.length);
    return { id: String(list.id), name: list.name, statuses: list.statuses.map(toStatus), tasks };
  }

  for (const space of await client.spaces(teamId)) {
    const folders = [];
    for (const folder of await client.folders(space.id)) {
      const lists = [];
      for (const list of folder.lists ?? []) lists.push(await readList(list));
      folders.push({ id: String(folder.id), name: folder.name, lists });
    }
    const lists = [];
    for (const list of await client.folderlessLists(space.id)) lists.push(await readList(list));
    spaces.push({ id: String(space.id), name: space.name, statuses: space.statuses.map(toStatus), folders, lists });

    const all = [...folders.flatMap(f => f.lists), ...lists].flatMap(l => l.tasks);
    for (const tag of await client.spaceTags(space.id)) {
      tags.push({ space: space.name, name: tag.name, used: all.filter(t => t.tags.includes(tag.name)).length });
    }
  }

  return {
    takenAt,
    workspace: { id: String(team.id), name: team.name },
    people: (team.members ?? []).map(m => ({ id: String(m.user.id), name: m.user.username ?? 'No name' })),
    spaces,
    fields: [...fields.values()],
    tags
  };
}
