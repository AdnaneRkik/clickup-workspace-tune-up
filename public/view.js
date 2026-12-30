// Turns the workspace, the findings and the plan into HTML.
// scripts/page.mjs uses it to write the page, page.js uses it again when the visitor changes something.
export const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// The kinds of problems, the most important first.
const KINDS = {
  'no-owner': 'Started, but nobody is on it',
  overdue: 'Past the due date',
  duplicate: 'The same task twice',
  'wrong-place': 'Client work in the wrong list',
  'no-date': 'Started, but no due date',
  'done-with-open-subtasks': 'Finished, but a part is still open',
  'status-words': 'Different words for one status',
  'tag-words': 'Different tags for one thing',
  'double-fields': 'Two fields for one thing',
  'empty-list': 'A list nobody uses',
  stale: 'Not touched for a month',
};
const kinds = Object.keys(KINDS);
const everywhere = new Set(['status-words', 'tag-words', 'double-fields']);
const perTask = new Set(['no-owner', 'overdue', 'no-date', 'wrong-place', 'stale']);

export const listsOf = (snap) => snap.spaces.flatMap((s) => [...s.folders.flatMap((f) => f.lists), ...s.lists]);

// One finding can hold several tasks. Here every task counts as one problem, and belongs to one list or to the whole workspace.
export function problems(findings) {
  return findings.flatMap((f) => {
    const one = (proof, p) => ({ kind: f.kind, finding: f, proof, listId: everywhere.has(f.kind) ? null : p?.listId ?? null });
    if (perTask.has(f.kind)) return f.proof.map((p) => one([p], p));
    return [one(f.proof, f.kind === 'duplicate' ? f.proof[1] : f.proof[0])];
  });
}
const group = (items) => kinds.map((k) => [k, items.filter((x) => x.kind === k)]).filter(([, list]) => list.length);
export const count = (items, kind) => items.filter((x) => !kind || x.kind === kind).length;

const changed = (a, b) => (b === undefined || a === b ? `${a}` : `<s>${a}</s><i aria-hidden="true">→</i><span class="sr"> before, now </span><em>${b}</em>`);
const arrow = '<i aria-hidden="true"> → </i><span class="sr"> becomes </span>';

export function numbersHtml(was, now) {
  return [[undefined, 'problems in the whole workspace'], ['no-owner', 'started tasks with nobody on them'], ['duplicate', 'tasks that exist twice'], ['wrong-place', 'client tasks lost in Inbox and Misc']]
    .map(([k, label]) => `<div><b>${changed(count(was, k), now && count(now, k))}</b><span>${label}</span></div>`).join('');
}

// Spaces, folders and lists with the number of problems in each. With `now` it shows what changed.
export function treeHtml(snap, was, now) {
  const after = new Map((now ? listsOf(now.snapshot) : []).map((l) => [l.id, l.tasks.length]));
  const n = (items, id) => items.filter((x) => x.listId === id).length;
  const row = (l) => {
    const a = n(was, l.id), b = now ? n(now.problems, l.id) : a, t = after.get(l.id) ?? l.tasks.length, same = a === b && t === l.tasks.length;
    const tasks = t !== l.tasks.length ? `${l.tasks.length}${arrow}${many(t, 'task')}` : t ? many(t, 'task') : 'empty';
    return `<li${same ? '' : ' class="is-new"'}><span>${esc(l.name)} <small>${tasks}</small></span><span class="n${b ? '' : ' n--ok'}">${a === b ? (b ? `${b}<span class="sr"> ${b === 1 ? 'problem' : 'problems'}</span>` : 'clean') : changed(a, b)}</span></li>`;
  };
  const wide = [count(was.filter((x) => x.listId === null)), now ? count(now.problems.filter((x) => x.listId === null)) : undefined];
  return snap.spaces.map((s) => `<section class="space"><h3><small>Space</small>${esc(s.name)}</h3>${s.folders.map((f) => `<h4>${esc(f.name)}</h4><ul>${f.lists.map(row).join('')}</ul>`).join('')}${s.lists.length ? `${s.folders.length ? '<h4>No folder</h4>' : ''}<ul>${s.lists.map(row).join('')}</ul>` : ''}</section>`).join('')
    + `<p class="wide">In more than one list: different words for a status, for a tag and for a field <span class="n${(wide[1] ?? wide[0]) ? '' : ' n--ok'}">${changed(...wide)}</span></p>`;
}

