import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../lib/check.mjs';
import { score } from '../sample/score.mjs';
import { buildSnapshot } from '../sample/build.mjs';
import { rules, key, readJson, tiny, TAKEN_AT, DAY } from './helpers.mjs';

const kinds = (snapshot, r = rules) => check(snapshot, r).map(f => f.kind);
const has = (kind, lists, options) => kinds(tiny(lists, options)).includes(kind);

test('the sample: 49 of 50 planted problems, no false alarm, nothing outside the key', () => {
  const snapshot = readJson('../sample/snapshot.json');
  const r = score(snapshot, check(snapshot, rules), key);
  assert.equal(r.planted, 50);
  assert.deepEqual(r.missed.map(m => m.id), ['P06'], 'only the copy in completely different words is missed');
  assert.deepEqual(r.falseAlarms, []);
  assert.deepEqual(r.extra, []);
});

test('the score itself notices a missed problem, a false alarm and a report outside the key', () => {
  const snapshot = readJson('../sample/snapshot.json');
  const findings = check(snapshot, rules);
  const without = score(snapshot, findings.filter(f => f.kind !== 'empty-list'), key);
  assert.ok(without.missed.some(m => m.id === 'P50'));
  const wrong = { kind: 'overdue', title: '', proof: [{ taskId: 'task-ad07' }] };
  const more = score(snapshot, [...findings, wrong], key);
  assert.deepEqual(more.falseAlarms.map(t => t.id), ['T17']);
  assert.deepEqual(more.extra, ['overdue: ad07']);
});

test('snapshot.json is up to date with workspace.mjs', () => {
  assert.deepEqual(readJson('../sample/snapshot.json'), JSON.parse(JSON.stringify(buildSnapshot())));
});

test('duplicate: small words and word order do not matter, numbers do', () => {
  assert.ok(has('duplicate', { A: [{ name: 'Send the logo to the printer' }, { name: 'Send logo to printer!' }] }));
  assert.ok(has('duplicate', { A: [{ name: 'Add size guide' }, { name: 'Size guide - add' }] }));
  assert.ok(!has('duplicate', { A: [{ name: 'Design round 1' }, { name: 'Design round 2' }] }));
});

