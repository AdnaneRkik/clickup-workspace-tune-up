// Builds one mistake at a time into a copy of the code, and checks that the tests notice it.
// Run: npm run faults (about a minute)
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// [what is broken, file, right code, wrong code]
const FAULTS = [
  ["approval check removed", "lib/apply.mjs", "if (!approved.has(step.id)) continue;", ""],
  ["changed-since check removed", "lib/apply.mjs", "if (diff.length) return", "if (false) return"],
  ["kept task may be finished", "lib/apply.mjs", "if (isFinished(keep.live))", "if (false)"],
  ["unsure write is sent again", "lib/apply.mjs", "if (!error.unsure) throw error;", "if (error.unsure) { await action(); }"],
  ["no read back", "lib/apply.mjs", "if (after && await isRight(after))", "if (true)"],
  ["undo overwrites a person's owner", "lib/undo.mjs", "else if (!sameSet(live.ownerIds, e.after)) personChanged('owner');", ""],
  ["undo oldest first", "lib/undo.mjs", "b.n - a.n", "a.n - b.n"],
  ["undo deletes a comment with a reply", "lib/undo.mjs", "|| Number(comment.reply_count ?? 0) > 0", ""],
  ["no waiting on 429", "lib/client.mjs", "if (response.status === 429) {", "if (false) {"],
  ["writes are retried", "lib/client.mjs", "if (isRead && retries < 3) { await sleep(1000 * 2 ** retries++); continue; }\n        throw new ClickUpError(`${method} ${path}: no", "if (retries < 3) { await sleep(1000 * 2 ** retries++); continue; }\n        throw new ClickUpError(`${method} ${path}: no"],
  ["only the first page", "lib/client.mjs", "tasks.length === 0 || last_page === true", "true"],
  ["signature not checked", "lib/guard.mjs", "if (!(await isSigned(body, request.headers.get('X-Signature'), secret)))", "if (false)"],
  ["repeats not ignored", "lib/guard.mjs", "if (keys.length && !claimed.length)", "if (false)"],
  ["guard answers its own change", "lib/guard.mjs", "if (tagged) return 'already marked';", ""],
  ["comment not claimed", "lib/guard.mjs", "if (await store.claim(key)) {", "if (true) {"],
  ["failed event not given back", "lib/guard.mjs", "for (const key of claimed) await store.release(key);", ""],
  ["subtasks count as without owner", "lib/check.mjs", "if (task.parent || !isActive(task)) return [];", "if (!isActive(task)) return [];"],
  ["two clients in one task", "lib/check.mjs", "x.clients.length === 1 && lists", "x.clients.length >= 1 && lists"],
  ["due today is late", "lib/check.mjs", "dayNumber(x.task.due, rules.timeZone) < today", "x.task.due < now"],
  ["copy is closed and moved", "lib/plan.mjs", "!closing.has(p.taskId)", "true"],
  ["unequal copies are closed", "lib/plan.mjs", "if (extra.length || hasSubtasks || !closed)", "if (!closed)"],
  ["checklists are not seen", "lib/check.mjs", "extra.push(...(copy.attached ?? []));", ""],
  ["order of the words is not seen", "lib/check.mjs", "if (otherWay(keep.name, copy.name))", "if (false)"],
  ["files and comments are not seen", "lib/apply.mjs", "if (attached.length) {", "if (false) {"],
  ["first of two lists is taken", "lib/plan.mjs", "if (twins.length) {", "if (false) {"],
  ["seed accepts foreign tasks", "sample/seed.mjs", "if (!madeByUs.has(String(task.id)) &&", "if (false &&"]
];

const root = fileURLToPath(new URL('..', import.meta.url));
const copy = mkdtempSync(join(tmpdir(), 'tune-up-faults-'));
for (const part of ['lib', 'sample', 'test', 'cli.mjs', 'rules.json', 'package.json']) cpSync(join(root, part), join(copy, part), { recursive: true });
const testsPass = () => spawnSync(process.execPath, ['--test', 'test/*.test.mjs'], { cwd: copy, timeout: 120000 }).status === 0;

if (!testsPass()) throw new Error('The tests fail before anything is broken.');
let missed = 0;
for (const [what, file, right, wrong] of FAULTS) {
  const path = join(copy, file);
  const code = readFileSync(path, 'utf8');
  if (!code.includes(right)) throw new Error(`Not in ${file} any more: ${what}`);
  writeFileSync(path, code.replace(right, () => wrong));
  const found = !testsPass();
  writeFileSync(path, code);
  if (!found) missed++;
  console.log(`${found ? 'found ' : 'MISSED'}  ${what}`);
}
rmSync(copy, { recursive: true });
console.log(`${FAULTS.length - missed} of ${FAULTS.length} mistakes found by the tests`);
process.exitCode = missed ? 1 : 0;
