// Turns findings into steps. Pure code, also runs in a browser.
// A step with needs "approval" is a change the program can make after a person ticks it.
// A step with needs "person" is a question or a manual job. The program never does it.

import { allTasks, allLists, clientsIn, extraInCopy } from './check.js?v=9beb5273';

const lower = text => String(text ?? '').trim().toLowerCase();

/** The status a task gets in its new list. Null means: no safe match, a person has to choose. */
export function matchStatus(status, list, rules) {
  const has = name => list.statuses.find(s => lower(s.name) === lower(name));
  const same = has(status.name);
  if (same) return same;
  const group = rules.sameStatus.find(g => g.some(w => lower(w) === lower(status.name)));
  const twin = group?.map(has).find(Boolean);
  if (twin) return twin;
  const sameType = list.statuses.filter(s => s.type === status.type);
  return sameType.length === 1 ? sameType[0] : null;
}

/** The person who leads a list. In a workspace with one user that user stands in for every lead. */
export function leadOf(listName, snapshot, rules) {
  const name = rules.leads[listName];
  if (!name) return null;
  if (rules.oneUserStandsInForLeads && snapshot.people.length === 1) return snapshot.people[0];
  return snapshot.people.find(p => lower(p.name) === lower(name)) ?? null;
}

/**
 * Makes the steps and writes their ids into finding.stepIds.
 * Order: tags, owners, moves, then closing. By-hand steps come last.
 */
