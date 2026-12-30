import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../lib/apply.mjs';
import { undo } from '../lib/undo.mjs';
import { check } from '../lib/check.mjs';
import { makePlan } from '../lib/plan.mjs';
import { readWorkspace } from '../lib/read.mjs';
import { applyToSnapshot } from '../lib/simulate.mjs';
import { createFake } from './fake-clickup.mjs';
import { ready, visible, clientFor, rules, tiny, id, TAKEN_AT, DAY } from './helpers.mjs';

const everything = steps => new Set(steps.filter(s => s.needs === 'approval').map(s => s.id));

test('nothing approved: not one request that changes something', async () => {
  const { fake, client, snapshot, steps, log, save } = await ready();
  assert.deepEqual(await applyPlan(client, snapshot, steps, { approved: new Set(), save }), []);
  assert.deepEqual(fake.writes(), []);
  assert.deepEqual(log, []);
});

test('one step approved: only that task changes', async () => {
  const { fake, client, snapshot, steps, save, stepFor } = await ready();
  const before = visible(fake);
  const s = stepFor('assign', 'bb06');
  const [r] = await applyPlan(client, snapshot, steps, { approved: new Set([s.id]), save });
  assert.equal(r.status, 'done');
  const after = visible(fake);
  assert.deepEqual(Object.keys(after).filter(k => JSON.stringify(after[k]) !== JSON.stringify(before[k])), [id('bb06')]);
  assert.deepEqual(after[id('bb06')].ownerIds, ['501']);
});

test('a job for a person is not done, also when somebody approves it', async () => {
  const { fake, client, snapshot, steps, save } = await ready();
  const byHand = new Set(steps.filter(s => s.needs === 'person').map(s => s.id));
  const results = await applyPlan(client, snapshot, steps, { approved: byHand, save });
  assert.ok(results.length > 20 && results.every(r => r.status === 'skipped'));
  assert.deepEqual(fake.writes(), []);
});

test('no place for the undo file: nothing is changed', async () => {
  const { fake, client, snapshot, steps } = await ready();
  await assert.rejects(applyPlan(client, snapshot, steps, { approved: everything(steps) }));
  const results = await applyPlan(client, snapshot, steps, { approved: everything(steps), save: async () => { throw new Error('disk is full'); } });
  assert.equal(results[0].status, 'failed');
  assert.deepEqual(fake.writes(), []);
});

test('all approved: ClickUp looks like the simulation, and nothing is deleted', async () => {
  const { fake, client, snapshot, steps, save } = await ready();
  const results = await applyPlan(client, snapshot, steps, { approved: everything(steps), save });
  assert.deepEqual(results.filter(r => r.status !== 'done'), []);
  assert.equal(results.length, 21);
  assert.equal(fake.tasks.size, 108);
  const now = await readWorkspace(client, fake.teamId, { now: () => TAKEN_AT });
  const short = s => s.spaces.flatMap(x => [...x.folders.flatMap(f => f.lists), ...x.lists]).flatMap(l => l.tasks.map(t => `${l.name}|${t.id}|${t.status.name}|${t.ownerIds}|${[...t.tags].sort()}|${t.due}`)).sort();
  assert.deepEqual(short(now), short(applyToSnapshot(snapshot, steps)));
});

test('the old value is in the undo file before each write', async () => {
  const { fake, client, snapshot, steps, log } = await ready();
  const order = [];
  fake.before = call => { if (call.method !== 'GET') order.push('write'); return null; };
  await applyPlan(client, snapshot, steps, { approved: everything(steps), save: async e => { log.push(e); if (e.state === 'start') order.push('save'); } });
  assert.ok(order.length > 40);
  assert.ok(order.every((x, i) => x === (i % 2 ? 'write' : 'save')), order.join(' '));
});

test('a task that a person changed since the snapshot is skipped, the rest goes on', async () => {
  const { fake, client, snapshot, steps, save, stepFor } = await ready();
  const byPerson = [
    ['assign', 'bb06', t => { t.ownerIds = ['502']; }],
    ['assign', 'yy02', t => { t.name = 'Fixed already?'; }],
    ['assign', 'mc09', t => { t.text = 'I am on it'; }],
    ['move', 'in02', t => { t.due = TAKEN_AT; }],
    ['retag', 'tf06', t => { t.tags.push('legal'); }],
    ['close-duplicate', 'tf09', t => { t.status = { name: 'in progress', type: 'custom' }; }]
  ];
  for (const [, ref, change] of byPerson) { const t = fake.tasks.get(id(ref)); change(t); t.updated += 5000; }
  // Only a comment: the fields are the same, but somebody worked on it.
  fake.tasks.get(id('am05')).updated += 5000;
  const before = visible(fake);
  const results = await applyPlan(client, snapshot, steps, { approved: everything(steps), save });
  for (const [kind, ref] of [...byPerson, ['assign', 'am05']]) {
    const r = results.find(x => x.stepId === stepFor(kind, ref).id);
    assert.equal(r.status, 'skipped', ref);
    assert.deepEqual(visible(fake)[id(ref)], before[id(ref)], ref);
  }
  assert.equal(results.filter(r => r.status === 'done').length, 14);
});