export function findingsHtml(items, snap) {
  const listName = new Map(listsOf(snap).map((l) => [l.id, l.name]));
  return group(items).map(([kind, list]) => {
    const why = list[0].finding.why;
    const line = (x) => `<li>${x.proof.map((p) => `<span>${esc(p.text)}</span>`).join('')}${perTask.has(kind) && kind !== 'wrong-place' ? `<small>${esc(listName.get(x.listId))}</small>` : ''}${x.finding.why !== why ? `<small>${esc(x.finding.why)}</small>` : ''}</li>`;
    const rest = list.slice(1);
    return `<article class="kind"><b class="kind__n">${list.length}</b><div><h3>${esc(KINDS[kind])}</h3><p>${esc(why)}</p><ul class="proof">${list.slice(0, 1).map(line).join('')}</ul>${rest.length ? `<details><summary>Show ${rest.length} more</summary><ul class="proof">${rest.map(line).join('')}</ul></details>` : ''}</div></article>`;
  }).join('');
}

const GROUPS = [
  ['assign', (n) => `Give ${many(n, 'task')} to the person who leads the list`],
  ['move', (n) => `Move ${many(n, 'client task')} to the client's own list`],
  ['close-duplicate', (n) => `Close ${many(n, 'copy', 'copies')} and link ${n === 1 ? 'it' : 'them'} to the original`],
  ['retag', (n) => `Give ${many(n, 'task')} the same tag for the same thing`],
];
const taskName = (step, names) => names.get(step.target.taskId) ?? step.title;
export function stepsHtml(steps, snap, state = {}) {
  const names = new Map(listsOf(snap).flatMap((l) => l.tasks.map((t) => [t.id, t.name]))), { ticked, done } = state;
  return GROUPS.map(([kind, title]) => [kind, title, steps.filter((s) => s.kind === kind)]).filter(([, , l]) => l.length).map(([kind, title, list], i) => {
    const on = list.filter((s) => !ticked || ticked.has(s.id)).length;
    return `<div class="group" data-group="${kind}"><label class="tick group__all"><input type="checkbox" data-all="${kind}"${on === list.length ? ' checked' : ''}${done ? ' disabled' : ''} /><span>${title(list.length)}</span></label><details${state.open ? (state.open.has(kind) ? ' open' : '') : i ? '' : ' open'}><summary>${done ? 'Before and after' : 'See each one'}</summary><ul>${list.map((s) => {
      const isDone = done?.has(s.id);
      return `<li${isDone ? ' class="is-done"' : ''}><label class="tick"><input type="checkbox" data-step="${s.id}"${!ticked || ticked.has(s.id) ? ' checked' : ''}${done ? ' disabled' : ''} /><span><b>${esc(taskName(s, names))}</b><small><span class="was">${esc(s.before)}</span>${arrow}<span class="will">${esc(s.after)}</span></small></span></label>${done ? `<span class="pill ${isDone ? 'pill--ok' : ''}">${isDone ? 'Changed' : 'Left as it was'}</span>` : ''}</li>`;
    }).join('')}</ul></details></div>`;
  }).join('');
}