export function makePlan(snapshot, findings, rules) {
  const at = new Map(allTasks(snapshot).map(x => [x.task.id, x]));
  const lists = allLists(snapshot);
  const listsCalled = name => lists.filter(x => x.list.name === name).map(x => x.list);
  const auto = [];
  const byHand = [];

  const step = (finding, kind, title, before, after, target, change) =>
    auto.push({ finding, step: { findingId: finding.id, kind, title, before, after, target, change, canUndo: true, needs: 'approval' } });
  const ask = (finding, title, before, after, target, change) =>
    byHand.push({ finding, step: { findingId: finding.id, kind: 'by-hand', title, before, after, target, change, canUndo: false, needs: 'person' } });

  // First the duplicates: a task that gets closed needs no other change.
  const closing = new Map();
  for (const f of findings.filter(f => f.kind === 'duplicate')) {
    const keep = at.get(f.proof[0].taskId);
    const copy = at.get(f.proof[1].taskId);
    const extra = extraInCopy(keep.task, copy.task);
    const closed = copy.list.statuses.find(s => s.type === 'closed');
    const hasSubtasks = copy.list.tasks.some(t => t.parent === copy.task.id);
    if (extra.length || hasSubtasks || !closed) {
      const reason = extra.length ? `The newer one has other information: ${extra.join(', ')}.` : hasSubtasks ? 'The newer one has subtasks.' : 'The list has no closed status.';
      ask(f, `Decide which "${keep.task.name}" is right`, 'Two open tasks', 'One open task', { taskId: copy.task.id, listId: copy.list.id },
        { question: 'Are these the same job? If yes, put everything in one task and close the other one.', reason, taskIds: [keep.task.id, copy.task.id] });
      continue;
    }
    closing.set(copy.task.id, f);
    step(f, 'close-duplicate', `Close the newer copy: "${copy.task.name}" in ${copy.list.name}`,
      `Open, status ${copy.task.status.name}`, `Status ${closed.name}, linked to "${keep.task.name}", with a comment. Nothing is deleted.`,
      { taskId: copy.task.id, listId: copy.list.id },
      { keepTaskId: keep.task.id, statusFrom: copy.task.status.name, statusTo: closed.name,
        comment: `Closed as a copy of "${keep.task.name}" in ${keep.list.name}. The two tasks are linked and nothing was deleted.` });
  }

  for (const f of findings) {
    const items = f.proof.filter(p => p.taskId && !closing.has(p.taskId)).map(p => at.get(p.taskId));
    const listId = f.proof[0]?.listId;

    if (f.kind === 'wrong-place') {
      for (const x of items) {
        const [to, ...twins] = listsCalled(clientsIn(x.task.name, rules)[0]);
        if (twins.length) {
          ask(f, `Move "${x.task.name}" to ${to.name} by hand`, x.list.name, to.name, { taskId: x.task.id, listId: x.list.id },
            { question: `There are ${twins.length + 1} lists called "${to.name}". Which one is right?`, taskIds: [x.task.id] });
          continue;
        }
        const status = matchStatus(x.task.status, to, rules);
        const hasSubtasks = x.list.tasks.some(t => t.parent === x.task.id);
        if (!status || hasSubtasks) {
          ask(f, `Move "${x.task.name}" to ${to.name} by hand`, x.list.name, to.name, { taskId: x.task.id, listId: x.list.id },
            { question: hasSubtasks ? 'It has subtasks, and the API cannot move subtasks. Drag it in ClickUp.' : `${to.name} has no status like "${x.task.status.name}". Choose one.`, taskIds: [x.task.id] });
          continue;
        }
        const newStatus = lower(status.name) !== lower(x.task.status.name);
        const fieldsThere = new Set(snapshot.fields.filter(fd => fd.listIds.includes(to.id)).map(fd => fd.id));
        step(f, 'move', `Move "${x.task.name}" to ${to.name}`, `${x.list.name}, status ${x.task.status.name}`, `${to.name}, status ${status.name}`,
          { taskId: x.task.id, listId: x.list.id },
          { fromListId: x.list.id, toListId: to.id, statusFrom: x.task.status.name, statusTo: newStatus ? status.name : null,
            bringFieldIds: Object.keys(x.task.fields).filter(id => !fieldsThere.has(id)) });
      }
    }

    if (f.kind === 'no-owner' && items.length) {
      const list = items[0].list;
      const lead = leadOf(list.name, snapshot, rules);
      if (lead) {
        for (const x of items) {
          step(f, 'assign', `Give "${x.task.name}" to ${lead.name}`, 'Nobody', `${lead.name}, lead of ${list.name}`,
            { taskId: x.task.id, listId: list.id }, { addOwnerIds: [lead.id] });
        }
      } else {
        ask(f, `Say who does ${items.length === 1 ? `"${items[0].task.name}"` : `these ${items.length} tasks`} in ${list.name}`, 'Nobody', 'One name per task', { listId: list.id },
          { question: 'Who does this? The rules name no lead for this list, so no name is proposed.', taskIds: items.map(x => x.task.id) });
      }
    }

    if (f.kind === 'tag-words') {
      const [right, ...others] = f.about.words;
      for (const x of items) {
        const remove = x.task.tags.filter(t => others.some(w => lower(w) === lower(t)));
        const there = x.task.tags.some(t => lower(t) === lower(right));
        step(f, 'retag', `Tag "${x.task.name}": ${remove.join(', ')} becomes ${right}`, `Tags: ${x.task.tags.join(', ')}`,
          `Tags: ${[...x.task.tags.filter(t => !remove.includes(t)), ...(there ? [] : [right])].join(', ')}`,
          { taskId: x.task.id, listId: x.list.id }, { addTags: there ? [] : [right], removeTags: remove });
      }
    }

    const many = items.length === 1 ? `"${items[0].task.name}"` : `${items.length} tasks`;
    const listName = lists.find(x => x.list.id === listId)?.list.name;
    const taskIds = items.map(x => x.task.id);
    if (f.kind === 'no-date' && items.length) {
      ask(f, `Say when ${many} in ${listName} must be ready`, 'No due date', 'One date per task', { listId },
        { question: 'When must this be ready? A date is never filled in by the program.', taskIds });
    }
    if (f.kind === 'overdue' && items.length) {
      ask(f, `Give ${many} in ${listName} a new date, or close ${items.length === 1 ? 'it' : 'them'}`, 'Date is gone', 'New date, or closed', { listId },
        { question: 'Is this still needed? If yes, what is the new date?', taskIds });
    }
    if (f.kind === 'stale' && items.length) {
      ask(f, `Keep or close ${many} in ${listName}`, 'Open, not touched', 'Closed, or with a new date', { listId },
        { question: 'Is this still needed?', taskIds });
    }
    if (f.kind === 'done-with-open-subtasks') {
      const main = items[0];
      ask(f, `Finish or reopen "${main.task.name}"`, 'Main task finished, subtasks open', 'Both finished, or both open', { taskId: main.task.id, listId },
        { question: 'Is the open subtask still needed? If yes, reopen the main task. If no, close the subtask.', taskIds });
    }
    if (f.kind === 'status-words') {
      const places = f.about.words.map(w => ({ word: w, spaces: [...new Set(lists.filter(l => l.list.statuses.some(s => lower(s.name) === lower(w))).map(l => l.space.name))] }));
      const [right, ...wrong] = places;
      ask(f, `Use one word for the status: ${right.word}`, places.map(x => x.word).join(' / '), right.word, { listId },
        { question: 'The ClickUp API cannot rename a status, so a person does this once for each space.',
          manual: wrong.flatMap(w => w.spaces.map(s => `Open the settings of the space "${s}", go to its task statuses and rename "${w.word}" to "${right.word}". The tasks keep their place.`)) });
    }
    if (f.kind === 'double-fields') {
      const group = snapshot.fields.filter(x => f.about.fieldIds.includes(x.id)).toSorted((a, b) => b.used - a.used);
      const [right, ...wrong] = group;
      ask(f, `Keep one field: ${right.name}`, group.map(x => x.name).join(' / '), right.name, {},
        { question: 'Are these really the same number? If yes, keep the one that is used most.',
          manual: wrong.flatMap(w => [`Copy the values of "${w.name}" into "${right.name}" (${w.used} ${w.used === 1 ? 'task' : 'tasks'}).`, `Check the totals, then delete the field "${w.name}".`]) });
    }
    if (f.kind === 'empty-list') {
      ask(f, `Archive the empty list "${listName}"`, 'Empty list', 'Gone from the sidebar', { listId },
        { question: 'Is this list still needed, and does it really hold no archived tasks? If it must stay empty, add its name to keepEmptyLists in rules.json.' });
    }
  }

  const order = { retag: 0, assign: 1, move: 2, 'close-duplicate': 3 };
  auto.sort((a, b) => order[a.step.kind] - order[b.step.kind]);
  const steps = [...auto, ...byHand].map(({ finding, step: s }, i) => {
    const id = String(i + 1);
    finding.stepIds.push(id);
    return { id, ...s };
  });
  // A task in the wrong place that is also a copy is closed, not moved. Point the finding to that step.
  for (const f of findings.filter(f => f.kind !== 'duplicate')) {
    for (const p of f.proof) {
      const dup = closing.get(p.taskId);
      if (dup && !f.stepIds.includes(dup.stepIds[0])) f.stepIds.push(dup.stepIds[0]);
    }
  }
  return steps;
}
