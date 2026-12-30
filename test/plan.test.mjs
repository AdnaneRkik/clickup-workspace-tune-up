import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../lib/check.mjs';
import { makePlan, matchStatus, leadOf } from '../lib/plan.mjs';
import { applyToSnapshot } from '../lib/simulate.mjs';
import { score } from '../sample/score.mjs';
import { readWorkspace } from '../lib/read.mjs';
import { rules, key, readJson, tiny, id, ready, TAKEN_AT } from './helpers.mjs';

const sample = readJson('../sample/snapshot.json');
const plan = (snapshot = sample, r = rules) => { const findings = check(snapshot, r); return { findings, steps: makePlan(snapshot, findings, r) }; };

test('every finding has a step, every step has a finding, and the numbers are 1, 2, 3', () => {
  const { findings, steps } = plan();
  assert.deepEqual(steps.map(s => s.id), steps.map((_, i) => String(i + 1)));
  for (const f of findings) assert.ok(f.stepIds.length > 0 && f.stepIds.every(i => steps.some(s => s.id === i)), f.title);
  for (const s of steps) {
    assert.ok(findings.find(f => f.id === s.findingId).stepIds.includes(s.id));
    assert.equal(s.needs === 'person', s.kind === 'by-hand');
    assert.equal(s.canUndo, s.needs === 'approval');
  }
});

test('a copy in the Inbox is closed, not moved', () => {
  const { steps } = plan();
  const forCopy = steps.filter(s => s.target.taskId === id('in01'));
  assert.deepEqual(forCopy.map(s => s.kind), ['close-duplicate']);
  assert.equal(forCopy[0].change.keepTaskId, id('bb02'));
});

test('two copies with other information go to a person', () => {
  const { steps } = plan();
  const s = steps.filter(x => x.target.taskId === id('ad10'));
  assert.deepEqual(s.map(x => x.kind), ['by-hand']);
  assert.match(s[0].change.reason, /text, due date/);
});

test('a copy with subtasks is never closed by the program', () => {
  const { steps } = plan(tiny({ A: [{ name: 'Same' }, { id: 'copy', name: 'Same' }, { parent: 'copy', name: 'Under it' }] }));
  assert.ok(!steps.some(s => s.kind === 'close-duplicate'));
});

test('a copy with a checklist, a dependency or time on it goes to a person', async () => {
  for (const [name, value, word] of [['checklists', [{ id: 'c' }], 'checklist'], ['dependencies', [{ task_id: 'x' }], 'dependency'], ['time_spent', 60000, 'tracked time'], ['time_estimate', 60000, 'time estimate']]) {
    const { fake, client } = await ready();
    fake.tasks.get(id('in01'))[name] = value;
    const { steps } = plan(await readWorkspace(client, fake.teamId, { now: () => TAKEN_AT }));
    const s = steps.filter(x => x.target.taskId === id('in01'));
    assert.ok(!s.some(x => x.kind === 'close-duplicate'), word);
    assert.ok(s.find(x => x.kind === 'by-hand').change.reason.includes(word));
  }
});

test('the same words in another order: only a direction makes it another job', () => {
  const kinds = (a, b) => plan(tiny({ A: [{ name: a }, { name: b }] })).steps.map(s => s.kind);
  assert.deepEqual(kinds('Move photos from shop to blog', 'Move photos from blog to shop'), ['by-hand']);
  assert.deepEqual(kinds('Add size guide', 'Size guide - add'), ['close-duplicate']);
  assert.deepEqual(kinds('Send the offer to Anna', 'Send offer to Anna'), ['close-duplicate']);
});

test('two lists with the name of the client: a person chooses', () => {
  const lists = tiny({ Inbox: [{ name: 'Yewtide: new timetable' }], 'Yewtide Yoga': [], Other: [{}] });
  assert.ok(plan(lists).steps.some(s => s.kind === 'move'));
  lists.spaces[0].lists.push({ ...lists.spaces[0].lists[1], id: 'l9' });
  const { steps } = plan(lists);
  assert.ok(!steps.some(s => s.kind === 'move'));
  assert.ok(steps.some(s => /There are 2 lists/.test(s.change.question)));
});

test('a missing date is asked, never filled in', () => {
  const { findings, steps } = plan();
  for (const f of findings.filter(x => ['no-date', 'overdue'].includes(x.kind))) {
    for (const i of f.stepIds) assert.notEqual(steps.find(s => s.id === i).kind, 'assign');
  }
  assert.ok(!JSON.stringify(steps.filter(s => s.needs === 'approval')).includes('due'));
});

test('an owner is proposed only when the rules name a lead', () => {
  const { steps } = plan();
  assert.ok(!steps.some(s => s.kind === 'assign' && s.target.taskId === id('mv01')));
  assert.ok(steps.some(s => s.kind === 'by-hand' && s.change.taskIds?.includes(id('mv01')) && /Who does this/.test(s.change.question)));
  assert.equal(leadOf('Admin', { people: [{ id: '9', name: 'Somebody Else' }, { id: '8', name: 'Other' }] }, rules), null, 'a lead who left');
  assert.equal(leadOf('Admin', { people: [{ id: '9', name: 'Only One' }] }, rules).id, '9');
});

test('moving to another space: the status gets the word of the new list', () => {
  const { steps } = plan();
  const s = steps.find(x => x.kind === 'move' && x.target.taskId === id('ms01'));
  assert.equal(s.change.statusTo, 'in progress');
  const list = { statuses: [{ name: 'new', type: 'open' }, { name: 'a', type: 'custom' }, { name: 'b', type: 'custom' }] };
  assert.equal(matchStatus({ name: 'to do', type: 'open' }, list, rules).name, 'new');
  assert.equal(matchStatus({ name: 'on hold', type: 'custom' }, list, rules), null, 'two choices: ask a person');
});

test('the status words come with one manual job for each space', () => {
  const s = plan().steps.find(x => x.change.manual && /status/.test(x.title));
  assert.equal(s.change.manual.length, 2);
  assert.equal(s.needs, 'person');
});

test('simulate: the original stays the same, the approved problems are gone, no new ones', () => {
  const { steps } = plan();
  const before = JSON.stringify(sample);
  const after = applyToSnapshot(sample, steps);
  assert.equal(JSON.stringify(sample), before);
  const left = check(after, rules);
  for (const kind of ['wrong-place', 'tag-words']) assert.ok(!left.some(f => f.kind === kind), kind);
  assert.equal(left.filter(f => f.kind === 'duplicate').length, 1);
  assert.equal(left.filter(f => f.kind === 'no-owner').length, 2);
  assert.deepEqual(score(after, left, key).falseAlarms, []);
  const count = s => s.spaces.flatMap(x => [...x.folders.flatMap(f => f.lists), ...x.lists]).reduce((n, l) => n + l.tasks.length, 0);
  assert.equal(count(after), count(sample), 'no task is lost');
});

test('the parts for the page use nothing from Node', () => {
  for (const file of ['check', 'plan', 'simulate']) {
    const code = readFileSync(new URL(`../lib/${file}.mjs`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /node:|process\.|require\(/, file);
  }
});
