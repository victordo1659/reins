# W44 "Run center and Schedule": build plan

Base: `feat/w43-kinds` (main 28861a0 plus W43). Scope: w42-roadmap.md "W44", plus audit items A8, A9, A11, A12 and A14. Six tasks in three waves.

## 1. What the user sees

**Running** (a new rail item under Schedule, label "Running"). There is one list, polled every 2 s, and only while the page is showing and the window is visible.

- **Now** section, one row each, newest first. Each row shows the elapsed time from `since` and the cost:
  - chat turn: `<chat title>` · `working 2m 10s` · `$0.04`. While a question is open: `needs you: <first line of the question>`.
  - playbook run: `<chat title>` · `playbook <name>` · elapsed · cost.
  - scheduled run: `Scheduled: <job name>` · `running 4m` or `needs you` · cost.
  - parallel run: `<run title>` · `3 of 5 tasks running` · elapsed · cost. Its task chats are listed under it, not as separate top-level rows.
  - queued job (A8): `<name>` · `waits: <why>`. The why is one of:
    - `for a free slot (2 of 2 in use)`
    - `for <other> (same files)`
    - `<group> runs 1 at a time`
    - `for the tasks it needs`
    - `machine busy (CPU 92 %, 1.2 GB free)`
    
    When the queue asks, the row shows the ask words with **Start now** and **Wait**.
  - background job: `<name>` · `running 12m` · `<last line>`.
  - hold (A9): `Using the computer` · `<chat title>` · `5m`.
- **Finished** section (A14): the background jobs that have ended, newest first, at most 50, kept across a restart. A row reads `<name>` · `ended, exit 0` (or the why) · duration · start time.
- When nothing is running: `Nothing is running.`
- Right-click, Shift+F10 or the menu key opens the menu (W42 `useRowMenu`). Each kind gets only the items that apply to it:

| Row | Menu |
|---|---|
| chat, playbook run, scheduled run | Open as tab · Stop |
| parallel run | Open in Agents · Stop all… (asks first) |
| background, running | Open log · Open as tab (its chat) · Stop |
| background, finished | Open log · Open as tab |
| hold | Take back control · Open as tab |
| queued job | none (the row has its own Start now / Wait) |

- **Open log** shows the last 64 KB of the job's log in a panel under the row. When the log is longer, a line says `Showing the end of the log.`
- **Open as tab** on a chat that has since been deleted says `That chat was deleted.` (a toast through `say`).
- Every failed action shows the server's words through `say`.

**Schedule.**
- The form gets an **Approvals** picker with three choices:
  - `Follow Auto-approve` (the default; the field is left out)
  - `Ask me`
  - `Approve all, in this job's chat only`
  
  Saving says `Saved.`.
- A job row shows `asks` or `approves all` when the job has its own rule.
- The old line `Runs follow Auto-approve: now on.` now reads `Jobs with no rule of their own follow Auto-approve: now on.` (or `now off`).
- **Run now** puts `Started.` and an **Open the chat** link on that job's row. A refusal shows its words.
- **Runs (n)** (A11) is a fold on each job, newest first. Each run shows its time, status, cost, how long it ran and its why, then:
  - **Open the chat** when the chat exists;
  - `chat deleted` when it is gone;
  - **Watch** on a run that is `running` or `needs-you`. Watch opens the chat as a tab, where steering already works.

## 2. Code facts (verified on feat/w43-kinds)

