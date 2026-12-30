import { check, missingInfo, isPaused } from './lib/check.js?v=5bd2fa85';
import { makePlan } from './lib/plan.js?v=5bd2fa85';
import { applyToSnapshot } from './lib/simulate.js?v=5bd2fa85';
import { commentText } from './lib/guard.js?v=5bd2fa85';
import * as view from './view.js?v=5bd2fa85';

const $ = (id) => document.getElementById(id);
const get = async (file) => { const r = await fetch(file); if (!r.ok) throw new Error(file); return r.json(); };

function plan(snapshot, rules) {
  const findings = check(snapshot, rules, snapshot.takenAt), steps = makePlan(snapshot, findings, rules).filter((s) => s.needs === 'approval');
  const before = { snapshot, problems: view.problems(findings) }, ticked = new Set(steps.map((s) => s.id)), box = $('steps');

  const showTicks = () => {
    for (const all of box.querySelectorAll('[data-all]')) {
      const list = steps.filter((s) => s.kind === all.dataset.all), on = list.filter((s) => ticked.has(s.id)).length;
      all.checked = on === list.length; all.indeterminate = on > 0 && on < list.length;
    }
    $('ticked').textContent = `${ticked.size} of ${view.many(steps.length, 'change')} ticked`; $('apply').disabled = !ticked.size;
  };
  const draw = (done) => { // the open parts stay open
    const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.closest('[data-group]').dataset.group));
    box.innerHTML = view.stepsHtml(steps, snapshot, { ticked, done, open }); showTicks();
  };
  box.addEventListener('change', ({ target }) => {
    const { all, step } = target.dataset, list = all ? steps.filter((s) => s.kind === all) : steps.filter((s) => s.id === step);
    for (const s of list) { ticked[target.checked ? 'add' : 'delete'](s.id); box.querySelector(`[data-step="${s.id}"]`).checked = target.checked; }
    showTicks();
  });
  $('apply').onclick = () => {
    const next = applyToSnapshot(snapshot, steps.filter((s) => ticked.has(s.id))), after = { snapshot: next, problems: view.problems(check(next, rules, snapshot.takenAt)) };
    draw(ticked); $('ticked').textContent = '';
    $('numbers').innerHTML = view.numbersHtml(before.problems, after.problems); $('tree').innerHTML = view.treeHtml(snapshot, before.problems, after); $('when').textContent = 'before and after the cleanup';
    $('result').innerHTML = view.resultHtml(before, after, ticked.size, steps.length - ticked.size); $('result').hidden = false; $('result').scrollIntoView({ block: 'nearest' });
    $('undo').disabled = false; $('undo').focus({ preventScroll: true }); $('apply').disabled = true;
  };
  $('undo').onclick = () => {
    draw(); $('numbers').innerHTML = view.numbersHtml(before.problems); $('tree').innerHTML = view.treeHtml(snapshot, before.problems); $('when').textContent = 'before the cleanup';
    $('result').innerHTML = '<p>Everything is as it was before.</p>'; $('apply').focus({ preventScroll: true }); $('undo').disabled = true;
  };
  $('buttons').hidden = false; draw();
}

function guard(snapshot, rules) {
  const list = view.listsOf(snapshot)[0]; let first = null; // the comment the task already has
  const option = (value, text) => new Option(text, value);
  $('status').append(...list.statuses.filter((s) => s.type === 'open' || s.type === 'custom').map((s) => option(s.name, s.name))); $('status').value = view.EXAMPLE.status.name;
  $('owner').append(...snapshot.people.map((p) => option(p.id, p.name)));
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const show = () => {
    const due = $('due').value ? Date.parse(`${$('due').value}T12:00:00Z`) : null, owner = $('owner').value;
    const task = { ...view.EXAMPLE, name: $('name').value.trim(), status: list.statuses.find((s) => s.name === $('status').value), ownerIds: owner ? [owner] : [], due, owner: owner && $('owner').selectedOptions[0].text, dueText: due && day.format(due) };
    const missing = missingInfo(task, rules), old = Boolean(first);
    if (missing.length && !first) first = commentText(missing, rules.guardTag);
    $('card').innerHTML = view.cardHtml(task, { missing, paused: isPaused(task, rules), comment: first, old, tag: rules.guardTag, list: list.name, label: 'Your task' });
  };
  $('new').onsubmit = (e) => { e.preventDefault(); show(); $('save').textContent = 'Save the task'; $('again').hidden = false; };
  $('again').onclick = () => { first = null; $('new').reset(); $('status').value = view.EXAMPLE.status.name; $('save').textContent = 'Create the task'; $('again').hidden = true; $('card').innerHTML = '<div class="card"><p class="muted">Create a task to see what happens.</p></div>'; $('name').focus(); };
  $('new').hidden = false;
}

try {
  const [snapshot, rules] = await Promise.all([get('snapshot.json?v=5bd2fa85'), get('rules.json?v=5bd2fa85')]);
  plan(snapshot, rules); guard(snapshot, rules);
} catch (e) { console.error(e); $('ticked').textContent = 'The buttons did not load. Please reload the page.'; $('buttons').hidden = false; $('apply').disabled = true; }
