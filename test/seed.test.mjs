import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foreignContent, jobsByHand, writeSample } from '../sample/seed.mjs';
import { SPACES, FIELDS } from '../sample/workspace.mjs';
import { score } from '../sample/score.mjs';
import { check } from '../lib/check.mjs';
import { readWorkspace } from '../lib/read.mjs';
import { createFake } from './fake-clickup.mjs';
import { clientFor, rules, key, TAKEN_AT } from './helpers.mjs';

const start = [{ name: 'to do', type: 'open' }, { name: 'complete', type: 'closed' }];
const startTask = (id, name) => ({ id, name, text: '', url: '', status: start[0], ownerIds: [], due: null, start: null, priority: null, tags: [], parent: null, created: 1, updated: 1, fields: {} });

/** A new account: one person and the content ClickUp puts there itself. With `prepared` the jobs by hand are done. */
function newAccount({ prepared = true, extraTask } = {}) {
  const spaces = [{ id: 's0', name: 'Team Space', statuses: start, lists: [], folders: [{ id: 'f0', name: 'Projects', lists: [{ id: 'l0', name: 'Project 1', statuses: start, tasks: ['Task 1', 'Task 2', ...(extraTask ? [extraTask] : [])].map((n, i) => startTask(`d${i}`, n)) }] }] }];
  if (prepared) SPACES.forEach((s, i) => spaces.push({ id: `s${i + 1}`, name: s.name, statuses: s.statuses, folders: [], lists: [] }));
  const fake = createFake({ takenAt: 0, workspace: { id: '1', name: 'New' }, people: [{ id: '77', name: 'Only One' }], spaces, fields: [], tags: [] }, { clock: { now: TAKEN_AT } });
  if (prepared) FIELDS.forEach((f, i) => fake.addField({ id: `cf${i}`, name: f.key, type: f.type, spaceId: 's1' }));
  return { fake, client: clientFor(fake) };
}
const team = async client => (await client.teams())[0];

test('refuses a workspace with one own task, one own list or a second person', async () => {
  const a = newAccount({ extraTask: 'Call my accountant' });
  assert.deepEqual(await foreignContent(a.client, await team(a.client), {}), ['task "Call my accountant" in "Project 1"']);
  const b = newAccount();
  await b.client.createFolderlessList('s1', 'Real work');
  assert.equal((await foreignContent(b.client, await team(b.client), {})).length, 1);
  const c = newAccount();
  c.fake.addPerson({ id: 78, username: 'Second' });
  assert.equal((await foreignContent(c.client, await team(c.client), {})).length, 1);
  const d = newAccount();
  assert.deepEqual(await foreignContent(d.client, await team(d.client), {}), []);
});

test('says which jobs by hand are still open', async () => {
  const a = newAccount({ prepared: false });
  const open = await jobsByHand(a.client, await team(a.client));
  assert.equal(open.length, 3 * 2 + 4);
  assert.ok(open.every(j => !j.ok));
  const b = newAccount();
  assert.ok((await jobsByHand(b.client, await team(b.client))).every(j => j.ok));
  b.fake.spaces.find(s => s.name === 'Studio').statuses = start;
  assert.deepEqual((await jobsByHand(b.client, await team(b.client))).filter(j => !j.ok).length, 1);
});

test('a stopped run goes on where it stopped, and the result has the same score as the sample', async () => {
  const { fake, client } = newAccount();
  const t = await team(client);
  const done = {};
  let left = 60;
  const remember = () => { if (--left === 0) throw new Error('stopped'); };
  await assert.rejects(writeSample(client, t, { done, remember, now: TAKEN_AT }), /stopped/);
  assert.deepEqual(await foreignContent(client, t, done), []);
  await writeSample(client, t, { done, remember: () => {}, now: TAKEN_AT });

  assert.equal(fake.tasks.size, 2 + 108);
  assert.equal(fake.calls.filter(c => /\/field\//.test(c.path)).length, 12, 'twelve of the sixty uses');
  const snapshot = await readWorkspace(client, fake.teamId, { now: () => TAKEN_AT });
  snapshot.spaces = snapshot.spaces.filter(s => s.name !== 'Team Space');
  const r = score(snapshot, check(snapshot, rules), key, ref => done[`task:${ref}`]);
  assert.deepEqual([r.found, r.falseAlarms.length, r.extra.length], [49, 0, 0]);
});
