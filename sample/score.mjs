// Compares the findings with the answer key: what was found, what was missed, which traps raised a false alarm.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { check, allLists } from '../lib/check.mjs';
import { SPACES } from './workspace.mjs';

export function score(snapshot, findings, key, idOf = ref => `task-${ref}`) {
  const listName = Object.fromEntries(allLists(snapshot).map(x => [x.list.id, x.list.name]));
  const refs = Object.fromEntries([...key.planted, ...key.traps].flatMap(x => x.tasks ?? []).map(r => [idOf(r), r]));
  const taskIds = f => f.proof.map(p => p.taskId).filter(Boolean);
  const says = (f, words) => words.every(w => f.title.includes(w));

  const matches = (f, item, kind, isTrap) => {
    if (f.kind !== kind) return false;
    const ids = (item.tasks ?? []).map(idOf);
    if (kind === 'duplicate') return isTrap ? ids.filter(id => taskIds(f).includes(id)).length > 1 : ids.every(id => taskIds(f).includes(id));
    if (kind === 'done-with-open-subtasks') return f.proof[0].taskId === ids[0];
    if (kind === 'status-words' || kind === 'double-fields') return says(f, item.words);
    if (kind === 'tag-words') return f.title.includes(` in ${item.space}`) && says(f, item.words) && (isTrap || (ids.length === taskIds(f).length && ids.every(id => taskIds(f).includes(id))));
    if (kind === 'empty-list') return listName[f.proof[0].listId] === item.list;
    return ids.some(id => taskIds(f).includes(id));
  };

  const missed = key.planted.filter(p => !findings.some(f => matches(f, p, p.kind, false)));
  const falseAlarms = key.traps.filter(t => findings.some(f => matches(f, t, t.looksLike, true)));

  // Anything reported that is not in the key at all.
  const extra = [];
  for (const f of findings) {
    const planted = key.planted.filter(p => p.kind === f.kind);
    if (f.kind === 'duplicate' || f.kind === 'done-with-open-subtasks' || !taskIds(f).length) {
      if (!planted.some(p => matches(f, p, p.kind, false))) extra.push(f.title);
      continue;
    }
    for (const id of taskIds(f)) if (!planted.some(p => (p.tasks ?? []).map(idOf).includes(id))) extra.push(`${f.kind}: ${refs[id] ?? id}`);
  }
  return { planted: key.planted.length, found: key.planted.length - missed.length, missed, traps: key.traps.length, falseAlarms, extra };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
  // --real: score the seeded ClickUp workspace, after "node cli.mjs read" in the same folder.
  const real = process.argv.includes('--real');
  const snapshot = real ? JSON.parse(readFileSync('workspace.local.json', 'utf8')) : read('./snapshot.json');
  const map = real ? JSON.parse(readFileSync('seed-map.local.json', 'utf8')) : null;
  if (real) snapshot.spaces = snapshot.spaces.filter(s => SPACES.some(x => x.name === s.name));
  const r = score(snapshot, check(snapshot, read('../rules.json')), read('./key.json'), real ? ref => map[`task:${ref}`] : undefined);
  console.log(`Planted problems found: ${r.found} of ${r.planted}`);
  for (const m of r.missed) console.log(`  missed ${m.id} ${m.kind}: ${(m.tasks ?? m.words ?? [m.list]).join(', ')}. ${m.note ?? ''}`);
  console.log(`Traps that raised a false alarm: ${r.falseAlarms.length} of ${r.traps}`);
  for (const t of r.falseAlarms) console.log(`  ${t.id} ${t.looksLike}: ${t.tasks?.join(', ') ?? t.words ?? t.list}. ${t.why}`);
  console.log(`Reported, but not in the key: ${r.extra.length}`);
  for (const e of r.extra) console.log(`  ${e}`);
}
