#!/usr/bin/env node
// read -> check -> plan -> apply -> undo. Only apply, undo and webhook change something in ClickUp.
import { readFileSync, writeFileSync, existsSync, openSync, writeSync, fsyncSync, closeSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { createClient } from './lib/client.mjs';
import { readWorkspace } from './lib/read.mjs';
import { check } from './lib/check.mjs';
import { makePlan } from './lib/plan.mjs';
import { applyPlan } from './lib/apply.mjs';
import { undo } from './lib/undo.mjs';
import { EVENTS } from './lib/guard.mjs';

const HELP = `Use: node cli.mjs <command>

  read [--team ID]        read the whole workspace into workspace.local.json
  check [--sample]        show what is wrong
  plan [--sample]         show the numbered steps and write plan.local.json
  apply --only 1,4,7-9    carry out only these steps, and keep an undo file
  undo --file NAME        put back the run of this undo file
  webhook --url https://  connect the guard (prints the secret once)

The token comes from CLICKUP_TOKEN, or from the file named in CLICKUP_TOKEN_FILE.
--sample uses the sample company and needs no token.`;

const SNAPSHOT = 'workspace.local.json';
const PLAN = 'plan.local.json';
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 1) + '\n', { mode: 0o600 });
const stop = text => { console.error(text); process.exit(1); };

export function readToken(env = process.env) {
  if (env.CLICKUP_TOKEN) return env.CLICKUP_TOKEN.trim();
  if (env.CLICKUP_TOKEN_FILE) return readFileSync(env.CLICKUP_TOKEN_FILE.replace(/^~(?=\/)/, homedir()), 'utf8').trim();
  return null;
}

/** "1,4,7-9" -> Set of step ids */
export function parseOnly(text) {
  const ids = new Set();
  for (const part of text.split(',').map(p => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`I do not understand "${part}". Use numbers, for example 1,4,7-9.`);
    for (let i = Number(m[1]); i <= Number(m[2] ?? m[1]); i++) ids.add(String(i));
  }
  return ids;
}