**Scheduler mod** (`packages/server/src/mods/scheduler/`)
- `jobs.ts:6` `Run { at, endedAt?, sessionId?, status, costUsd?, why?, count?, delivered? }`.
- `jobs.ts:7-12` `Job`. It has no approval field.
- `jobs.ts:41` `KEYS`, the job fields a save accepts.
- `jobs.ts:48` refuses `approve` with "Runs follow Auto-approve."
- `jobs.ts:58` refuses model, effort and provider on a job the agent made.
- `jobs.ts:124` `addRun` keeps the last 20 runs, so the run list already exists.
- `api.ts:27` `MODEL_KEYS`. `api.ts:57` is the base fields of an update. `api.ts:75` keeps the old model fields when the agent saves.
- `api.ts:90` `GET /api/cron` answers `{ jobs: [...job, last], tray, autoApprove (global) }`. The full `runs` are already in each job.
- `api.ts:101-103` `POST /api/cron/:id/run` answers `{ ok: true }` and no chat id.
- `run.ts:85-101` `launch`:
  1. writes the run row;
  2. calls `host.startChat(saved)` at `:96`, which passes the whole Job;
  3. patches in the `sessionId` at `:99`;
  4. returns `string | undefined`.
- `run.ts:139-144` `runNow` returns words or undefined.
- `run.ts:50-82` `watch` handles chats that end:
  - a gone chat becomes `failed`, "The chat is gone.";
  - an idle chat becomes `done` or `failed`;
  - a waiting chat becomes `needs-you`.
- `index.ts:19` makes the handler. `index.ts:28` runs `watch` every 1 s.
- The `jobs.ts:41` and `api.ts:57` lines are entries in `packages/core/test/no-kind-branch.allow.json` (`:758`, `:1098`, `:1104`, `:1134`, `:1139`). Editing them needs an allow sync.

**Where a scheduled run starts its chat** (server, not the mod)
- `server.ts:2091` says "No fence and no autoApprove of its own: it follows the global setting."
- `server.ts:2110-2140` `schedulerHost.startChat`:
  1. `create(...)` at `:2127`;
  2. `s.reviewOff()` at `:2132`;
  3. the cap via `s.settings({ capUsd })` at `:2135`;
  4. `runFile` or `message` at `:2138`.
  
  **This is where the job's rule is applied**: after `create`, before the first message.
- `mods/types.ts:317-338` `SchedulerHost`. `startChat(job: Record<string, unknown>)` needs no change of type.
- `mods/README.md:671` says "A run is a normal chat, so it follows the one auto-approve setting."

**Where approvals are decided** (`packages/server/src/session.ts`)
- `:467-468` `autoOn = () => readSetting(store, 'autoApprove')`. This is the one global read for the chat.
- `:471-479` `autoAnswer` covers trust, switch and resume. Budget, usd, gate and judge are never answered.
- `:495` a tool question with `autoOn()` is answered `y`.
- `:1030` the git-safe shell check runs under `autoOn()`.
- `:2076` `agentApprove` skips the card when `!ownFence && !autoOn()` is false.
- `:2300` `canSave = ownFence || autoOn()`.
- `:2980` **`settings({ autoApprove })` writes the GLOBAL setting** (`store.putSetting`). A job's rule must never go through this path.
- `:1063-1066` `chatCap` is the pattern for a per-chat value: the newest `settings` row is the record.
- `:365` and `:1868` `ownFence` is reset when a turn ends, so it cannot carry a job's rule.
- `server.ts:292-325` the HTTP `settings` action picks named fields only. A new session field is not reachable from HTTP unless it is added there, which is not done.
- `mods/browser/index.ts:128` and `mods/computer/index.ts:191` read the global `autoApprove` only when `ctx.fenced`. A scheduled chat is not fenced.

**The five routes** (`packages/server/src/server.ts`)
- `:1672-1679` `GET /api/state` → `{ autoApprove, sessions: [view(s) + providerState], engines, groups, defaultProvider, providers }`.
  - `view` (`:837-844`) is `{ id, cwd, engine, model, effort, title, createdAt, updatedAt, status, open, archived? }`.
  - It has no turn start and no cost.
- `:1740` `GET /api/jobs` → `queue.state()`.
  - `job-queue.ts:7-8`: `JobState { slots, running: JobView[], waiting: JobView[], limiting?, busy?, ask? }` and `JobView { id, name, weight, group? }`.
  - **There is no per-job why and no wait start.** The reasons exist only as `continue`s in `once()` at `job-queue.ts:46-56`: `ready()`, files overlap, group cap, slots full, busy.
