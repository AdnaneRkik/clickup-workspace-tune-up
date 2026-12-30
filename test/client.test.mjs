import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFake } from './fake-clickup.mjs';
import { buildSnapshot } from '../sample/build.mjs';
import { createClient } from '../lib/client.mjs';
import { readWorkspace } from '../lib/read.mjs';
import { check } from '../lib/check.mjs';
import { score } from '../sample/score.mjs';
import { clientFor, ready, rules, key, tiny, TAKEN_AT, id } from './helpers.mjs';

test('reads the whole workspace, only with GET, and finds the same as in the sample file', async () => {
  const fake = createFake(buildSnapshot());
  const snapshot = await readWorkspace(clientFor(fake), fake.teamId, { now: () => TAKEN_AT });
  assert.deepEqual(fake.writes(), []);
  const expected = buildSnapshot();
  const strip = s => JSON.parse(JSON.stringify(s.spaces, (k, v) => (k === 'url' ? undefined : v)));
  assert.deepEqual(strip(snapshot), strip(expected));
  assert.deepEqual(snapshot.fields, expected.fields);
  assert.deepEqual(snapshot.people, expected.people);
  assert.equal(score(snapshot, check(snapshot, rules), key).found, 49);
});

test('no email address gets into the snapshot', async () => {
  const { snapshot } = await ready();
  assert.ok(!JSON.stringify(snapshot).includes('@'));
});

test('a list with 250 tasks is read in three pages', async () => {
  const fake = createFake(tiny({ Big: Array.from({ length: 250 }, () => ({})) }));
  const snapshot = await readWorkspace(clientFor(fake), fake.teamId);
  assert.equal(snapshot.spaces[0].lists[0].tasks.length, 250);
  assert.equal(fake.calls.filter(c => c.path.endsWith('/task')).length, 3);
});

test('429: waits until the reset time, then goes on, and nothing is lost', async () => {
  const waits = [];
  const fake = createFake(buildSnapshot(), { limit: 20 });
  const client = clientFor(fake, { onWait: ms => waits.push(ms) });
  const snapshot = await readWorkspace(client, fake.teamId);
  assert.ok(waits.length >= 2 && waits.every(ms => ms > 1000 && ms <= 61500), String(waits));
  assert.equal(score(snapshot, check(snapshot, rules, TAKEN_AT), key).found, 49);
});

test('429 on a write: ClickUp did nothing, so it is sent again, and it lands once', async () => {
  const fake = createFake(buildSnapshot(), { limit: 1 });
  const client = clientFor(fake);
  await client.teams();
  await client.addComment(id('bb01'), 'hello');
  assert.equal(fake.comments.length, 1);
});

test('gives up on a wait that is longer than allowed', async () => {
  const fake = createFake(buildSnapshot(), { limit: 0 });
  await assert.rejects(clientFor(fake, { maxWaitMs: 2000 }).teams(), e => e.status === 429);
});

test('a failed read is tried again, a failed write never', async () => {
  const fake = createFake(buildSnapshot());
  const client = clientFor(fake);
  let broken = 2;
  fake.before = () => (broken-- > 0 ? new Response('oops', { status: 502 }) : null);
  assert.equal((await client.teams()).length, 1);
  assert.equal(fake.calls.length, 3);

  fake.calls.length = 0;
  fake.before = () => new Response('oops', { status: 502 });
  await assert.rejects(client.addComment(id('bb01'), 'x'), e => e.unsure === true);
  assert.equal(fake.calls.length, 1);
  fake.before = () => { throw new TypeError('network'); };
  await assert.rejects(client.addComment(id('bb01'), 'x'), e => e.unsure === true);
  assert.equal(fake.calls.length, 2);
});

test('the token is in the header and never in an error', async () => {
  const fake = createFake(buildSnapshot());
  const client = createClient({ token: 'pk_wrong_secret', base: 'https://fake.test/api', fetch: fake.fetch });
  await assert.rejects(client.teams(), e => e.status === 401 && !String(e.stack).includes('pk_wrong_secret'));
});

test('all comments are read, also more than one page', async () => {
  const fake = createFake(buildSnapshot());
  const client = clientFor(fake);
  for (let i = 0; i < 60; i++) await client.addComment(id('bb01'), `c${i}`);
  assert.equal((await client.comments(id('bb01'))).length, 60);
});