function appendTo(file) {
  return async entry => {
    const fd = openSync(file, 'a', 0o600);
    try { writeSync(fd, JSON.stringify(entry) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  };
}

function connect() {
  const token = readToken() ?? stop('No token. Set CLICKUP_TOKEN or CLICKUP_TOKEN_FILE.');
  return createClient({
    token, base: process.env.CLICKUP_BASE,
    onWait: ms => console.log(`ClickUp says: too many requests. Waiting ${Math.ceil(ms / 1000)} seconds.`)
  });
}

async function teamId(client, wanted) {
  if (wanted) return wanted;
  const teams = await client.teams();
  if (teams.length !== 1) stop(`This token sees ${teams.length} workspaces. Choose one with --team:\n${teams.map(t => `  ${t.id}  ${t.name}`).join('\n')}`);
  return teams[0].id;
}

const loadSnapshot = sample => sample
  ? readJson(new URL('./sample/snapshot.json', import.meta.url))
  : existsSync(SNAPSHOT) ? readJson(SNAPSHOT) : stop('Nothing read yet. Run: node cli.mjs read');

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { team: { type: 'string' }, only: { type: 'string' }, file: { type: 'string' }, url: { type: 'string' }, sample: { type: 'boolean' }, help: { type: 'boolean' } }
  });
  const command = positionals[0];
  if (values.help || !command) return console.log(HELP);
  const rules = readJson(new URL('./rules.json', import.meta.url));

  if (command === 'read') {
    const client = connect();
    const snapshot = await readWorkspace(client, await teamId(client, values.team), { onList: (name, n) => console.log(`  ${name}: ${n} tasks`) });
    writeJson(SNAPSHOT, snapshot);
    return console.log(`Read "${snapshot.workspace.name}". Saved in ${SNAPSHOT}. Nothing was changed.`);
  }

  if (command === 'check') {
    const findings = check(loadSnapshot(values.sample), rules);
    for (const f of findings) {
      console.log(`\n${f.level.toUpperCase()}  ${f.title}\n  ${f.why}`);
      for (const p of f.proof) console.log(`  - ${p.text}`);
    }
    return console.log(`\n${findings.length} findings.`);
  }

  if (command === 'plan') {
    const snapshot = loadSnapshot(values.sample);
    const steps = makePlan(snapshot, check(snapshot, rules), rules);
    for (const [needs, title] of [['approval', 'Changes that wait for your yes'], ['person', 'Only a person can do or answer these']]) {
      console.log(`\n${title}`);
      for (const s of steps.filter(s => s.needs === needs)) {
        console.log(`${s.id.padStart(4)}. ${s.title}\n      before: ${s.before}\n      after:  ${s.after}`);
        if (s.change.question) console.log(`      ${s.change.question}`);
        for (const [i, m] of (s.change.manual ?? []).entries()) console.log(`      ${i + 1}) ${m}`);
      }
    }
    if (values.sample) return console.log('\nSample data: this plan is only to look at.');
    writeJson(PLAN, { takenAt: snapshot.takenAt, workspaceId: snapshot.workspace.id, steps });
    return console.log(`\nSaved in ${PLAN}. Nothing was changed. Next: node cli.mjs apply --only 1,2,3`);
  }

  if (command === 'apply') {
    if (values.sample) stop('The sample is only to look at.');
    if (!values.only) stop('Say which steps you want: node cli.mjs apply --only 1,4,7');
    const approved = parseOnly(values.only);
    const snapshot = loadSnapshot(false);
    const plan = existsSync(PLAN) ? readJson(PLAN) : stop('No plan yet. Run: node cli.mjs plan');
    // The numbers belong to one plan. Without this check, 4 could mean another step than the one you read.
    if (plan.takenAt !== snapshot.takenAt || plan.workspaceId !== snapshot.workspace.id) stop('The workspace was read again after this plan. Run: node cli.mjs plan');
    const unknown = [...approved].filter(id => !plan.steps.some(s => s.id === id));
    if (unknown.length) stop(`There is no step ${unknown.join(', ')} in the plan. Nothing was changed.`);
    const file = `undo-${new Date().toISOString().replace(/[:.]/g, '-')}.local.jsonl`;
    const results = await applyPlan(connect(), snapshot, plan.steps, { approved, save: appendTo(file) });
    for (const r of results) console.log(`${r.stepId.padStart(4)}. ${r.status}: ${plan.steps.find(s => s.id === r.stepId).title}. ${r.text}`);
    console.log(`\n${results.filter(r => r.status === 'done').length} of ${results.length} done.${existsSync(file) ? ` Undo with: node cli.mjs undo --file ${file}` : ''}`);
    if (results.some(r => r.status === 'failed')) process.exitCode = 1;
    return;
  }

  if (command === 'undo') {
    const newest = readdirSync('.').filter(f => /^undo-.*\.local\.jsonl$/.test(f)).sort().at(-1);
    const file = values.file ?? stop(newest ? `Say which run. The last one is: node cli.mjs undo --file ${newest}` : 'There is no undo file here.');
    // A crash while writing can leave half a last line. That write was never sent.
    const log = readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line, i, all) => {
      try { return [JSON.parse(line)]; } catch { return i === all.length - 1 ? [] : stop(`${file} is damaged on line ${i + 1}.`); }
    });
    const results = await undo(connect(), log);
    for (const r of results) console.log(`  step ${r.stepId}, ${r.op}: ${r.status}. ${r.text}`);
    if (results.some(r => r.status === 'failed')) process.exitCode = 1;
    return;
  }

  if (command === 'webhook') {
    if (!/^https:\/\//.test(values.url ?? '')) stop('Give the address of the guard: --url https://...');
    const client = connect();
    const { webhook } = await client.createWebhook(await teamId(client, values.team), values.url, EVENTS);
    return console.log(`Connected. Store this secret in the guard as WEBHOOK_SECRET, it is not shown again:\n${webhook.secret}`);
  }

  stop(HELP);
}

if (import.meta.main) main().catch(error => stop(error.message));
