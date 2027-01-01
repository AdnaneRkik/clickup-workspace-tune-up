import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOnly } from '../cli.mjs';
import { buildSnapshot, TAKEN_AT } from '../sample/build.mjs';
import { createFake, TOKEN } from './fake-clickup.mjs';
import { visible, id } from './helpers.mjs';

// The sample has fixed dates, so the program under test starts on the day of the sample. Otherwise more tasks are late every day.
const CLOCK = `data:text/javascript,const real=Date.now,back=${Date.now() - TAKEN_AT};Date.now=()=>real()-back`;
const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));

test('--only understands numbers and ranges, and nothing else', () => {
  assert.deepEqual([...parseOnly('1, 4,7-9')], ['1', '4', '7', '8', '9']);
  assert.throws(() => parseOnly('all'));
});

test('the command line from read to undo, against a local server', async () => {
  const fake = createFake(buildSnapshot());
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const r = await fake.fetch(`http://localhost${req.url}`, { method: req.method, headers: { Authorization: req.headers.authorization }, body: body || undefined });
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(await r.text());
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const cwd = mkdtempSync(join(tmpdir(), 'tune-up-'));
  const run = (...args) => new Promise(done => {
    const p = spawn(process.execPath, ['--import', CLOCK, CLI, ...args], { cwd, env: { PATH: process.env.PATH, CLICKUP_TOKEN: TOKEN, CLICKUP_BASE: `http://127.0.0.1:${server.address().port}/api` } });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', code => done({ code, out }));
  });
  try {
    const before = visible(fake);
    assert.equal((await run('apply', '--only', '1')).code, 1, 'nothing read yet');
    assert.match((await run('read')).out, /Nothing was changed/);
    assert.match((await run('check')).out, /38 findings/);
    assert.match((await run('plan')).out, /Saved in plan.local.json/);
    assert.equal((await run('apply')).code, 1, 'without --only nothing happens');
    assert.match((await run('apply', '--only', '5,999')).out, /no step 999/);
    assert.deepEqual(fake.writes(), []);

    const applied = await run('apply', '--only', '5,16,19');
    assert.match(applied.out, /3 of 3 done/);
    assert.equal(fake.tasks.get(id('in01')).status.name, 'complete');
    assert.ok(!applied.out.includes(TOKEN));

    const file = readdirSync(cwd).find(f => f.startsWith('undo-'));
    const text = readFileSync(join(cwd, file), 'utf8');
    writeFileSync(join(cwd, file), text + '{"n":99,"sta');
    const which = await run('undo');
    assert.equal(which.code, 1, 'without --file nothing is undone');
    assert.ok(which.out.includes(file));
    assert.equal((await run('undo', '--file', file)).code, 0, 'half a last line is no problem');
    assert.deepEqual(visible(fake), before);

    await run('read');
    fake.calls.length = 0;
    assert.match((await run('apply', '--only', '5')).out, /read again after this plan/);
    assert.deepEqual(fake.writes(), []);
  } finally {
    server.close();
    rmSync(cwd, { recursive: true });
  }
});