test('duplicate: not across two clients, not with a finished task, not under two main tasks', () => {
  assert.ok(!has('duplicate', { 'Yewtide Yoga': [{ name: 'Cookie text' }], 'Ambleford Dental': [{ name: 'Cookie text' }] }));
  assert.ok(!has('duplicate', { A: [{ name: 'Renew certificate', status: 'complete' }, { name: 'Renew certificate' }] }));
  assert.ok(!has('duplicate', { A: [{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two' }, { name: 'Test', parent: 'm1' }, { name: 'Test', parent: 'm2' }] }));
});

test('duplicate: names in other alphabets are not all the same', () => {
  assert.ok(!has('duplicate', { A: [{ name: '新しいロゴ' }, { name: '請求書を送る' }] }));
  assert.ok(!has('duplicate', { A: [{ name: '!!!' }, { name: '???' }] }));
});

test('no-owner: started work only, and a subtask is covered by its main task', () => {
  assert.ok(has('no-owner', { A: [{ status: 'in progress', ownerIds: [] }] }));
  assert.ok(!has('no-owner', { A: [{ ownerIds: [] }, { status: 'approved', ownerIds: [] }, { status: 'complete', ownerIds: [] }] }));
  assert.ok(!has('no-owner', { A: [{ id: 'm', status: 'in progress' }, { parent: 'm', status: 'in progress', ownerIds: [], due: null }] }));
});

test('no-date: started work only, not when it is on hold', () => {
  assert.ok(has('no-date', { A: [{ status: 'in progress', due: null }] }));
  assert.ok(!has('no-date', { A: [{ status: 'on hold', due: null }, { due: null }, { status: 'complete', due: null }] }));
});

test('overdue: yesterday is late, today is not, finished is not', () => {
  assert.ok(has('overdue', { A: [{ due: TAKEN_AT - DAY }] }));
  assert.ok(!has('overdue', { A: [{ due: TAKEN_AT - 6 * 3600000 }] }), 'due at 4 this morning is due today');
  assert.ok(!has('overdue', { A: [{ due: TAKEN_AT - 9 * DAY, status: 'approved' }] }));
});

test('overdue: the day is the day of the company, not of the server', () => {
  const snapshot = tiny({ A: [{ due: Date.UTC(2026, 11, 29, 23, 30) }] });
  assert.ok(kinds(snapshot).includes('overdue'), 'in London that is 29 December, so late on the 30th');
  assert.ok(!kinds(snapshot, { ...rules, timeZone: 'Europe/Madrid' }).includes('overdue'), 'in Madrid it is already the 30th');
});

test('wrong-place: only from Inbox and Misc, with exactly one client, and not own work', () => {
  const client = { 'Yewtide Yoga': [{}], 'Ambleford Dental': [{}] };
  assert.ok(has('wrong-place', { ...client, Inbox: [{ name: 'Yewtide: new photo' }] }));
  assert.ok(!has('wrong-place', { ...client, Blog: [{ name: 'Yewtide: new photo' }] }));
  assert.ok(!has('wrong-place', { ...client, Inbox: [{ name: 'Compare Yewtide and Ambleford' }] }));
  assert.ok(!has('wrong-place', { ...client, Inbox: [{ name: 'Yewtide photos for our case study' }] }));
  assert.ok(!has('wrong-place', { ...client, Inbox: [{ name: 'Yewtideland tickets' }] }), 'only whole words');
  assert.ok(!has('wrong-place', { Inbox: [{ name: 'Yewtide: new photo' }] }), 'the client has no list');
});

test('done-with-open-subtasks', () => {
  assert.ok(has('done-with-open-subtasks', { A: [{ id: 'm', status: 'complete' }, { parent: 'm' }] }));
  assert.ok(!has('done-with-open-subtasks', { A: [{ id: 'm', status: 'complete' }, { parent: 'm', status: 'complete' }] }));
  assert.ok(!has('done-with-open-subtasks', { A: [{ id: 'm' }, { parent: 'm', status: 'complete' }] }));
});

test('status-words: only words that the rules call the same', () => {
  const s = (name, type = 'custom') => ({ name, type });
  assert.ok(has('status-words', { A: [{}] }, { statuses: [s('to do', 'open'), s('doing'), s('WIP')] }));
  assert.ok(!has('status-words', { A: [{}] }, { statuses: [s('to do', 'open'), s('waiting for client'), s('on hold')] }));
});

test('double-fields: spelling only, unless the rules say more', () => {
  const f = (id, name) => ({ id, name, type: 'number', listIds: ['l1'], used: 1 });
  assert.ok(has('double-fields', { A: [{}] }, { fields: [f('1', 'Budget'), f('2', 'budget $')] }));
  const other = tiny({ A: [{}] }, { fields: [f('1', 'Budget'), f('2', 'Money')] });
  assert.ok(!kinds(other).includes('double-fields'));
  assert.ok(kinds(other, { ...rules, sameField: [['Budget', 'Money']] }).includes('double-fields'));
});

test('tag-words: two words in one space, finished tasks do not count', () => {
  assert.ok(has('tag-words', { A: [{ tags: ['urgent'] }, { tags: ['asap'] }] }));
  assert.ok(!has('tag-words', { A: [{ tags: ['asap'] }] }));
  assert.ok(!has('tag-words', { A: [{ tags: ['urgent'] }, { tags: ['asap'], status: 'complete' }] }));
});

test('empty-list: finished tasks count as content, and a list can be empty on purpose', () => {
  assert.ok(has('empty-list', { A: [] }));
  assert.ok(!has('empty-list', { A: [{ status: 'complete' }], Templates: [] }));
});

test('stale: 31 days is, 29 days is not, finished is not', () => {
  assert.ok(has('stale', { A: [{ updated: TAKEN_AT - 31 * DAY }] }));
  assert.ok(!has('stale', { A: [{ updated: TAKEN_AT - 29 * DAY }, { updated: TAKEN_AT - 90 * DAY, status: 'complete' }] }));
});
