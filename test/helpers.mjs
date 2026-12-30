import { readFileSync } from 'node:fs';
import { buildSnapshot, TAKEN_AT, DAY } from '../sample/build.mjs';
import { createClient } from '../lib/client.mjs';
import { readWorkspace } from '../lib/read.mjs';
import { check } from '../lib/check.mjs';
import { makePlan } from '../lib/plan.mjs';
import { createFake, TOKEN } from './fake-clickup.mjs';

export { TAKEN_AT, DAY };
export const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
export const rules = readJson('../rules.json');
export const key = readJson('../sample/key.json');
export const id = ref => `task-${ref}`;

export function clientFor(fake, options = {}) {
  return createClient({ token: TOKEN, base: 'https://fake.test/api', fetch: fake.fetch, now: () => fake.clock.now, sleep: async ms => { fake.clock.now += ms; }, ...options });
}

/** The sample company in the fake ClickUp, read and planned like the command line does it. */
export async function ready(options) {
  const fake = createFake(buildSnapshot(), { clock: { now: TAKEN_AT }, ...options });
  const client = clientFor(fake);
  const snapshot = await readWorkspace(client, fake.teamId, { now: () => TAKEN_AT });
  const findings = check(snapshot, rules);
  const steps = makePlan(snapshot, findings, rules);
  fake.calls.length = 0;
  const log = [];
  const save = async entry => { log.push(structuredClone(entry)); };
  const stepFor = (kind, ref) => steps.find(s => s.kind === kind && s.target.taskId === id(ref));
  return { fake, client, snapshot, findings, steps, log, save, stepFor };
}

/** The part of the tasks that people see. Without "updated", because a write and an undo both touch that. */
export const visible = fake => Object.fromEntries([...fake.tasks.values()].map(({ updated, ...t }) => [t.id, { ...t, tags: [...t.tags].sort() }]));

/** A tiny workspace for one rule: lists = { "List name": [task, ...] } */
export function tiny(lists, { statuses, fields = [], people } = {}) {
  const types = statuses ?? [{ name: 'to do', type: 'open' }, { name: 'in progress', type: 'custom' }, { name: 'on hold', type: 'custom' }, { name: 'approved', type: 'done' }, { name: 'complete', type: 'closed' }];
  let n = 0;
  const task = t => {
    n++;
    return { id: `t${n}`, name: `Task number ${n}`, text: '', url: '', ownerIds: ['1'], due: TAKEN_AT + 5 * DAY, start: null, priority: null, tags: [], parent: null, created: TAKEN_AT - 1000 + n, updated: TAKEN_AT - 1000 + n, fields: {}, ...t, status: { ...types.find(s => s.name === (t.status ?? 'to do')) } };
  };
  return {
    takenAt: TAKEN_AT,
    workspace: { id: '9001', name: 'Tiny' },
    people: people ?? [{ id: '1', name: 'Mira Solen' }, { id: '2', name: 'Theo Brandt' }],
    spaces: [{ id: 's1', name: 'Space', statuses: types, folders: [], lists: Object.entries(lists).map(([name, tasks], i) => ({ id: `l${i + 1}`, name, statuses: types, tasks: tasks.map(task) })) }],
    fields, tags: []
  };
}