test('a change is also seen when ClickUp does not move the "updated" time', async () => {
  const { fake, client, snapshot, steps, save, stepFor } = await ready();
  fake.tasks.get(id('bb06')).due = TAKEN_AT + 40 * DAY;
  const results = await applyPlan(client, snapshot, steps, { approved: new Set([stepFor('assign', 'bb06').id]), save });
  assert.match(results[0].text, /due date/);
  assert.deepEqual(fake.writes(), []);
});

test('a person changes a task between two steps of the same run: the second step is skipped', async () => {
  const { fake, client, snapshot, steps, save, stepFor } = await ready();
  const [retag, assign] = [stepFor('retag', 'dl03'), stepFor('assign', 'dl03')];
  const slow = async e => { await save(e); if (e.op === 'owner' && e.taskId === id('yy02')) fake.tasks.get(id('dl03')).ownerIds = ['504']; };
  const results = await applyPlan(client, snapshot, steps, { approved: new Set([retag.id, stepFor('assign', 'yy02').id, assign.id]), save: slow });
  assert.deepEqual(results.map(r => r.status), ['done', 'done', 'skipped']);
  assert.deepEqual(fake.tasks.get(id('dl03')).ownerIds, ['504']);
});

test('a copy is not closed when the task to keep was finished already in the snapshot', async () => {
  const { fake, client, steps, save, stepFor } = await ready();
  const keep = fake.tasks.get(id('tf08'));
  keep.status = { name: 'complete', type: 'closed' };
  const later = await readWorkspace(client, fake.teamId, { now: () => TAKEN_AT });
  const [r] = await applyPlan(client, later, steps, { approved: new Set([stepFor('close-duplicate', 'tf09').id]), save });
  assert.match(r.text, /is finished/);
  assert.deepEqual(fake.writes(), []);
});

test('a copy stays open when the task to keep is finished, changed or gone', async () => {
  for (const change of [
    (fake, t) => { t.status = { name: 'complete', type: 'closed' }; t.updated++; },
    (fake, t) => { t.name = 'Something else'; t.updated++; },
    (fake, t) => { fake.tasks.delete(t.id); }
  ]) {
    const { fake, client, snapshot, steps, save, stepFor } = await ready();
    change(fake, fake.tasks.get(id('tf08')));
    const s = stepFor('close-duplicate', 'tf09');
    const [r] = await applyPlan(client, snapshot, steps, { approved: new Set([s.id]), save });
    assert.equal(r.status, 'skipped');
    assert.equal(fake.tasks.get(id('tf09')).status.type, 'open');
    assert.deepEqual(fake.writes(), []);
  }
});

test('a copy with its own file, comment or new checklist stays open', async () => {
  for (const [word, change] of [
    ['attachment', (fake, t) => { t.attachments = [{ id: 'a' }]; }],
    ['checklist', (fake, t) => { t.checklists = [{ id: 'c' }]; }],
    ['comment', (fake, t) => { fake.comments.push({ id: 'c1', taskId: t.id, comment_text: 'The client called', date: '1', reply_count: '0' }); }]
  ]) {
    const { fake, client, snapshot, steps, save, stepFor } = await ready();
    change(fake, fake.tasks.get(id('tf09')));
    const [r] = await applyPlan(client, snapshot, steps, { approved: new Set([stepFor('close-duplicate', 'tf09').id]), save });
    assert.equal(r.status, 'skipped');
    assert.ok(r.text.includes(word));
    assert.deepEqual(fake.writes(), []);
  }
});

test('a write without an answer is not sent again, the read back decides', async () => {
  const { fake, client, snapshot, steps, save, stepFor } = await ready();
  const s = stepFor('assign', 'bb06');
  let once = true;
  fake.after = call => { if (call.method === 'PUT' && once) { once = false; throw new TypeError('connection lost'); } };
  const [r] = await applyPlan(client, snapshot, steps, { approved: new Set([s.id]), save });
  assert.equal(r.status, 'done');
  assert.equal(fake.writes().length, 1);
});

test('ClickUp says OK but does nothing: the read back sees it, and the run stops', async () => {
  const { fake, client, snapshot, steps, save } = await ready();
  fake.before = call => (call.method === 'GET' ? null : new Response('{}', { status: 200 }));
  const results = await applyPlan(client, snapshot, steps, { approved: everything(steps), save });
  assert.equal(results[0].status, 'failed');
  assert.ok(results.slice(1).every(r => r.status === 'not-started'));
});

