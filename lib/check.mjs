// Finds what is wrong in a workspace snapshot. Pure code: no network, no files, also runs in a browser.

const DAY = 86400000;

export const isFinished = task => task.status.type === 'done' || task.status.type === 'closed';
const lower = text => String(text ?? '').trim().toLowerCase();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Work has started and is not paused. */
export const isActive = task => task.status.type === 'custom';
export const isPaused = (task, rules) => rules.pausedStatuses.some(s => lower(s) === lower(task.status.name));

/** What an active task still needs. Subtasks are covered by the owner and date of their main task. */
export function missingInfo(task, rules) {
  if (task.parent || !isActive(task)) return [];
  const missing = [];
  if (task.ownerIds.length === 0) missing.push('owner');
  if (task.due === null && !isPaused(task, rules)) missing.push('date');
  return missing;
}

/** Every list with the space and folder it is in. */
export function allLists(snapshot) {
  return snapshot.spaces.flatMap(space => [
    ...space.folders.flatMap(folder => folder.lists.map(list => ({ list, folder, space }))),
    ...space.lists.map(list => ({ list, folder: null, space }))
  ]);
}

/** Every task with the list, folder and space it is in. */
export function allTasks(snapshot) {
  return allLists(snapshot).flatMap(place => place.list.tasks.map(task => ({ task, ...place })));
}

/** Letters and digits only, so "Size guide - add" and "Add size guide" have the same words. */
export function words(text) {
  return lower(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

const hasPhrase = (text, phrase) => ` ${words(text).join(' ')} `.includes(` ${words(phrase).join(' ')} `);

/** The clients a text names. A client is the name of its list, plus the other names in rules.json. */
export function clientsIn(text, rules) {
  return Object.entries(rules.clients)
    .filter(([name, others]) => [name, ...others].some(n => hasPhrase(text, n)))
    .map(([name]) => name);
}

const isCatchAll = (list, rules) => rules.catchAllLists.some(n => lower(n) === lower(list.name));

/** Calendar day in the time zone of the company, so "due today" is never late. */
export function dayNumber(ms, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(ms)).map(x => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day) / DAY;
}

export function dayText(ms, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ms));
}

// "Move photos from A to B" and "Move photos from B to A" have the same words, but are two jobs.
const directions = new Set(['from', 'to', 'into', 'before', 'after', 'on', 'with', 'by', 'about', 'under', 'over']);
function otherWay(a, b) {
  const [x, y] = [words(a), words(b)];
  const shared = (own, other) => own.filter(w => other.includes(w)).join(' ');
  return [...x, ...y].some(w => directions.has(w)) && shared(x, y) !== shared(y, x);
}

/** What the newer copy says that the older one does not say. Then a person has to decide. */
export function extraInCopy(keep, copy) {
  const extra = [];
  const differs = (a, b) => b !== null && b !== undefined && b !== '' && a !== b;
  if (otherWay(keep.name, copy.name)) extra.push('order of the words');
  if (differs(lower(keep.text), lower(copy.text))) extra.push('text');
  if (differs(keep.due, copy.due)) extra.push('due date');
  if (differs(keep.start, copy.start)) extra.push('start date');
  if (differs(keep.priority, copy.priority)) extra.push('priority');
  if (copy.ownerIds.some(id => !keep.ownerIds.includes(id))) extra.push('owner');
  if (copy.tags.some(t => !keep.tags.includes(t))) extra.push('tags');
  if (Object.entries(copy.fields).some(([id, v]) => differs(keep.fields[id], v))) extra.push('custom fields');
  if (isActive(copy) && !isActive(keep)) extra.push('status');
  extra.push(...(copy.attached ?? []));
  return extra;
}

const byKey = (items, keyOf) => {
  const map = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    map.set(key, [...(map.get(key) ?? []), item]);
  }
  return [...map.values()];
};

