// Writes the page: runs the check and the plan on the sample workspace and puts the result into public/index.html,
// so the page says everything before any script runs. Also copies the code and the data the browser needs.
// Run it again after a change in lib/, sample/ or rules.json: node scripts/page.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { check, missingInfo } from '../lib/check.mjs';
import { commentText } from '../lib/guard.mjs';
import { makePlan } from '../lib/plan.mjs';
import * as view from '../public/view.js';

const root = new URL('../', import.meta.url), at = (p) => new URL(p, root), read = (p) => readFileSync(at(p), 'utf8');
const snapshot = JSON.parse(read('sample/snapshot.json')), rules = JSON.parse(read('rules.json')), key = JSON.parse(read('sample/key.json'));

const findings = check(snapshot, rules, snapshot.takenAt), steps = makePlan(snapshot, findings, rules), items = view.problems(findings);
const ready = steps.filter((s) => s.needs === 'approval'), { asks, hand } = view.questionsHtml(steps, findings, snapshot);
const lists = view.listsOf(snapshot), tasks = lists.flatMap((l) => l.tasks);

// Three of the traps in the answer key. Stops if one of them was reported after all.
const quietOnes = [['T01', '"Write alt text for product photos" is there twice, but for two different clients.'], ['T22', '"Buy two yoga mats for the break room" has nothing to do with the yoga client.'], ['T17', '"Test booking emails" is due today. That is not late.']];
const traps = quietOnes.map(([id, text]) => {
  const trap = key.traps.find((t) => t.id === id), ids = trap.tasks.map((ref) => tasks.find((t) => t.id === `task-${ref}`));
  if (!ids.every((t) => t && text.includes(`"${t.name}"`))) throw new Error(`The text for ${id} does not fit the sample any more`);
  if (findings.some((f) => f.kind === trap.looksLike && f.proof.some((p) => ids.some((t) => t.id === p.taskId)))) throw new Error(`${id} was reported as a problem`);
  return `<li>${view.esc(text)}</li>`;
}).join('');

// Real pictures of the workspace in ClickUp. The part stays away until both files are in public/.
const pictures = ['before.png', 'after.png'].map((f) => (existsSync(at(`public/${f}`)) ? { f, size: readFileSync(at(`public/${f}`)) } : null));
const figure = ({ f, size }, alt, text) => `<figure><a href="${f}"><img class="shot" src="${f}" width="${size.readUInt32BE(16)}" height="${size.readUInt32BE(20)}" loading="lazy" alt="${alt}" /></a><figcaption>${text}</figcaption></figure>`;
const shots = pictures.every(Boolean) ? `<section class="panel"><h2>The Inbox in ClickUp, before and after</h2><div class="cols">${figure(pictures[0], 'The Inbox in ClickUp before the cleanup, 8 tasks', 'Before: 8 tasks, most of them for a client')}${figure(pictures[1], 'The Inbox in ClickUp after the cleanup, 2 tasks', 'After: only the 2 that belong to no single client')}</div></section>` : '';

const needs = missingInfo(view.EXAMPLE, rules);
const fill = {
  intro: `${view.esc(snapshot.workspace.name)} is an example web design studio with six clients and ${tasks.length} tasks in ClickUp. This project read all of it and found ${items.length} problems. For ${ready.length} changes it only needs your OK. The rest are questions for a person.`,
  numbers: view.numbersHtml(items), tree: view.treeHtml(snapshot, items), findings: view.findingsHtml(items, snapshot), traps,
  steps: view.stepsHtml(ready, snapshot), asks, hand, card: view.cardHtml(view.EXAMPLE, { missing: needs, comment: commentText(needs, rules.guardTag), tag: rules.guardTag, list: lists[0].name, label: 'For example' }), shots,
  foot: `${view.esc(snapshot.workspace.name)}, its clients and its people are examples. On this page the same code runs in your browser on a copy of the sample workspace, so nothing you do here is sent anywhere. ClickUp is a trademark of its owner, and this project is not made by ClickUp.`,
};

// Browser copies of the shared code.
rmSync(at('public/lib'), { recursive: true, force: true }); mkdirSync(at('public/lib'), { recursive: true });
for (const f of ['check', 'plan', 'simulate', 'guard', 'read']) writeFileSync(at(`public/lib/${f}.js`), read(`lib/${f}.mjs`).replace(/(from '\.\/[\w-]+)\.mjs'/g, `$1.js'`));
writeFileSync(at('public/snapshot.json'), JSON.stringify(snapshot)); writeFileSync(at('public/rules.json'), JSON.stringify(rules));

let html = read('public/index.html');
for (const [name, value] of Object.entries(fill)) {
  const [open, close] = [`<!--${name}-->`, `<!--/${name}-->`], [i, j] = [html.indexOf(open), html.indexOf(close)];
  if (i < 0 || j < i) throw new Error(`No place for ${name} in index.html`);
  html = html.slice(0, i + open.length) + value + html.slice(j);
}
// New version numbers when something changed, so nobody gets an old file with a new one.
const strip = (t) => t.replace(/\?v=\w+/g, ''), hash = createHash('sha256');
const texts = ['page.js', 'view.js', ...readdirSync(at('public/lib')).sort().map((f) => `lib/${f}`)];
for (const f of [...texts, 'page.css', 'demo.css', 'snapshot.json', 'rules.json']) hash.update(strip(read(`public/${f}`)));
const v = `?v=${hash.digest('hex').slice(0, 8)}`;
for (const f of texts) writeFileSync(at(`public/${f}`), strip(read(`public/${f}`)).replace(/(\.\/[\w/-]+\.js|snapshot\.json|rules\.json)'/g, `$1${v}'`));
writeFileSync(at('public/index.html'), html.replace(/((?:demo|page)\.(?:css|js))\?v=\w+/g, `$1${v}`));

console.log(`${tasks.length} tasks in ${lists.length} lists, ${items.length} problems, ${ready.length} changes to tick, ${steps.length - ready.length} questions and manual jobs`);
