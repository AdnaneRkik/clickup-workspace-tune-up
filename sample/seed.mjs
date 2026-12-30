#!/usr/bin/env node
// Writes the sample company into an EMPTY ClickUp workspace.
//   node sample/seed.mjs           looks only, prints what you have to do by hand first
//   node sample/seed.mjs --write   writes the tasks
// It refuses a workspace that has anything else in it than what ClickUp puts in a new account.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createClient } from '../lib/client.mjs';
import { readToken } from '../cli.mjs';
import { FIELDS, SPACES } from './workspace.mjs';
import { flatten, dueDate } from './build.mjs';

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Things that ClickUp itself puts in a new account.
const DEFAULT_PLACES = ['List', 'Projects', 'Project 1', 'Project 2', 'Project Notes', 'Get Started', 'Get Started with ClickUp'];
const DEFAULT_TASKS = ['Task 1', 'Task 2', 'Task 3'];

/** Everything in the workspace that the seed did not make itself and that is not ClickUp's own start content. */
export async function foreignContent(client, team, done) {
  const strange = [];
  if (team.members.length !== 1) strange.push(`${team.members.length} people are in this workspace, a new one has 1`);
  const madeByUs = new Set(Object.values(done));
  for (const space of await client.spaces(team.id)) {
    const isSampleSpace = SPACES.some(s => same(s.name, space.name));
    const folders = await client.folders(space.id);
    const allowed = item => madeByUs.has(String(item.id)) || (!isSampleSpace && DEFAULT_PLACES.some(n => same(n, item.name)));
    for (const folder of folders) if (!allowed(folder)) strange.push(`folder "${folder.name}" in the space "${space.name}"`);
    for (const list of [...folders.flatMap(f => f.lists ?? []), ...await client.folderlessLists(space.id)]) {
      if (!allowed(list)) strange.push(`list "${list.name}" in the space "${space.name}"`);
      for (const task of await client.tasks(list.id)) {
        if (!madeByUs.has(String(task.id)) && (isSampleSpace || !DEFAULT_TASKS.some(n => same(n, task.name)))) strange.push(`task "${task.name}" in "${list.name}"`);
      }
    }
  }
  return strange;
}

/** The jobs that the ClickUp API cannot do, in order, each with "is it there?". */
export async function jobsByHand(client, team) {
  const spaces = await client.spaces(team.id);
  const jobs = [];
  for (const wanted of SPACES) {
    const space = spaces.find(s => same(s.name, wanted.name));
    jobs.push({ ok: Boolean(space), text: `Make a space called "${wanted.name}".` });
    const group = { open: 'not started', custom: 'active', done: 'done', closed: 'closed' };
    const ok = Boolean(space) && space.statuses.length === wanted.statuses.length
      && wanted.statuses.every(w => space.statuses.some(s => same(s.status, w.name) && s.type === w.type));
    jobs.push({ ok, text: `Give the space "${wanted.name}" exactly these statuses: ${wanted.statuses.map(s => `"${s.name}" (${group[s.type]})`).join(', ')}.` });
  }
  for (const wanted of FIELDS) {
    const space = spaces.find(s => same(s.name, wanted.space));
    const fields = space ? await client.spaceFields(space.id) : [];
    jobs.push({ ok: fields.some(f => f.name === wanted.key && f.type === wanted.type), text: `In the space "${wanted.space}", add a custom field for the whole space: "${wanted.key}", type ${wanted.type === 'currency' ? 'Money' : 'Number'}.` });
  }
  return jobs;
}

/**
 * Writes the content. `done` holds what exists already ("task:bb01" -> id), so a stopped run can go on.
 * `remember` is called after each new thing.
 */
