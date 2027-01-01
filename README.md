# ClickUp Workspace Tune-Up

[![Tests](https://github.com/AdnaneRkik/clickup-workspace-tune-up/actions/workflows/tests.yml/badge.svg)](https://github.com/AdnaneRkik/clickup-workspace-tune-up/actions/workflows/tests.yml)

Finds what is wrong in a ClickUp workspace, shows the proof, and proposes a cleanup. A person ticks what may change. Every change is read back and can be undone. After that, a small guard keeps the workspace clean.

**Try it:** https://adnaneautomations.com/demos/clickup-workspace-tune-up/

Marrowby Studio, a web design studio with six clients, is an example company with sample data: 3 spaces, 15 lists, 108 tasks in a real ClickUp workspace.

| Before | After |
|---|---|
| ![Inbox in ClickUp before the cleanup, 8 tasks](public/before.png) | ![Inbox in ClickUp after the cleanup, 2 tasks](public/after.png) |

## What it finds

| Problem | What happens then |
|---|---|
| The same task twice | The newer one is linked, gets a comment and is closed. If they are not equal, a person decides |
| A client's task in Inbox or Misc | Moved to the list of the client |
| Started work without an owner | The lead from `rules.json` is proposed. No lead, no name |
| Different tags for the same thing (urgent, asap, rush) | One tag |
| Started work without a date, late work, forgotten work | A question for a person. The program never fills in a date |
| Finished task with open subtasks | A question for a person |
| Different words for the same status, double custom fields, empty lists | A short manual job. The ClickUp API cannot rename a status |

All rules are in [rules.json](rules.json).

## Run it

Needs Node 24.2 or newer, nothing to install.

```
npm run plan                         look at the sample company, no account needed

export CLICKUP_TOKEN=...
node cli.mjs read                    read the workspace, changes nothing
node cli.mjs check                   what is wrong, with proof
node cli.mjs plan                    the numbered steps
node cli.mjs apply --only 1,4,7      only these steps
node cli.mjs undo --file NAME        put that run back
```

To connect the guard, on a free Cloudflare account:

```
npx wrangler d1 create clickup-guard          put the id into wrangler.jsonc
npx wrangler d1 execute clickup-guard --remote --command "CREATE TABLE seen (key TEXT PRIMARY KEY, at INTEGER NOT NULL)"
npx wrangler deploy
npx wrangler secret put CLICKUP_TOKEN
node cli.mjs webhook --url https://YOUR-WORKER-ADDRESS     prints the webhook secret once
npx wrangler secret put WEBHOOK_SECRET
```

## How it stays safe

- Before each step it reads the task again. If somebody changed it since the snapshot, it is skipped.
- A copy with its own checklist, dependency, tracked time, file or comment is never closed. A person looks first.
- The old value is saved before each write, so undo also works after a crash. Undo leaves alone what a person changed in the meantime.
- Nothing is deleted or merged, because ClickUp cannot undo a merge.
- "Too many requests" means waiting. A write without a clear answer is never sent twice.
- [The guard](lib/guard.mjs) is a Cloudflare Worker behind a ClickUp webhook. It checks the signature, ignores repeats and writes one comment for each task, not one for each change.

## In a real ClickUp workspace

Run on December 31, 2026, in a free ClickUp workspace with the 108 sample tasks:

- The check found 49 of 50 planted problems and raised no false alarm on 31 traps, the same as in the tests. The workspace was filled with the same sample, so this proves the connection, the changes and the undo, not how it does in a workspace it has never seen.
- One change of each kind was made and undone. After the undo, a comparison of all 108 tasks with the start showed no difference.
- Then all 21 proposed changes were made and read back. A comparison of the task data showed these changes and nothing else.
- When ClickUp said "too many requests", the program waited and went on.
- The guard runs on Cloudflare, connected to this workspace with a ClickUp webhook. A new task without owner and date had one comment and the tag after about 2 seconds. ClickUp sent 9 events for that task, and it stayed at one comment. The tag went away when owner and date were filled in.

![The comment and the tag of the guard in ClickUp](public/guard.png)

## Tests

The answer key ([sample/key.json](sample/key.json)) was written before the checks: 50 planted problems and 31 traps, things that look wrong but are not.

| | Planted problems found | Traps with a false alarm |
|---|---|---|
| First run | 48 of 50 | 1 of 31 |
| Now | 49 of 50 | 0 of 31 |

After the first run the rules learned that "the bakery" is a client, and that a case study is the studio's own work. The one it still misses is the same job in completely different words. The key and the rules are from the same author, so expect more misses in a real workspace.

- `npm test`: 74 tests against a copy of the ClickUp API in memory, built from the official documentation. One of them stops the program at every single write, before and after, and then undoes it.
- `npm run faults`: 26 mistakes built in on purpose, all found. The first time three were not, so four tests were added or made stricter.

## What it does not do

- The workspace had one member, so giving tasks to different people is only tested against the copy.
- A change can start your own ClickUp automations and notifications, and undo does not take those back. Look at them first and pause what is in the way.
- It does not see archived lists and archived tasks, private items the token has no access to, docs, or automations.
- It does not move tasks with subtasks. That stays a manual job.
- "Not touched for 30 days" is only tested with small examples. The sample company has no such task.