const QUESTIONS = {
  overdue: 'Is this still needed? If yes, what is the new date?',
  'no-date': 'When must this be ready?',
  'no-owner': 'Who does this? No lead is set for these lists.',
  duplicate: 'Two copies that are not equal: which one is right?',
  'done-with-open-subtasks': 'Is the open part still needed, or can it be closed too?',
};
export function questionsHtml(steps, findings, snap) {
  const names = new Map(listsOf(snap).flatMap((l) => l.tasks.map((t) => [t.id, [t.name, l.name]]))), kindOf = new Map(findings.map((f) => [f.id, f.kind]));
  const mine = steps.filter((s) => s.needs === 'person').map((s) => ({ ...s, kind: kindOf.get(s.findingId) }));
  const asks = Object.entries(QUESTIONS).map(([kind, q]) => {
    const list = mine.filter((s) => s.kind === kind), pairs = kind === 'duplicate' || kind === 'done-with-open-subtasks';
    const ids = pairs ? list.map((s) => s.change.taskIds[0]) : list.flatMap((s) => s.change.taskIds);
    return ids.length ? `<li><b class="kind__n">${ids.length}</b><div><b>${q}</b><details><summary>${ids.length === 1 ? 'See the task' : `See the ${ids.length} tasks`}</summary><ul class="proof">${ids.map((id) => `<li>${esc(names.get(id)[0])}<small>${esc(names.get(id)[1])}</small></li>`).join('')}</ul></details></div></li>` : '';
  }).join('');
  const hand = mine.filter((s) => !QUESTIONS[s.kind]).map((s) => `<li><b class="kind__n">1</b><div><b>${esc(s.title)}</b>${s.change.manual?.length ? `<details><summary>The steps</summary><p>${esc(s.change.question)}</p><ol>${s.change.manual.map((m) => `<li>${esc(m)}</li>`).join('')}</ol></details>` : `<small>${esc(s.change.question.replace(/\?.*/s, '?'))}</small>`}</div></li>`).join('');
  return { asks, hand };
}

export function resultHtml(before, after, made, notTicked = 0) {
  const [a, b] = [count(before.problems), count(after.problems)], newLists = new Map(listsOf(after.snapshot).map((l) => [l.id, l]));
  const n = (items, id) => items.filter((x) => x.listId === id).length;
  const rows = listsOf(before.snapshot).map((l) => ({ l, tasks: [l.tasks.length, newLists.get(l.id).tasks.length], bad: [n(before.problems, l.id), n(after.problems, l.id)] })).filter((r) => r.tasks[0] !== r.tasks[1] || r.bad[0] !== r.bad[1]);
  return `<h3>${many(made, 'change')} made, ${many(a, 'problem')} before, ${b} now</h3><p>${notTicked ? `What is left: ${many(notTicked, 'change')} you did not tick, and the questions below.` : b ? 'What is left needs an answer or a click from a person. It is listed below.' : 'Nothing is left.'}</p>${rows.length ? `<ul>${rows.map((r) => `<li><span>${esc(r.l.name)} <small>${r.tasks[0] === r.tasks[1] ? many(r.tasks[0], 'task') : `${r.tasks[0]}${arrow}${many(r.tasks[1], 'task')}`}</small></span><span class="n${r.bad[1] ? '' : ' n--ok'}">${changed(...r.bad)}</span></li>`).join('')}</ul>` : ''}`;
}

export const EXAMPLE = { name: 'New banner for the spring sale', status: { name: 'in progress', type: 'custom' }, ownerIds: [], due: null, tags: [], parent: null };

// The task in the last part of the page. `missing` comes from the rule in lib/check.mjs, `comment` from lib/guard.mjs.
export function cardHtml(task, { missing, paused, comment, old, tag, list, label }) {
  const filled = old && !missing.length;
  const gap = (what, text) => (missing.includes(what) ? `<dd class="gap">${text}</dd>` : `<dd>${text}</dd>`);
  return `<div class="card"><small>${label}</small><h3><span>${esc(task.name)}</span>${missing.length ? `<span class="pill pill--warn">${esc(tag)}</span>` : ''}</h3><dl><dt>List</dt><dd>${esc(list)}</dd><dt>Status</dt><dd>${esc(task.status.name)}</dd><dt>Owner</dt>${gap('owner', esc(task.owner || 'Nobody'))}<dt>Due</dt>${gap('date', esc(task.dueText || 'No date'))}</dl>`
    + (comment ? `<div class="say"><small>${old ? 'The comment from before' : 'Comment, a moment later'}</small>${esc(comment)}</div>` : '')
    + (filled ? '<p class="good">Everything is there now, so the tag is gone. No second comment.</p>' : missing.length ? '' : `<p class="good">No comment. ${paused ? 'Nobody can set a date while the work is on pause.' : task.status.type === 'custom' ? 'It has an owner and a date.' : 'The work has not started yet, so nothing is missing.'}</p>`) + '</div>';
}