export async function writeSample(client, team, { done, remember, now = Date.now(), say = () => {} }) {
  const me = Number(team.members[0].user.id);
  const spaces = await client.spaces(team.id);
  const make = async (key, action) => {
    if (!done[key]) { done[key] = String((await action())?.id ?? 'yes'); remember(done); }
    return done[key];
  };

  for (const space of SPACES) {
    const spaceId = spaces.find(s => same(s.name, space.name)).id;
    const fields = (await client.spaceFields(spaceId));
    const places = [];
    for (const folder of space.folders) {
      const folderId = await make(`folder:${folder.name}`, () => client.createFolder(spaceId, folder.name));
      for (const list of folder.lists) places.push({ list, id: await make(`list:${list.name}`, () => client.createList(folderId, list.name)) });
    }
    for (const list of space.lists) places.push({ list, id: await make(`list:${list.name}`, () => client.createFolderlessList(spaceId, list.name)) });

    const wantedTags = new Set(places.flatMap(p => flatten(p.list.tasks)).flatMap(t => t.tags ?? []));
    const tags = (await client.spaceTags(spaceId)).map(t => t.name);
    for (const tag of wantedTags) if (!tags.includes(tag)) await client.createSpaceTag(spaceId, tag);

    for (const { list, id } of places) {
      for (const t of flatten(list.tasks)) {
        const taskId = await make(`task:${t.ref}`, () => client.createTask(id, {
          name: t.name,
          description: t.text ?? '',
          // A free workspace has one user, so every task with an owner gets that one.
          assignees: t.o ? [me] : [],
          tags: t.tags ?? [],
          status: t.s ?? 'to do',
          priority: t.p ?? null,
          ...(t.d === undefined ? {} : { due_date: dueDate(t.d, now), due_date_time: false }),
          ...(t.parentRef ? { parent: done[`task:${t.parentRef}`] } : {}),
          notify_all: false
        }));
        for (const [name, value] of Object.entries(t.f ?? {})) {
          await make(`field:${t.ref}:${name}`, () => client.setField(taskId, fields.find(f => f.name === name).id, value));
        }
      }
      say(`  ${list.name}: ${flatten(list.tasks).length} tasks`);
    }
  }
}

const MAP = 'seed-map.local.json';

async function main() {
  const stop = text => { console.error(text); process.exit(1); };
  const token = readToken() ?? stop('No token. Set CLICKUP_TOKEN or CLICKUP_TOKEN_FILE.');
  const client = createClient({ token, onWait: ms => console.log(`  waiting ${Math.ceil(ms / 1000)} seconds (100 requests a minute)`) });
  const teams = await client.teams();
  if (teams.length !== 1) stop(`This token sees ${teams.length} workspaces. Use an account with only the new, empty one.`);
  const [team] = teams;
  const done = existsSync(MAP) ? JSON.parse(readFileSync(MAP, 'utf8')) : {};

  const strange = await foreignContent(client, team, done);
  if (strange.length) stop(`Stopped, nothing was written. "${team.name}" is not an empty workspace:\n${strange.slice(0, 20).map(s => `  - ${s}`).join('\n')}${strange.length > 20 ? `\n  and ${strange.length - 20} more` : ''}`);

  const jobs = await jobsByHand(client, team);
  console.log('Do these by hand first, in this order (the ClickUp API cannot do them):');
  jobs.forEach((j, i) => console.log(`${String(i + 1).padStart(3)}. [${j.ok ? 'ok' : '  '}] ${j.text}`));
  if (jobs.some(j => !j.ok)) stop('\nNot everything is there yet, so nothing was written.');

  const uses = SPACES.flatMap(s => [...s.folders.flatMap(f => f.lists), ...s.lists]).flatMap(l => flatten(l.tasks)).reduce((n, t) => n + Object.keys(t.f ?? {}).length, 0);
  console.log(`\nThis fills in ${uses} custom field values. The Free plan has 60 for life.`);
  if (!process.argv.includes('--write')) return console.log('Everything is ready. To write: node sample/seed.mjs --write');
  await writeSample(client, team, { done, remember: d => writeFileSync(MAP, JSON.stringify(d, null, 1)), say: console.log });
  console.log(`Done. ${MAP} says which task got which id.`);
}

if (import.meta.main) main().catch(error => { console.error(error.message); process.exit(1); });
