// An in-memory ClickUp for the tests. It follows the documented API: pages of 100, closed tasks and subtasks only
// when asked, 429 with X-RateLimit-Reset, statuses for each list, the rules for moving, signed webhooks.
// Where the documentation is silent, it takes the strictest reading (for example: an unknown tag is refused).
import { createHmac } from 'node:crypto';
import { allLists } from '../lib/check.mjs';

export const TOKEN = 'pk_test_only';
export const SECRET = 'webhook-secret-for-tests';
const TEAM = '9001';

export function createFake(snapshot, { limit = Infinity, clock = { now: 1767000000000 } } = {}) {
  const calls = [];
  const events = [];
  const comments = [];
  const links = [];
  const tasks = new Map();
  const lists = new Map();
  const folders = [];
  const spaces = [];
  const spaceTags = new Map();
  let nextId = 1;
  let windowStart = clock.now;
  let inWindow = 0;
  const fake = { calls, events, comments, links, tasks, lists, folders, spaces, spaceTags, clock, before: null, after: null };

  const people = snapshot.people.map((p, i) => ({ id: Number(p.id), username: p.name, email: ['person' + i, 'example.com'].join('@'), color: '#000000' }));
  for (const s of snapshot.spaces) {
    spaces.push({ id: s.id, name: s.name, statuses: s.statuses });
    spaceTags.set(s.id, new Set(snapshot.tags.filter(t => t.space === s.name).map(t => t.name)));
    for (const f of s.folders) folders.push({ id: f.id, name: f.name, spaceId: s.id });
  }
  for (const { list, folder, space } of allLists(snapshot)) {
    lists.set(list.id, { id: list.id, name: list.name, statuses: list.statuses, folderId: folder?.id ?? null, spaceId: space.id });
    for (const t of list.tasks) tasks.set(t.id, { ...structuredClone(t), listId: list.id });
  }
  const fields = snapshot.fields.map(f => ({ ...f, listIds: [...f.listIds] }));

  const statusOut = s => ({ status: s.name, type: s.type, color: '#d3d3d3', orderindex: 0 });
  const person = id => people.find(p => p.id === Number(id));
  const taskOut = (t, alone = false) => {
    const list = lists.get(t.listId);
    return {
      id: t.id, custom_id: null, name: t.name, text_content: t.text ?? '', description: t.text ?? '', status: statusOut(t.status), archived: false,
      date_created: String(t.created), date_updated: String(t.updated), date_closed: null, date_done: null,
      assignees: t.ownerIds.map(person), tags: t.tags.map(name => ({ name, tag_fg: '#fff', tag_bg: '#000' })), parent: t.parent,
      priority: t.priority ? { id: String(t.priority), priority: ['urgent', 'high', 'normal', 'low'][t.priority - 1], orderindex: String(t.priority), color: '#fff' } : null,
      due_date: t.due === null ? null : String(t.due), start_date: t.start === null ? null : String(t.start),
      custom_fields: fields.filter(f => f.listIds.includes(t.listId)).map(f => ({ id: f.id, name: f.name, type: f.type, type_config: {}, ...(t.fields[f.id] === undefined ? {} : { value: t.fields[f.id] }) })),
      checklists: t.checklists ?? [], dependencies: t.dependencies ?? [], time_estimate: t.time_estimate ?? null,
      ...(t.time_spent || alone ? { time_spent: t.time_spent ?? 0 } : {}), ...(alone ? { attachments: t.attachments ?? [] } : {}),
      linked_tasks: links.filter(l => l.includes(t.id)).map(l => ({ task_id: t.id, link_id: l.find(x => x !== t.id), date_created: '1', userid: '1' })),
      url: `https://app.clickup.com/t/${t.id}`, list: { id: list.id }, folder: { id: list.folderId ?? 'hidden' }, space: { id: list.spaceId }
    };
  };
  const listOut = l => ({ id: l.id, name: l.name, statuses: l.statuses.map(statusOut), folder: { id: l.folderId ?? 'hidden', hidden: !l.folderId }, space: { id: l.spaceId } });
  const shortList = l => { const { statuses, ...rest } = listOut(l); return rest; };

  const refuse = (status, err, ECODE = 'TEST_001') => ({ status, data: { err, ECODE } });
  const ok = data => ({ status: 200, data });
  /** ClickUp sends the special event and "taskUpdated" for one change, both with the same history id. */
  const changed = (task, special) => {
    task.updated = ++clock.now;
    const id = String(nextId++);
    for (const event of new Set([special, 'taskUpdated'])) {
      events.push({ event, task_id: task.id, webhook_id: 'hook-1', history_items: [{ id, type: 1, date: String(clock.now), user: { id: people[0].id } }] });
    }
  };

  const routes = [
    ['GET', '/v2/team', () => ok({ teams: [{ id: TEAM, name: snapshot.workspace.name, members: people.map(user => ({ user })) }] })],
    ['GET', '/v2/team/:team/space', () => ok({ spaces: spaces.map(s => ({ id: s.id, name: s.name, statuses: s.statuses.map(statusOut) })) })],
    ['GET', '/v2/space/:id/folder', p => ok({ folders: folders.filter(f => f.spaceId === p.id).map(f => ({ id: f.id, name: f.name, lists: [...lists.values()].filter(l => l.folderId === f.id).map(shortList) })) })],
    ['GET', '/v2/space/:id/list', p => ok({ lists: [...lists.values()].filter(l => l.spaceId === p.id && !l.folderId).map(shortList) })],
    ['GET', '/v2/space/:id/tag', p => ok({ tags: [...spaceTags.get(p.id)].map(name => ({ name })) })],
    ['GET', '/v2/space/:id/field', p => ok({ fields: fields.filter(f => f.spaceId === p.id || f.listIds.some(id => lists.get(id)?.spaceId === p.id)) })],
    ['GET', '/v2/list/:id', p => (lists.has(p.id) ? ok(listOut(lists.get(p.id))) : refuse(404, 'List not found'))],
    ['GET', '/v2/list/:id/field', p => ok({ fields: fields.filter(f => f.listIds.includes(p.id)).map(({ id, name, type }) => ({ id, name, type, type_config: {} })) })],
    ['GET', '/v2/list/:id/task', (p, body, q) => {
      const all = [...tasks.values()].filter(t => t.listId === p.id)
        .filter(t => q.get('include_closed') === 'true' || t.status.type !== 'closed')
        .filter(t => q.get('subtasks') === 'true' || !t.parent)
        .sort((a, b) => b.created - a.created);
      const page = Number(q.get('page') ?? 0);
      return ok({ tasks: all.slice(page * 100, page * 100 + 100).map(t => taskOut(t)), last_page: (page + 1) * 100 >= all.length });
    }],
    ['GET', '/v2/task/:id', p => (tasks.has(p.id) ? ok(taskOut(tasks.get(p.id), true)) : refuse(404, 'Task not found', 'ITEM_013'))],
    ['PUT', '/v2/task/:id', (p, body) => {
      const task = tasks.get(p.id);
      if (!task) return refuse(404, 'Task not found');
      if (body.status !== undefined) {
        const status = lists.get(task.listId).statuses.find(s => s.name === body.status.toLowerCase());
        if (!status) return refuse(400, 'Status does not exist');
        task.status = { ...status };
        changed(task, 'taskStatusUpdated');
      }
      if (body.assignees) {
        if ([...body.assignees.add, ...body.assignees.rem].some(id => typeof id !== 'number' || !person(id))) return refuse(400, 'Assignee is not valid');
        task.ownerIds = [...new Set([...task.ownerIds.filter(id => !body.assignees.rem.includes(Number(id))), ...body.assignees.add.map(String)])];
        changed(task, 'taskAssigneeUpdated');
      }
      if (body.due_date !== undefined) { task.due = body.due_date; changed(task, 'taskDueDateUpdated'); }
      return ok(taskOut(task));
    }],
    ['PUT', '/v3/workspaces/:team/tasks/:id/home_list/:list', (p, body) => {
      const task = tasks.get(p.id);
      const to = lists.get(p.list);
      if (!task || !to || p.team !== TEAM) return refuse(404, 'Task or List not found');
      if (task.parent) return refuse(400, 'Subtasks cannot be moved');
      const mapping = (body?.status_mappings ?? []).find(m => m.source_status.toLowerCase() === task.status.name);
      const status = to.statuses.find(s => s.name === (mapping?.destination_status.toLowerCase() ?? task.status.name));
      if (!status) return refuse(400, 'Status mapping is needed');
      const bring = body?.move_custom_fields ? (body.custom_fields_to_move?.length ? body.custom_fields_to_move : Object.keys(task.fields)) : [];
      for (const id of bring) fields.find(f => f.id === id)?.listIds.push(to.id);
      task.fields = Object.fromEntries(Object.entries(task.fields).filter(([id]) => fields.find(f => f.id === id)?.listIds.includes(to.id)));
      task.status = { ...status };
      task.listId = to.id;
      changed(task, 'taskMoved');
      return ok({ data: { task_id: task.id, new_list_id: to.id } });
    }],
    ['POST', '/v2/task/:id/tag/:tag', p => {
      const task = tasks.get(p.id);
      if (!spaceTags.get(lists.get(task.listId).spaceId).has(p.tag)) return refuse(400, 'Tag does not exist in this Space');
      if (!task.tags.includes(p.tag)) { task.tags.push(p.tag); changed(task, 'taskTagUpdated'); }
      return ok({});
    }],
    ['DELETE', '/v2/task/:id/tag/:tag', p => {
      const task = tasks.get(p.id);
      task.tags = task.tags.filter(t => t !== p.tag);
      changed(task, 'taskTagUpdated');
      return ok({});
    }],
    ['POST', '/v2/space/:id/tag', (p, body) => { spaceTags.get(p.id).add(body.tag.name); return ok({}); }],
    ['GET', '/v2/task/:id/comment', (p, body, q) => {
      const all = comments.filter(c => c.taskId === p.id).toReversed();
      const from = q.get('start_id') ? all.findIndex(c => c.id === q.get('start_id')) + 1 : 0;
      return ok({ comments: all.slice(from, from + 25) });
    }],
    ['POST', '/v2/task/:id/comment', (p, body) => {
      const c = { id: String(nextId++), taskId: p.id, comment_text: body.comment_text, date: String(++clock.now), reply_count: '0' };
      comments.push(c);
      events.push({ event: 'taskCommentPosted', task_id: p.id, webhook_id: 'hook-1', history_items: [{ id: String(nextId++) }] });
      return ok({ id: c.id, hist_id: '1', date: Number(c.date) });
    }],
    ['DELETE', '/v2/comment/:id', p => { comments.splice(comments.findIndex(c => c.id === p.id), 1); return ok({}); }],
    ['POST', '/v2/task/:id/link/:other', p => {
      links.push([p.id, p.other]);
      for (const id of [p.id, p.other]) changed(tasks.get(id), 'taskUpdated');
      return ok({ task: taskOut(tasks.get(p.id)) });
    }],
    ['DELETE', '/v2/task/:id/link/:other', p => {
      links.splice(links.findIndex(l => l.includes(p.id) && l.includes(p.other)), 1);
      return ok({ task: taskOut(tasks.get(p.id)) });
    }],
    ['POST', '/v2/space/:id/folder', (p, body) => { const f = { id: `f${nextId++}`, name: body.name, spaceId: p.id }; folders.push(f); return ok(f); }],
    ['POST', '/v2/folder/:id/list', (p, body) => { const f = folders.find(x => x.id === p.id); return makeList(body.name, f.spaceId, f.id); }],
    ['POST', '/v2/space/:id/list', (p, body) => makeList(body.name, p.id, null)],
    ['POST', '/v2/list/:id/task', (p, body) => {
      const list = lists.get(p.id);
      const status = body.status ? list.statuses.find(s => s.name === body.status) : list.statuses[0];
      if (!status) return refuse(400, 'Status not found');
      if (body.parent && tasks.get(body.parent)?.listId !== p.id) return refuse(400, 'Parent is not in this List');
      const at = ++clock.now;
      const t = { id: `t${nextId++}`, name: body.name, text: body.description ?? '', status: { ...status }, ownerIds: (body.assignees ?? []).map(String), due: body.due_date ?? null, start: null, priority: body.priority ?? null, tags: body.tags ?? [], parent: body.parent ?? null, created: at, updated: at, fields: {}, listId: p.id };
      tasks.set(t.id, t);
      changed(t, 'taskCreated');
      return ok(taskOut(t));
    }],
    ['POST', '/v2/task/:id/field/:field', (p, body) => {
      if (!fields.some(f => f.id === p.field)) return refuse(400, 'Custom field not found');
      tasks.get(p.id).fields[p.field] = body.value;
      return ok({});
    }]
  ].map(([method, path, run]) => ({ method, run, pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) }));

  function makeList(name, spaceId, folderId) {
    const l = { id: `l${nextId++}`, name, statuses: spaces.find(s => s.id === spaceId).statuses, spaceId, folderId };
    lists.set(l.id, l);
    for (const f of fields) if (f.spaceId === spaceId) f.listIds.push(l.id);
    return ok(listOut(l));
  }

  fake.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace(/^\/api/, '');
    const call = { method, path, body: body ? JSON.parse(body) : undefined };
    calls.push(call);
    const answer = ({ status, data }, extra = {}) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: extra });
    if (headers.Authorization !== TOKEN) return answer(refuse(401, 'Token invalid', 'OAUTH_025'));

    if (clock.now - windowStart >= 60000) { windowStart = clock.now; inWindow = 0; }
    if (++inWindow > limit) return answer(refuse(429, 'Rate limit reached', 'APP_002'), { 'X-RateLimit-Reset': String(Math.ceil((windowStart + 60000) / 1000)) });

    // Tests use these two to break the connection before or after ClickUp did the work.
    const early = fake.before?.(call);
    if (early) return early;
    for (const r of routes) {
      const m = r.method === method && path.match(r.pattern);
      if (!m) continue;
      const params = Object.fromEntries(Object.entries(m.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      const result = answer(r.run(params, call.body, searchParams));
      return fake.after?.(call) ?? result;
    }
    return answer(refuse(404, `Route not found: ${method} ${path}`));
  };

  fake.writes = () => calls.filter(c => c.method !== 'GET');
  fake.teamId = TEAM;
  fake.addField = f => fields.push({ listIds: [], ...f });
  fake.addPerson = p => people.push(p);
  fake.changed = changed;
  return fake;
}

/** A webhook request, signed the way the documentation describes. */
export function signedRequest(event, secret = SECRET) {
  const body = typeof event === 'string' ? event : JSON.stringify(event);
  return new Request('https://guard.example/', { method: 'POST', body, headers: { 'X-Signature': createHmac('sha256', secret).update(body).digest('hex') } });
}