- `:1728-1734` `GET /api/background[?session]` → `{ items: [{ id, sessionId, kind, name, command?, state, startedAt, endedAt?, exit?, why?, lastLine, log }], waking }`.
  - Ended items are kept in memory (`background.ts:67`) until a restart.
  - `:1735` `GET /api/background/count` → `{ bg, holds: [{ name, sessionId, words }] }`.
- `:1814-1817` `GET /api/parallel` → `{ runs: [...run, ended, unstarted, waits] }` from `o.store.listParallel()`.
- `:1659-1671` `/api/cron/*` goes to `scheduler.api` (the mod's handler), and the body goes through `hide()`.

**Background store and holds**
- `background.ts:14-30` `BgItem`, `:65` `createBackground`, `:168` `list`, `:176` `seed(last)`.
- Logs are at `<home>/conversations/<chat>.out/bg-<id>.log`, redacted when written (`background.ts:72,79`). They are pruned after 14 days (`server.ts:2345`).
- `recover.ts:35-42` already pairs `bg_started` and `bg_ended` in every chat's rows at start, and `:65` returns the highest id. `server.ts:2390` calls `background.seed(recover(o.store))`.
- `holds.ts:3` `Held { sessionId, title, words, stop }`. It has no start time.
- `server.ts:1738-1739` `POST /api/holds/:name/stop` and `:1736-1737` `POST /api/background/:id/stop` exist.

**App**
- `api.ts:102` `backgroundItems` **filters to `state === 'running'`**. That filter is the A14 loss in the app.
- `api.ts:82` `sendCard(id, 'stop')`. `api.ts:113` `answerJob`. `api.ts:114` `stopAll`.
- `App.tsx:297-307` `select(id)` opens a chat as a tab (it sets `side` to `sessions` and opens the tab). This is "Open as tab" and "Watch".
- `App.tsx:537-538` renders `SchedulePage`. `App.tsx:488` `goSide`.
- `Activity.tsx:7` `Side`, `Activity.tsx:9-15` `VIEWS`. `viewHash.ts:3` `SIDES` has no `schedule` yet. `commandBar.ts:48` lists the Views.
- `ContextMenu.tsx:10` `MenuItem` (with `confirm`), `ContextMenu.tsx:58-68` `useRowMenu`.
- `appEvents.ts:12` `say`.
- `agents.ts:100-103` and `AgentBoard.tsx:160` are the existing stop pattern for live background rows.
- `SchedulePage.tsx`:
  - `:26-27` `autoLine`;
  - `:75` shows "Open the chat" for the last run only;
  - `:79` Run now;
  - `:171` `run()` drops the reply;
  - `:153` props are `{ folders, providers, onOpen }`.
- `app/test/schedule-page.test.ts:57` pins "has no approve picker". It changes on purpose in T4.
- `app/test/tokens.test.ts:7` scans `tokens.css` and `app.css`, so new styles go in `app.css` with tokens only.

**Tests to copy from**
- `server/test/cron-server.test.ts:364` is the auto-approve on/off run test (`boot`, `writeJobs`, `tick`, `askedQuestion`).
- `cron-jobs.test.ts:136` and `cron-tool.test.ts:121-131` check that the tool has no approve field.
- `background-chip.browser.test.ts` is the browser harness: `bootLoop` plus the built `app/dist`. Without `dist` the test **skips**: build the app first, and check that the test ran rather than skipped.

## 3. Tasks

Every task follows the same rules:
- Write the test first and see it fail.
- Run tests one file at a time with `/d/nodejs/node`.
- Run `no-kind-branch.test.ts`, `no-memory-name.test.ts` and `tokens.test.ts` before handing in. Sync allow-list entries through `E:/bench/allow-sync.py` (the guard output on stdin) for real line changes only.
- Use plain words on screen ("chat", never "session"), no em dashes, and show errors through `say`.

### Wave 1 (T1, T2 in parallel)

**T1. A job's own approval rule (server)**

Goal: `Job.autoApprove?: boolean`.
- Absent: the chat follows the global setting, as today.
- `true`: that chat auto-approves even when the global setting is off.
- `false`: that chat asks even when the global setting is on.
- The rule never touches the global setting or any other chat.
- Run now answers the chat id (A12, server side).

| File | Change |
|---|---|
| `mods/scheduler/jobs.ts` | `autoApprove?: boolean` on `Job`. Add it to `KEYS`. A boolean check. Refuse it when `by === 'agent'` ("a job made by the agent cannot set autoApprove."). The `approve` words become "a job has no approve field. Use autoApprove." |
| `mods/scheduler/api.ts` | Treat `autoApprove` like `MODEL_KEYS`: a user-only field, cleared by `null`, and kept when the agent saves (`:57`, `:62`, `:75`). `run` answers `{ ok: true, sessionId }`. |
| `mods/scheduler/run.ts` | `launch` and `runNow` return `{ sessionId } \| { error }`. |
| `mods/scheduler/tool.ts` | Only if it reads `runNow`'s answer. The schema gets no new field. |
| `server.ts` (`:2091-2140` only) | In `startChat`, when `job.autoApprove` is a boolean, call `s.settings({ chatAuto: job.autoApprove })` right after `create`. Fix the comment at `:2091`. |
| `session.ts` | Add a `chatAuto` field to `settings()`. It logs `settings { chatAuto }` and **never** calls `putSetting`. `let chatAuto` is read once from the newest such row when the session is made, then kept in memory. `autoOn = () => chatAuto ?? readSetting(store, 'autoApprove')`. |
| `mods/README.md:671` | One sentence: a job may carry its own rule, which holds in that chat only. |
| tests | `cron-jobs.test.ts`, `cron-api.test.ts`, `cron-server.test.ts`, `cron-tool.test.ts` |

Tests first:
1. `cron-jobs`: `autoApprove: 'yes'` is refused; `by: 'agent'` with `autoApprove: true` is refused; a user job keeps `true`.
2. `cron-api`: an agent PUT on a user job keeps its `autoApprove`; a user `null` clears it; `POST /:id/run` answers a `sessionId`.
3. `cron-server` (copy `:364`), run with global **off**:
   - a job with `true`: the shell call runs with no card;
   - at the same moment, a plain chat's shell call opens a card;
   - `readSetting('autoApprove')` is still `false`;
   - `GET /api/state` `autoApprove` is `false`;
   - no row of the job chat has `autoApprove`.
4. `cron-server`, with global **on**: a job with `false` opens a card, and the run becomes `needs-you`.
5. `cron-server`: the server is rebuilt on the same store (a restart), the job chat (`true`) is opened again, and a tool call still runs with no card.
6. `cron-server`: `POST /api/sessions/:id/settings { chatAuto: true }` on a plain chat changes nothing, and that chat still asks.
7. `cron-tool`: the schema has no `autoApprove`, and one sent anyway is not forwarded.

Done when all seven pass and the existing cron tests are unchanged apart from the `approve` words.

**T2. Why it waits, since when, and history kept (server, pure modules)**

Goal: the data the roll-up needs. Every change adds to an interface and breaks no current caller.

| File | Change |
|---|---|
| `job-queue.ts` | `JobView` gets `since: number` (set at `add`) and, on waiting entries, `why?: string`, set in `once()` at each `continue` (`:47-55`) with the words from section 1. The `ask` words stay. |
| `holds.ts` | `Held` gets `since: number` (`Date.now()` at `hold`), and `list()` carries it. |
| `background.ts` | `restore(items: BgItem[])` adds ended items with no process. `stop` stays false for them because `endedAt` is set. `list()` sorts by id number. |
| `recover.ts` | `recover(store, past?: BgItem[])`. When `past` is given, push each paired `bg_started`/`bg_ended` pair (from row `ts`, `data`, `sessionId`), including the ones it closes now as `Reins stopped`, and keep the newest 50. The return value stays `number`. |
| tests | `job-queue.test.ts`, `background-recover.test.ts`, new `holds.test.ts` |

Tests first:
1. Two entries with the same files: the second's `why` is `for <first> (same files)`.
2. A group cap of 1: the why is `<group> runs 1 at a time`.
3. Full slots: the why is `for a free slot (2 of 2 in use)`.
4. `ready()` false: the why is `for the tasks it needs`.
5. A started entry has no `why`.
6. A hold's `since` is set.
7. `recover` with `past` gives the ended items, the newest 50, with exit and why; a second `recover` adds nothing twice.

Done when those pass and `server.ts` is untouched.

### Wave 2 (T3, T4 in parallel; after wave 1 is merged)

**T3. `GET /api/running` and the log route (server)**

Why not a mod: no mod kind is given a route, or the server's sessions, queue, background, holds or parallel store. Only the `scheduler` kind is routed, and only to `/api/cron`. Making this a mod would mean a new host carrying all five, which is a new kind with one user. So the join is one pure file, `packages/server/src/running.ts`, with its inputs passed in, and the routes are three lines in `server.ts`. It is read-only.

| File | Change |
|---|---|
| `running.ts` (new) | `rollUp(input, now)` → `{ now, chats, parallel, queue, background, holds, scheduled }`. `chatRow(view, rows)` gives the turn's `since` and the cost: `since` is the newest `run_started` of an open run, else the newest user `message` row's `ts`; the cost is `spentOf(rows)` (`parallel.ts:12`). It also marks `playbook`, the `task` (run id, name) and the `job` (from the scheduler's live runs). |
| `server.ts` (routes block near `:1728-1740`, plus `:2390`) | `GET /api/running` passes in: `sessions` (only those whose `status()` is `running` or `waiting`; `readLog` only for those), `queue.state()`, `background.list()` (running plus the newest 50 ended), `holds.list()` without `stop`, the unended `listParallel()` runs, and the scheduler's `GET` (the `scheduler.api` handler, or `[]`). All of it goes through `hide()`. `GET /api/background/:id/log` reads the last 64 KB of the **item's own `log` path** (never a path from the request) → `{ text, cut? }`, through `hide()`, with 404 for an unknown id. `:2390`: `const past = []; background.seed(recover(o.store, past)); background.restore(past);`. |
| tests | new `running.test.ts` (pure), new `running-route.test.ts` (`bootLoop`) |

Tests first:
1. Pure: given fixed inputs, the rows and `since`. A task chat sits under its run. A scheduled chat carries its job name.
2. Route:
   - one running chat, one idle chat, one background job that has ended and one that is live, and a hold: the body has those and **no idle chat**;
   - a counting `readLog` spy sees only the live chat's id;
   - `/api/background/b1/log` gives the tail, and `/api/background/b999/log` is a 404;
   - after a rebuild on the same store, the ended job is still in `background`.

Done when both pass and the five old routes answer as before (their tests are unchanged).

**T4. Schedule page: approvals, runs, Run now, Watch (app)**

| File | Change |
|---|---|
| `SchedulePage.tsx` | The Approvals `Dropdown`. `optionFields` sends `autoApprove` (`null` clears it when editing). The new `autoLine` words. The row label `asks` or `approves all`. A **Runs (n)** `<details>` from `j.runs`, reversed: when, status, cost, how long, why, then **Open the chat**, `chat deleted` or **Watch**. **Run now** reads `{ sessionId }` and sets a row note `Started.` with **Open the chat**. A new prop `chats: Set<string>` (the ids the app knows). |
| `schedule-page.css` | Classes for the runs fold, tokens only. |
| `App.tsx` (`:538` only) | Pass `chats={new Set(Object.keys(st.sessions))}`. |
| tests | `app/test/schedule-page.test.ts` (replace the `:57` pin), new `server/test/schedule-runs.browser.test.ts` |

Tests first:
1. Unit:
   - `optionFields` with the rule `ask` gives `autoApprove: false`; `follow` while editing gives `null`;
   - the new `autoLine` words;
   - a runs list with a deleted id says `chat deleted`;
   - a `running` run has Watch.
2. Browser, with a fake model and a job:
   - Run now shows `Started.`, and its link opens the chat as a tab (the tab strip has it);
   - after the chat is deleted, its run says `chat deleted`;
   - set Approvals to `Ask me`, then save: the page says `Saved.` and a reload keeps it;
   - a refused save shows the server's words.

Done when both pass and the build is clean.

### Wave 3 (T5, T6 in parallel; after wave 2 is merged)

**T5. The Running page (app)**

| File | Change |
|---|---|
| `runningRows.ts` (new) | A pure function from the `/api/running` body to the rows of section 1: words, elapsed, cost, menu items by row kind. It is a table keyed by the row kind, not a switch chain. |
| `RunningPage.tsx` (new) | The Now and Finished lists. It polls `/api/running` every 2 s while it is mounted and `document.visibilityState === 'visible'`. It uses `useRowMenu`, Open log (a panel with `GET /api/background/:id/log`), Start now and Wait (`answerJob`), Take back control (`POST /api/holds/:name/stop`), Stop (`sendCard` / `stopBackground` / `stopAll` with `confirm`), and `say` on every failure. Open as tab on an id the app no longer has says `That chat was deleted.`. |
| `api.ts` | `runningState()`, `backgroundLog(id)`, `takeBack(name)`. Leave `backgroundItems` as it is: the chip stays live-only. |
| `Activity.tsx`, `viewHash.ts`, `commandBar.ts` | Add a `running` side: the label `Running`, an existing icon (`cycle`), and an entry in `SIDES` and the Views list. |
| `App.tsx` (`:537` area) | `side === 'running'` renders `RunningPage` with `onOpen={select}`, `onAgents={(id) => { goSide('agents'); setAgentFilter({ group: id }); }}` and `known` (the session ids). |
| `app.css` | Row styles, tokens only. |
| tests | new `app/test/running-rows.test.ts`, new `server/test/running.browser.test.ts` |

Tests first:
1. Unit, every kind:
   - its words and menu items;
   - a queued job's why;
   - a finished background job's line;
   - no em dash, and no "session" in any output text.
2. Browser:
   - a live background job and a running chat show with elapsed time;
   - Stop on the background row moves it to Finished;
   - Open log shows its output;
   - Open as tab opens the chat;
   - a `computer` hold (a test fixture tool mod whose `run` calls `ctx.hold('computer', ...)`; `computer-background.test.ts:30` makes one on the registry directly, which does not reach the page) shows `Using the computer`, and Take back control removes it;
   - with the page hidden, no `/api/running` request is made for 5 s (count them with `page.route`).

Done when both pass and the tokens, no-kind-branch and plain-words browser tests pass.

**T6. Words and docs**

| File | Change |
|---|---|
| `README.md` "Schedule a job" (`:36`) and "Background work" (`:80`) | A job's approval rule and the fact that it holds in that chat only; Runs, Run now and Watch; the Running page, Finished history and Take back control. |
| `packages/server/src/mods/scheduler/mod.json` | `description`: add "per-job approval". |

Test first: none that fails on its own. Run `plain-words.browser.test.ts` after T5 is merged and check the README for em dashes (`rg "\u2014" README.md`).

## 4. Risks and the test that catches each

| Risk | Caught by |
|---|---|
| A job's rule leaks into the global setting (going through `settings({ autoApprove })`, `session.ts:2980`) | T1 test 3: global stays `false`, `/api/state.autoApprove` is `false`, and the job chat has no `autoApprove` row |
| A job's rule widens approvals in another chat | T1 test 3: a plain chat at the same time still opens a card |
| The agent gives itself auto-approve through `reins_cron` | T1 tests 1 and 7, plus an agent PUT keeping the user's value (test 2) |
| HTTP or Discord sets `chatAuto` on any chat | T1 test 6 (the `settings` action picks fields, `server.ts:293`) |
| A restart drops the job's `false` and the chat falls back to a global `on` | T1 test 5, the same store rebuilt |
| Run now's chat id is lost (A12) | T1 test 2, T4 browser test |
| A stopped chat leaves its scheduled run as `running` | The existing `watch` (`run.ts:62-66`). T5 browser: Stop from Running, then the run leaves Now. T4 unit: a `done` run has no Watch. |
| A deleted chat breaks Open, Watch or the runs list | T4 browser test (`chat deleted`), T5 unit and browser test (`That chat was deleted.`), `watch` marks it `failed`, "The chat is gone." (`run.ts:57`) |
| Polling cost: reading every chat's log every 2 s | T3 route test: the `readLog` spy sees only live chats. T5 browser: no poll while the page is hidden. The ended background list is capped at 50 (T2, T3). |
| The log route reads a path chosen by the request | T3: the path comes from the item, and an unknown id is a 404 |
| A key in a log or a title | Every new body goes through `hide()` (T3). Logs are already redacted when written (`background.ts:79`). |
| A queue reason drifts from the real decision | T2: the why is set at the same `continue` that skips the entry |
| A browser test skips silently because `app/dist` is missing | Each builder reports the count of passed tests, not just a green run |
| Edits to lines on the allow list (`jobs.ts:41`, `api.ts:57`, `session.ts`, `server.ts`) | `no-kind-branch.test.ts` in every task, synced with `allow-sync.py` |

**File collisions checked.**
- Wave 1: T1 is the only task that edits `server.ts` and `session.ts`. T2 edits neither.
- Wave 2: T3 is the only task that edits `server.ts`. T4 is the only one that edits `App.tsx` (`:538`).
- Wave 3: T5 is the only task that edits `App.tsx`, `api.ts`, `Activity.tsx` and `app.css`. T6 edits only docs and `mod.json`.

## Lead fixes after the review (these win over the text above)

The review is docs/plan/w44-review.md. Read its BLOCKING items for your task.

1. **A job's approval rule covers only the scheduler's own message.** Any message, card answer or steer from HTTP or a channel (Watch, Take back control, Discord) clears the chat's rule by logging `settings { chatAuto: null }`; the run ending clears it too. Test: job `true`, global off; Watch, send a message, and the next tool call opens a card; rebuild the server on the same store and it stays cleared.
2. **Trust questions never follow the job's rule.** `autoOn()` (the chat's rule) covers tool, shell, switch and resume. The trust branch (session.ts:472-474, playbook trust :1670-1679, provider consent :883-897) keeps reading only the global `readSetting(store, 'autoApprove')`. Test: job `true`, global off, a playbook job with commands: the trust card opens, the run is `needs-you`, `store.isTrusted` stays false; the same for provider consent.
3. **allow.json is the lead's.** Builders may run `E:/bench/allow-sync.py` so their own guard passes, but the lead takes either side on merge and re-runs it on the merged tree. Every file table lists packages/core/test/no-kind-branch.allow.json as "lead".
4. **"chat deleted" comes from the server.** `GET /api/cron` (api.ts:90) adds `gone: true` to a run whose `host.chatState(sessionId)` is undefined. Drop the app's `chats` prop.
5. **Also do these review items (non-blocking list):** queue whys on every waiting entry (job-queue.ts:52 `break`); restored background history in a separate `past: BgItem[]`, not the live `items` map; a Stop from Running records the run as `stopped`; hold rows show the hold's own `words`, never a mod name; `/api/running` copies only the fields it needs from parallel runs and cron jobs (no task prompts, no secrets); a missing log says "The log is gone."; the agent's `run` tool refuses a job that approves everything (a person must press Run now); `commandBar.test.ts:33` (T5) and `schedule-page.test.ts:50-53` (T4) are expected edits; T4 and T5 browser tests check the page text has no "session" and no em dash; SchedulePage shows "Saved." (T4); queued rows show their wait time and background rows their cost; the chat view ignores a `settings` row holding only `chatAuto`.
