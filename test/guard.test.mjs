import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuard, memoryStore, d1Store, isSigned, EVENTS } from '../lib/guard.mjs';
import { createFake, signedRequest, SECRET } from './fake-clickup.mjs';
import { clientFor, rules, tiny } from './helpers.mjs';

function setup(task = { status: 'in progress', ownerIds: [], due: null }) {
  const fake = createFake(tiny({ A: [{ id: 'main' }, { id: 'x', ...task }] }));
  const guard = createGuard({ client: clientFor(fake), secret: SECRET, store: memoryStore(), rules });
  const event = (extra = {}) => ({ event: 'taskUpdated', task_id: 'x', webhook_id: 'hook-1', history_items: [{ id: 'h1' }], ...extra });
  /** Sends every event that ClickUp would send, until it is quiet. */
  const settle = async () => {
    let rounds = 0;
    while (fake.events.length) {
      assert.ok(++rounds < 50, 'the guard answers its own changes for ever');
      await guard(signedRequest(fake.events.shift()));
    }
    return rounds;
  };
  return { fake, guard, event, settle, task: () => fake.tasks.get('x') };
}

test('a wrong, missing or old-body signature is refused, and nothing is read', async () => {
  const { fake, guard, event } = setup();
  const good = signedRequest(event());
  const signature = good.headers.get('X-Signature');
  const tries = [
    signedRequest(event(), 'other secret'),
    new Request('https://guard.example/', { method: 'POST', body: JSON.stringify(event()) }),
    new Request('https://guard.example/', { method: 'POST', body: JSON.stringify(event({ task_id: 'main' })), headers: { 'X-Signature': signature } }),
    new Request('https://guard.example/', { method: 'POST', body: JSON.stringify(event()), headers: { 'X-Signature': 'zz' } })
  ];
  for (const request of tries) {
    const { status } = await guard(request);
    assert.equal(status, 403);
  }
  assert.deepEqual(fake.calls, []);
});

test('the signature of the example in the ClickUp docs style', async () => {
  const body = '{"webhook_id":"7689a169-a000-4985-8676-6902b96d6627","event":"taskCreated","task_id":"c0j"}';
  // Made with: printf '%s' "$body" | openssl dgst -sha256 -hmac secret
  assert.equal(await isSigned(body, '4830bf524f6e29a3e8da953936c6f21c1fea2b9669b825d3e1be293ef3416c8c', 'secret'), true);
  assert.equal(await isSigned(body, '4830bf524f6e29a3e8da953936c6f21c1fea2b9669b825d3e1be293ef3416c8c', ''), false, 'an empty secret never fits');
});

test('started work without owner and date: one comment and the tag', async () => {
  const { fake, guard, event, task } = setup();
  assert.equal((await guard(signedRequest(event()))).status, 200);
  assert.deepEqual(task().tags, ['needs info']);
  assert.equal(fake.comments.length, 1);
  assert.match(fake.comments[0].comment_text, /an owner and a due date/);
  assert.ok(!fake.comments[0].comment_text.includes('@'));
});

test('it does not answer its own changes', async () => {
  const { fake, guard, event, settle } = setup();
  await guard(signedRequest(event()));
  assert.ok(await settle() > 0);
  assert.equal(fake.comments.length, 1);
  assert.equal(fake.writes().filter(c => c.path.includes('/tag/')).length, 1);
});

test('the same event again is ignored without a request to ClickUp', async () => {
  const { fake, guard, event } = setup({ status: 'in progress', due: null });
  await guard(signedRequest(event()));
  fake.calls.length = 0;
  assert.equal(await (await guard(signedRequest(event({ event: 'taskStatusUpdated' })))).text(), 'seen before');
  assert.deepEqual(fake.calls, []);
});

test('many events at the same time: still one comment', async () => {
  const { fake, event } = setup();
  const slow = async (...args) => { await new Promise(done => setTimeout(done, 5)); return fake.fetch(...args); };
  const guard = createGuard({ client: clientFor(fake, { fetch: slow }), secret: SECRET, store: memoryStore(), rules });
  await Promise.all(Array.from({ length: 10 }, (_, i) => guard(signedRequest(event({ history_items: [{ id: `p${i}` }] })))));
  assert.equal(fake.comments.length, 1);
});

test('fixed: the tag goes. Broken again: the tag comes back, but no second comment', async () => {
  const { fake, guard, event, settle, task } = setup();
  await guard(signedRequest(event()));
  task().ownerIds = ['1'];
  fake.changed(task(), 'taskAssigneeUpdated');
  await settle();
  assert.deepEqual(task().tags, ['needs info'], 'the date is still missing');
  task().due = 1;
  fake.changed(task(), 'taskDueDateUpdated');
  await settle();
  assert.deepEqual(task().tags, []);
  task().ownerIds = [];
  fake.changed(task(), 'taskAssigneeUpdated');
  await settle();
  assert.deepEqual(task().tags, ['needs info']);
  assert.equal(fake.comments.length, 1);
});

test('leaves alone: not started, on hold with an owner, finished, subtask', async () => {
  for (const t of [{ ownerIds: [], due: null }, { status: 'on hold', due: null }, { status: 'complete', ownerIds: [], due: null }, { status: 'in progress', ownerIds: [], due: null, parent: 'main' }]) {
    const { fake, guard, event } = setup(t);
    await guard(signedRequest(event()));
    assert.deepEqual(fake.writes(), [], JSON.stringify(t));
  }
});

test('ClickUp is down for a moment: the event is given back, and the next try works', async () => {
  const { fake, guard, event, task } = setup();
  let broken = true;
  fake.before = call => (broken && call.method === 'POST' && call.path.endsWith('/comment') ? new Response('', { status: 500 }) : null);
  assert.equal((await guard(signedRequest(event()))).status, 500);
  assert.deepEqual(task().tags, []);
  broken = false;
  assert.equal((await guard(signedRequest(event()))).status, 200);
  assert.deepEqual(task().tags, ['needs info']);
  assert.equal(fake.comments.length, 1);
});

test('the comment landed but the answer was lost: the next try writes no second one', async () => {
  const { fake, guard, event, task } = setup();
  let once = true;
  fake.after = call => { if (once && call.method === 'POST' && call.path.endsWith('/comment')) { once = false; return new Response('', { status: 504 }); } };
  assert.equal((await guard(signedRequest(event()))).status, 500);
  assert.equal((await guard(signedRequest(event()))).status, 200);
  assert.equal(fake.comments.length, 1);
  assert.deepEqual(task().tags, ['needs info']);
});

test('a deleted task, another event, no JSON and GET give a calm answer', async () => {
  const { fake, guard, event } = setup();
  fake.tasks.delete('x');
  assert.equal((await guard(signedRequest(event()))).status, 200);
  assert.equal((await guard(signedRequest(event({ event: 'taskCommentPosted', history_items: [{ id: 'c' }] })))).status, 200);
  assert.equal((await guard(signedRequest('no json'))).status, 400);
  assert.equal((await guard(new Request('https://guard.example/'))).status, 405);
  assert.ok(!EVENTS.includes('taskTagUpdated') && !EVENTS.includes('taskCommentPosted'));
});

test('the D1 store gives a key away once (real SQLite)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE seen (key TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  const d1 = { prepare: sql => ({ bind: (...args) => ({ run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }) }) }) };
  const store = d1Store(d1);
  assert.equal(await store.claim('a'), true);
  assert.equal(await store.claim('a'), false);
  await store.release('a');
  assert.equal(await store.claim('a'), true);
});
