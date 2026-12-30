// Writes sample/snapshot.json. Run it again after a change in sample/workspace.mjs.
import { writeFileSync } from 'node:fs';
import { buildSnapshot } from './build.mjs';

const snapshot = buildSnapshot();
writeFileSync(new URL('./snapshot.json', import.meta.url), JSON.stringify(snapshot, null, 1) + '\n');
const lists = snapshot.spaces.flatMap(s => [...s.folders.flatMap(f => f.lists), ...s.lists]);
console.log(`sample/snapshot.json: ${snapshot.spaces.length} spaces, ${lists.length} lists, ${lists.reduce((n, l) => n + l.tasks.length, 0)} tasks`);