export function check(snapshot, rules, now = snapshot.takenAt) {
  const findings = [];
  const lists = allLists(snapshot);
  const tasks = allTasks(snapshot);
  const open = tasks.filter(x => !isFinished(x.task));
  // `about` holds the words or field ids that the plan needs, so it never has to read them out of a title.
  const add = (kind, level, title, why, proof, about = {}) =>
    findings.push({ id: `F${findings.length + 1}`, kind, level, title, why, proof, about, stepIds: [] });
  const quote = x => `"${x.task.name}"`;

  // The same task twice: same client (or same list), same words, both still open.
  const smallWords = new Set(rules.smallWords.map(lower));
  const sameTaskKey = x => {
    const inClientList = Object.hasOwn(rules.clients, x.list.name);
    const named = clientsIn(x.task.name, rules);
    const client = inClientList ? x.list.name : isCatchAll(x.list, rules) && named.length === 1 ? named[0] : null;
    let text = ` ${words(x.task.name).join(' ')} `;
    if (client) {
      for (const n of [client, ...rules.clients[client]].sort((a, b) => b.length - a.length)) text = text.replaceAll(` ${words(n).join(' ')} `, ' ');
    }
    const left = words(text).filter(w => !smallWords.has(w)).sort();
    return left.length === 0 ? null : `${client ?? x.list.id}|${x.task.parent ?? ''}|${left.join(' ')}`;
  };
  for (const group of byKey(open, sameTaskKey)) {
    const [keep, ...copies] = group.toSorted((a, b) => a.task.created - b.task.created);
    for (const copy of copies) {
      const extra = extraInCopy(keep.task, copy.task);
      const where = keep.list.id === copy.list.id ? `twice in ${keep.list.name}` : `in ${keep.list.name} and in ${copy.list.name}`;
      add('duplicate', 'medium', `${quote(keep)} is there ${where}`,
        extra.length ? `They are not equal (${extra.join(', ')}), so a person has to decide which one is right.` : 'Two people can do the same work, or each thinks the other one does it.',
        [
          { taskId: keep.task.id, listId: keep.list.id, text: `Older: ${quote(keep)} in ${keep.list.name}` },
          { taskId: copy.task.id, listId: copy.list.id, text: `Newer: ${quote(copy)} in ${copy.list.name}` }
        ]);
    }
  }

  // A client's task in Inbox or Misc.
  for (const { list } of lists.filter(x => isCatchAll(x.list, rules))) {
    const lost = open.filter(x => x.list.id === list.id && !x.task.parent)
      .map(x => ({ ...x, clients: clientsIn(x.task.name, rules) }))
      .filter(x => x.clients.length === 1 && lists.some(l => l.list.name === x.clients[0]))
      .filter(x => !rules.ownWork.some(phrase => hasPhrase(x.task.name, phrase)));
    if (lost.length) {
      add('wrong-place', 'medium', `${plural(lost.length, 'client task')} in ${list.name}`,
        'Whoever opens the list of the client does not see this work.',
        lost.map(x => ({ taskId: x.task.id, listId: list.id, text: `${quote(x)} belongs in ${x.clients[0]}` })));
    }
  }

  // Per list: no owner, no date, too late, not touched.
  const today = dayNumber(now, rules.timeZone);
  for (const { list } of lists) {
    const here = open.filter(x => x.list.id === list.id);
    const proof = (items, text) => items.map(x => ({ taskId: x.task.id, listId: list.id, text: `${quote(x)}, ${text(x)}` }));

    const noOwner = here.filter(x => missingInfo(x.task, rules).includes('owner'));
    if (noOwner.length) {
      add('no-owner', 'high', `${plural(noOwner.length, 'started task')} without an owner in ${list.name}`,
        'The work has started, but nobody is on it. Nobody will get a reminder.',
        proof(noOwner, x => `status ${x.task.status.name}, nobody assigned`));
    }

    const noDate = here.filter(x => missingInfo(x.task, rules).includes('date'));
    if (noDate.length) {
      add('no-date', 'medium', `${plural(noDate.length, 'started task')} without a due date in ${list.name}`,
        'Work without a date can never be late, so nobody sees that it is stuck.',
        proof(noDate, x => `status ${x.task.status.name}, no due date`));
    }

    const late = here.filter(x => x.task.due !== null && dayNumber(x.task.due, rules.timeZone) < today);
    if (late.length) {
      const days = x => today - dayNumber(x.task.due, rules.timeZone);
      add('overdue', late.some(x => x.task.priority !== null && x.task.priority <= 2) ? 'high' : 'medium',
        `${plural(late.length, 'task')} too late in ${list.name}`,
        'When old dates stay red, people stop looking at the red ones.',
        proof(late, x => `due ${dayText(x.task.due, rules.timeZone)}, ${plural(days(x), 'day')} late`));
    }

    const stale = here.filter(x => !x.task.parent && now - x.task.updated > rules.staleDays * DAY);
    if (stale.length) {
      add('stale', 'low', `${plural(stale.length, 'open task')} not touched for ${rules.staleDays} days in ${list.name}`,
        'It is probably done, dropped or forgotten. The list does not say which.',
        proof(stale, x => `last change ${dayText(x.task.updated, rules.timeZone)}`));
    }
  }

  // Finished main task, but there is still work under it.
  for (const x of tasks.filter(x => isFinished(x.task))) {
    const left = open.filter(o => o.task.parent === x.task.id);
    if (left.length) {
      add('done-with-open-subtasks', 'medium', `${quote(x)} is finished, but ${plural(left.length, 'subtask')} under it ${left.length === 1 ? 'is' : 'are'} not`,
        'A finished task disappears from the board and takes its open subtasks with it.',
        [
          { taskId: x.task.id, listId: x.list.id, text: `${quote(x)}, status ${x.task.status.name}` },
          ...left.map(o => ({ taskId: o.task.id, listId: o.list.id, text: `Still open: ${quote(o)}, status ${o.task.status.name}` }))
        ]);
    }
  }

  // Different words for the same status.
  for (const group of rules.sameStatus) {
    const found = group.map(word => ({ word, places: lists.filter(l => l.list.statuses.some(s => lower(s.name) === lower(word))) })).filter(x => x.places.length);
    if (found.length > 1) {
      add('status-words', 'low', `${found.length} words for the same status: ${found.map(f => f.word).join(', ')}`,
        'A board or report over all spaces shows them as different columns.',
        found.map(f => {
          const count = f.places.reduce((n, p) => n + p.list.tasks.filter(t => lower(t.status.name) === lower(f.word)).length, 0);
          const spaces = [...new Set(f.places.map(p => p.space.name))].join(', ');
          return { listId: f.places[0].list.id, text: `"${f.word}" in ${plural(f.places.length, 'list')} of ${spaces}, ${plural(count, 'task')}` };
        }), { words: found.map(f => f.word) });
    }
  }

  // Two custom fields for the same thing.
  const squash = name => words(name).join('');
  const groupOf = name => rules.sameField.find(g => g.some(n => squash(n) === squash(name)))?.[0] ?? name;
  for (const group of byKey(snapshot.fields, f => squash(groupOf(f.name)) || null)) {
    if (group.length > 1) {
      add('double-fields', 'low', `${group.length} fields for the same thing: ${group.map(f => f.name).join(', ')}`,
        'Each total shows only a part of the tasks.',
        group.map(f => ({ text: `"${f.name}" (${f.type}), filled in on ${plural(f.used, 'task')}` })), { fieldIds: group.map(f => f.id) });
    }
  }

  // Different tags for the same thing. Tags belong to a space, so each space is looked at alone.
  for (const space of snapshot.spaces) {
    const here = open.filter(x => x.space.id === space.id);
    for (const group of rules.sameTag) {
      const used = group.filter(word => here.some(x => x.task.tags.some(t => lower(t) === lower(word))));
      if (used.length > 1) {
        const wrong = here.filter(x => x.task.tags.some(t => used.slice(1).some(w => lower(w) === lower(t))));
        add('tag-words', 'low', `${used.length} tags for the same thing in ${space.name}: ${used.join(', ')}`,
          `A filter on "${used[0]}" misses the other ones.`,
          wrong.map(x => ({ taskId: x.task.id, listId: x.list.id, text: `${quote(x)} has ${x.task.tags.map(t => `"${t}"`).join(', ')}` })), { words: used });
      }
    }
  }

  for (const { list, folder, space } of lists) {
    if (list.tasks.length === 0 && !rules.keepEmptyLists.some(n => lower(n) === lower(list.name))) {
      add('empty-list', 'low', `The list "${list.name}" is empty`, 'It is one more place to look, with nothing in it.',
        [{ listId: list.id, text: `${space.name} / ${folder ? folder.name + ' / ' : ''}${list.name}: 0 tasks, finished ones included` }]);
    }
  }

  return findings;
}