test('a move brings along custom fields that the new list does not have', async () => {
  const fake = createFake(tiny({ 'Yewtide Yoga': [{}], Misc: [{ name: 'Yewtide: banner', fields: { f1: 250 } }] }, { fields: [{ id: 'f1', name: 'Budget', type: 'number', listIds: ['l2'], used: 1 }] }));
  const client = clientFor(fake);
  const snapshot = await readWorkspace(client, fake.teamId, { now: () => TAKEN_AT });
  const steps = makePlan(snapshot, check(snapshot, rules), rules);
  const log = [];
  const results = await applyPlan(client, snapshot, steps, { approved: everything(steps), save: async e => { log.push(e); } });
  assert.deepEqual(results.map(r => r.status), ['done']);
  assert.equal(fake.tasks.get('t2').listId, 'l1');
  assert.equal(fake.tasks.get('t2').fields.f1, 250);
  await undo(client, log);
  assert.equal(fake.tasks.get('t2').listId, 'l2');
  assert.equal(fake.tasks.get('t2').fields.f1, 250);
});

test('undo puts everything back, and a second undo changes nothing', async () => {
  const { fake, client, snapshot, steps, log, save } = await ready();
  const before = visible(fake);
  await applyPlan(client, snapshot, steps, { approved: everything(steps), save });
  assert.notDeepEqual(visible(fake), before);
  const results = await undo(client, log);
  assert.ok(results.every(r => r.status === 'undone'), JSON.stringify(results.filter(r => r.status !== 'undone')));
  assert.deepEqual(visible(fake), before);
  assert.deepEqual(fake.comments, []);
  assert.deepEqual(fake.links, []);
  fake.calls.length = 0;
  assert.ok((await undo(client, log)).every(r => r.status === 'nothing-to-do'));
  assert.deepEqual(fake.writes(), []);
});

test('a crash at any write, before or after ClickUp did it, then undo: back to the start', async () => {
  const total = await (async () => {
    const { fake, client, snapshot, steps, save } = await ready();
    await applyPlan(client, snapshot, steps, { approved: everything(steps), save });
    return fake.writes().length;
  })();
  assert.ok(total > 25);
  for (const when of ['before', 'after']) {
    for (let crashAt = 1; crashAt <= total; crashAt++) {
      const { fake, client, snapshot, steps, log } = await ready();
      const before = visible(fake);
      let n = 0;
      let dead = false;
      const die = () => { dead = true; throw new TypeError('the program died'); };
      fake.before = call => { if (dead) die(); if (call.method !== 'GET' && ++n === crashAt && when === 'before') die(); return null; };
      fake.after = call => { if (call.method !== 'GET' && n === crashAt && when === 'after') die(); };
      // A dead program saves nothing any more.
      await applyPlan(client, snapshot, steps, { approved: everything(steps), save: async e => { if (dead) throw new Error('dead'); log.push(structuredClone(e)); } });
      assert.ok(dead);
      fake.before = null;
      fake.after = null;
      const results = await undo(client, log);
      assert.ok(results.every(r => r.status === 'undone' || r.status === 'nothing-to-do'), `${when} ${crashAt}`);
      assert.deepEqual(visible(fake), before, `${when} write ${crashAt}`);
      assert.deepEqual([fake.comments.length, fake.links.length], [0, 0], `${when} write ${crashAt}`);
    }
  }
});

test('undo leaves alone what a person changed since', async () => {
  const { fake, client, snapshot, steps, log, save } = await ready();
  await applyPlan(client, snapshot, steps, { approved: everything(steps), save });
  const change = (ref, fn) => { const t = fake.tasks.get(id(ref)); fn(t); t.updated += 5000; };
  change('bb06', t => { t.ownerIds = ['503']; });
  change('tf06', t => { t.tags = ['legal']; });
  change('in02', t => { t.status = { name: 'in progress', type: 'custom' }; });
  change('in03', t => { t.listId = 'list-1'; });
  change('tf09', t => { t.status = { name: 'waiting for client', type: 'custom' }; });
  fake.comments.find(c => c.taskId === id('or06')).reply_count = '1';
  const before = visible(fake);
  const results = await undo(client, log);
  for (const ref of ['bb06', 'tf06', 'in02', 'tf09']) assert.deepEqual(visible(fake)[id(ref)], before[id(ref)], ref);
  assert.equal(fake.tasks.get(id('in03')).listId, 'list-1');
  assert.ok(fake.comments.some(c => c.taskId === id('or06')), 'a comment with a reply stays');
  assert.equal(results.filter(r => r.status === 'skipped').length, 7);
  assert.equal(fake.tasks.get(id('yy02')).ownerIds.length, 0, 'the others are put back');
});
