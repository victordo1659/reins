# W44 T3 report

`GET /api/running` and `GET /api/background/:id/log` are in. Both new tests pass, the old routes' tests are unchanged and pass, and the guards pass.

## Files changed

- `packages/server/src/running.ts` (new): `chatRow(chat, rows)` and `rollUp(input, now)`. It is pure and copies only the fields the page needs.
  - `since` is the newest open `run_started`, else the newest user message. The cost is `spentOf(rows)`. `playbook` is true when a run is open.
  - A chat gets `task {run, name}` when it is a task of a run, and `job {id, name}` when a scheduled run of that job is `running` in it.
  - Parallel runs are copied as `{id, title, phase, tasks[{name, sessionId}]}`, with no job and no prompts. Scheduled runs are copied as `{id, name, sessionId, at}`, with no prompt.
  - Hold rows carry the hold's own `words`, never a mod name, and no `stop`.
  - Background rows carry `cost` and `unknown`. The log path is not sent.
- `packages/server/src/server.ts`:
  - `GET /api/running` sits behind the usual token checks and its body goes through `hide()`.
    - It reads a log only for chats whose status is `running` or `waiting`.
    - Background is the live running items, plus the newest 50 ended ones (live ended items and the restored `past`).
    - The queue, holds, unended parallel runs and the scheduler's `GET` are passed in.
  - `GET /api/background/:id/log` takes the log path from the item (live first, else the newest `past` item with that id). It returns the last 64 KB as `{ text, cut? }` through `hide()`. An unknown id is a 404, and a missing file is a 404 with "The log is gone."
  - At boot: `const past = []; background.seed(recover(o.store, past)); background.restore(past);`.
- `packages/server/test/running.test.ts` (new, pure) and `packages/server/test/running-route.test.ts` (new, `bootLoop`).
- `packages/core/test/no-kind-branch.allow.json`: new entries for `running.ts`, so the guard passes. The lead takes either side on merge and re-runs the sync (lead fix 3).
  - The helper added the `rollUp` line. It missed three lines that include `...` spreads, so I added those by hand: one under `phase`, one under `playbook` and one under `run`, with the CRLF endings kept.
  - They are the plan's own field names (`phase`, `playbook`, `run`) in real code.

## Tests run

| Test | Result |
|---|---|
| `running.test.ts` | 3 passed. It failed before the code existed (the file was missing). |
| `running-route.test.ts` | 1 passed (it covers every point in the plan). It failed before the route (`chats` undefined). |
| `background-routes.test.ts` | 4 passed |
| `cron-server.test.ts` | 31 passed |
| `packages/core/test/no-*.test.ts` | pass. `no-kind-branch` failed after my change until the allow list was updated, then 30 passed (15 tests in each of 2 projects). |
| `packages/server/test/no-*.test.ts` (style-literal, cli, emdash, login, memory-name, provider-name) | all pass: 10, 3, 1, 13, 4, 3 |

- The route test checks:
  - one running chat shows, and the idle chats do not;
  - a counting `readLog` spy sees only the running chat's id;
  - one live job and one ended job show, and the hold shows with its own words;
  - the route answers 401 without the token;
  - the log route gives the tail, with a 404 for `b999` and "The log is gone." for a deleted file;
  - after a rebuild on the same file store, both ended jobs are in `background`.
- `tsc --noEmit -p .` and eslint on the changed files are clean.
- I did not run the app tests, `tokens.test.ts` or `tsc -p packages/app`, because I changed no app code.
- The plan said to test that a scheduled chat carries its job name. I did that in the pure test only. The route test has no scheduler job.

## Done differently

- The log route reads `background.list()` first and `background.past()` second. An id reused across old restarts shows the newest one's log (marked `ponytail:` in the code).
- "Unended parallel runs" is taken as a phase of none, `setup`, `running`, `merging` or `gating`. This is a simple filter, not the `ended` flag of `/api/parallel`.
