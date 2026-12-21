# W48 "Park and resume": build plan

Branch feat/w48-park from main 2988337. All new server code lives in `packages/server/src/mods/park/`. server.ts imports it the way it already imports `mods/scheduler/run.js` and `mods/job-rules/project.js` (server.ts:35, :58).

## 1. What the user sees

- **Going away.** Press Park (status bar, command bar, `/park`, tray "Park", or `reins park`). New work stops. A chat with a turn going on finishes the tool call that is running, then stops. A playbook run pauses at its next step. Each chat gets a short "Where we are" row: what it was doing, what is done, what is next, what was running. There is no model call.
- **Restarting or shutting down.** The desktop app parks by itself on Windows shutdown, log off and sleep (and on macOS shutdown and sleep). The plain server parks by itself on Ctrl-C, SIGTERM and SIGHUP (macOS log out, a closed console window). After login Reins starts again by itself, hidden, if "Start Reins when I log in" is on. The address is the same as before (same port, same token), so bookmarks and open tabs still work, and the tabs, panes and open file come back.
- **A crash or power loss.** No park happens. At the next start Reins tells it apart: "Reins stopped suddenly" instead of "Parked".
- **Coming back.** A Resume card sits above the panes. It lists each cut item: the chat title, what was cut (a turn, a playbook run, a parallel run, a background command, a scheduled run), and how (Parked, or Stopped suddenly). Each item has Resume and Dismiss, and the card has Dismiss all. Resume opens the chat in a pane and goes on. Nothing resumes by itself. Below the items the card lists the scheduled jobs that were due while Reins was off, with what was done: "ran once now" or "skipped". Each job picks this on the Schedule page with "If missed while Reins is off: Run once now / Skip". The default is Run once now.

## 2. Code facts (verified)

Address
- `serve.ts:37-57` `hostServer` opens the store and calls `startServer` with `lockFile: <dir>/serve.lock` and `port` only when given. `serve.ts:60-87` `runServe`: a `running` throw prints the live server's address (and opens it when `open` is set, which is how the desktop app reuses one).
- `cli/serve.ts:32-55`: `--port` is the only port source. `stop` resolves on SIGINT or SIGTERM only, not SIGHUP.
- `server.ts:414` `const token = randomBytes(32)...`: a new token on every start. `server.ts:2384-2385`: `runningLock` runs before listen. `server.ts:2390` `server.listen(o.port ?? 0, ...)`: port 0 means a random port, hence 52549, then 62810, then 49301. `server.ts:2438-2445` `takeLock` runs after listen. `server.ts:2435` `close()` releases the lock.
- `lock.ts:22-56` `takeLock` replaces a lock held by a dead pid. `lock.ts:59` `runningLock`. A lock file left by a dead pid is the only trace a crash leaves: a clean close removes it (`lock.ts:68`).
- App: `api.ts:18-29` keeps the token in **sessionStorage**. `App.tsx:592`: with no token the app shows "Open the address reins printed". `layout.ts:4` (`reins-layout`), `tabs.ts:1` (`reins-tabs`), `unsent.ts`, `panels.ts`, `theme.ts` and `palette.ts:27` all use **localStorage**, which is kept per origin. `App.tsx:74` reads the layout and `App.tsx:498` writes it. **So the layout restore works only when the origin (the port) stays the same.** Today every restart opens a new origin, which looks like a lost layout. A fixed port fixes it. A fixed token keeps an open tab and a bookmark working.

Login item
- `desktop/main.mjs:30-36` `applyTray` reads `desktop.tray` and calls `app.setLoginItemSettings(loginItem(...))`. `tray.mjs:55-57` `loginItem` gives `{ openAtLogin, args: ['--hidden'] }` on win32 and darwin. `main.mjs:98`: `--hidden` keeps the window hidden. `main.mjs:154-157`: the app runs the server's `main([])` inside its own process. `main.mjs:18` takes the single instance lock.
- `settings.ts:148` `'desktop.tray': { default: true }`. `server.ts:139` `RESTORE_KEYS` are the keys `/api/restore/settings` serves (`tray.mjs:8` reads it). `RestoreSettings.tsx:97-102` shows the tray checkbox on desktop only.
- The plain server has no login item at all.

What a kill leaves, and what start does (`server.ts:2446-2452` calls `recover`, then opens every session)
- `recover.ts:15-88` runs once at start, on every chat:
  - an open question is closed (`:28`);
  - a playbook run with no `run_finished`/`run_stopped` gets `run_detached` (`:31-35`);
  - an open background item gets `bg_ended {why:'Reins stopped'}` (`:58-61`);
  - a plain turn with no end gets `turn_failed {error:'server restarted'}` (`:63-66`; it keys on the last **untagged** message, so a turn started by a tagged message is missed);
  - a chat whose last `status` row is not idle or closed gets `status idle` (`:74-76`);
  - a parallel run in `setup`, `merging` or `gating` becomes `interrupted` (`:79-83`).
- Playbook run: every event saves a snapshot (`session.ts:1619-1620`, `:1632`). `session.ts:1730-1763` `resume(rid)` restores it (`Run.restore`, core `run.ts:1801`) and refuses a run that ended (`:1737`). `ENDED_PHASES` is at `session.ts:208`. `attachedRun` (`:2916-2922`) is what Stop reaches. The app already draws Resume on a `run_detached` row (`app/src/rows/run_detached.tsx:11`, `runState.ts:81`). It is reached through the session action `resume` (`server.ts:329`).
- Stop on a server close: `session.ts:3064-3091` `shutdown()` detaches a run only when it is waiting on a gate, budget, resume, switch or usd question. Otherwise it calls `run.stop()`, which logs `run_stopped` (core `run.ts:1879-1890`), and **a stopped run cannot be resumed**. A stop **card** while a run is busy (`session.ts:2946` `route(text,'stop')`) pauses the run instead (`run.ts:872-875` `pauseForStop`, which gives a resume question). That pause is the safe point park must use.
- Parallel run: `server.ts:121-123` `openRunOn` (done, failed and interrupted are closed). `server.ts:1009-1033` `resumeParallel` answers each task's resume question, resumes a detached run, or restarts an unstarted task (`unstarted`, `server.ts:1194-1201`). It is reached as `POST /api/parallel/<id>/resume` (`server.ts:1854`). `server.ts:2452` kicks a wave run at start.
- Plain turn: the conversation file is in `<home>/conversations/` (mods/README.md:131). A new message continues from it. The history sent to the model always pairs every tool call with a result: a call cut before its result gets `INTERRUPTED = 'Interrupted; the tool did not finish.'` (`loop/pairs.ts:5`, `loop/engine.ts:296-300`). A turn is sent with `message(text, tags, by?: 'reins', ...)` (`session.ts:1947`). The planner sends a tagged `by: 'reins'` message this way (`server.ts:1005`).
- Background: `background.ts:175` `stopAll(why)`, `:172` `restore(past)` (history only), and `:181` `seed`. A shell item needs a spawned child (`:107`), so a "run again" goes through the shell tool's own spawn path.

Scheduler (`mods/scheduler/`)
- `jobs.ts:95-122` `decide`: `fire = late <= grace || (job.catchUp ?? !one)` (`:102`). A repeating job that was missed fires once; a one-time job past its grace gets a `missed` row (`:117-120`). `catchUp` is already a job field (`jobs.ts:10`, accepted by the API at `api.ts:58`), but the app has no control for it (`grep catchUp packages/app/src` finds nothing).
- `run.ts:85-101`: the run row is written before the chat starts, so a crash never fires a job twice. `run.ts:63-64` `watch`: a run whose chat is idle ends as `done`, or as `failed` with "The model stopped with an error." **So a scheduled run cut by a restart is marked failed with the wrong words.**

Commands
- `mods/commands-core/mod.json`: a command is `call` (a session action) or `open` (a view). `palette.ts:28` `OPENS = ['new-chat','marketplace','help']` and `Composer.tsx:204` `views` are the two lists of views. `palette.test.ts:76` pins `OPENS`. CLI commands are one file each in `src/cli/` (`cli/cron.ts` uses `connect` from `cli-host.ts`).

## 3. Tasks

One builder per task, each in its own worktree. Tests come first and are seen failing. Run only the files listed, one at a time, with node at /d/nodejs/node. If the no-kind-branch guard names a line, update its allow list with `E:/bench/allow-sync.py` (it reads the guard output from stdin).

### Wave 1 (four tasks in parallel)

**T1. Same address every start, plus the two settings**
Goal: reuse the last port and token, and move off the port only when it is taken.

| File | Change |
|---|---|
| `mods/park/address.ts` (new) | `readLast(dir)` and `saveLast(dir, {port, token})` for `<dir>/serve.last`, JSON, mode 0o600. A broken file reads as none. |
| `server.ts` | `startServer` takes `token?` and `fallback?: boolean`. Listen on `o.port`. On EADDRINUSE with `fallback`, listen on 0 and return `moved: {from, to}`. Use `o.token ?? random`. After `takeLock` succeeds, `saveLast`. Add `'start.atLogin'` to `RESTORE_KEYS` (`:139`). |
| `serve.ts` | `hostServer`: an explicit `--port` gives that port with no fallback. Otherwise use `readLast` (port with fallback, and its token). The first start ever uses port 0. `runServe` prints `Port <from> is taken, so Reins is on <to> now.` |
| `settings.ts` | `'start.atLogin': { default: false, valid: boolean }` |
| `test/park-address.test.ts` (new) | |

Test first (park-address.test.ts):
- (a) Two `hostServer` starts in a row on one home give the same port and the same token.
- (b) Hold the last port with `net.createServer`: the start lands on another port, prints the moved line, and `serve.last` holds the new port.
- (c) `--port 0` is not saved over the last port.
- (d) Two `hostServer` calls at the same time on one home: one serves and the other throws `running` with the first one's port.
- (e) `serve.last` is 0o600 on POSIX (skip on win32).

Done when: (a) to (e) pass, and `kinds-w32.test.ts` still passes.

**T2. Start at login (plain server and desktop, one setting)**
Goal: one setting, `start.atLogin`, and one login item at a time.

| File | Change |
|---|---|
| `mods/park/login.ts` (new) | `loginPlan(platform, {node, cli, dir, home})` returns the files and commands to write or remove (pure). `applyLogin(on, deps)` runs the plan. **win32:** `<dir>/start-reins.vbs` (`CreateObject("WScript.Shell").Run """<node>"" ""<cli>"" serve", 0, False`) and `reg add HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v Reins /t REG_SZ /d "wscript.exe \"<vbs>\"" /f`. Off runs `reg delete ... /v Reins /f` and removes the vbs file. **darwin:** `~/Library/LaunchAgents/ai.reins.serve.plist` (RunAtLoad, ProgramArguments node, cli, serve). Other platforms: nothing, and it says so. |
| `cli/serve.ts` | At start, read `start.atLogin` from the store (through `serveOptions`) and call `applyLogin`. Skip it under Electron (`process.versions.electron`): the desktop app owns its own item. Add SIGHUP to `stop`. A failure is printed with `c.err`, never dropped. |
| `desktop/main.mjs`, `desktop/tray.mjs` | `readTray` also returns `start.atLogin`. The login item is `openAtLogin: atLogin \|\| tray` (the tray default stays as today). When the desktop item is on, call the server's `POST /api/park/login-plain {on:false}`, which T4 adds, so the plain item is removed. Until T4 lands, the call is a no-op on a 404. |
| `RestoreSettings.tsx` | A checkbox for everyone: "Start Reins when I log in", with the hint "Reins starts hidden at login on the same address. Saved." |
| `test/park-login.test.ts` (new), `test/desktop-tray.test.ts` | |

Test first:
- `loginPlan` for win32, darwin and linux, as exact data: the vbs text, the reg argv with quoting around a path that has spaces, the plist. A node path with `"` in it is refused.
- `applyLogin(false)` after `applyLogin(true)` leaves nothing behind (with fake fs and spawn).
- desktop-tray: `loginItem` with `atLogin` on and `tray` off gives `openAtLogin: true`.

Done when the tests pass. On a real Windows box, `reg query HKCU\...\Run /v Reins` shows the line after the setting is saved and a restart. The lead checks this by hand once.

**T3. The park note and the cut list (pure, no server wiring)**

| File | Change |
|---|---|
| `mods/park/note.ts` (new) | `noteOf(rows, {title, cwd}, redact)` returns `{doing, done, next, running}`, plain strings, each at most 300 characters. **doing:** the last person message, first line. **done:** the files of Write and Edit calls since it, plus the last 3 shell commands and their exit codes. **next:** the last line of the last assistant text, or the open run's next step name. **running:** tool calls with no result, open `bg_started` items, and the open run id with its step. Every string goes through `redact`. |
| `mods/park/cuts.ts` (new) | `type Cut = {key, sessionId, what: 'turn'\|'run'\|'parallel'\|'background'\|'scheduled', runId?, parallelId?, bg?: {command, cwd, name}, calls?: string[]}`. `mergeCuts(old, add)` keys on `key`: an item already Resumed or Dismissed keeps that state. `readPark(dir)` and `writePark(dir, {how: 'parked'\|'sudden', at, items})` for `<dir>/park.json`, mode 0o600. |
| `recover.ts` | A third optional out-parameter `cut?: Cut[]`, filled where it already acts: `:34` gives a run, `:58` a background item, `:76` a turn, keyed on the `status` row instead of the untagged message, so a tagged resume turn counts. `:81` gives a parallel run. A chat that is a parallel task gives no turn item of its own. The return type does not change, so server.ts is not touched. |
| `test/park-note.test.ts`, `test/park-cuts.test.ts` (new) | |

Test first:
- note: a log with a write, two shell calls, a cut Bash call and an open bg item gives exact strings. A known key in a command comes out as `***`. There is no network and no engine.
- cuts: a crafted store (the existing recover tests' helpers) with one of each kind gives exactly one Cut each. A chat stopped by hand (`status idle` last) gives none. Running `recover` twice adds no second item (`mergeCuts`).

Done when the tests pass and the existing recover tests still pass.

**T4a. The scheduler: a per-job missed choice, cut runs named right**

| File | Change |
|---|---|
| `mods/scheduler/jobs.ts` | `:102`: `job.catchUp ?? true` (the default is now Run once now, for one-time jobs too). |
| `mods/scheduler/run.ts` | `watch`: when `chatState` says `cut: true`, end the run `stopped`, "Reins stopped before it ended.", not `failed`. |
| `mods/types.ts` | `SchedulerHost.chatState` gains `cut?: boolean` (this file only adds the field; T4 fills it in server.ts). |
| `SchedulePage.tsx` | Per job: "If missed while Reins is off" with a choice of Run once now or Skip (`catchUp` true or false), saved through the existing job update and showing "Saved.". Errors use `say`. |
| `test/cron-jobs.test.ts`, `test/cron-run.test.ts` (or the run test that exists), `app/test/schedule-page.test.ts` | |

Test first:
- `decide` on a one-time job 3 hours late with no `catchUp` fires. With `catchUp: false` it gives `missed`.
- `watch` with `chatState` returning `{status:'idle', cut:true}` gives `stopped` and the words.
- The page row saves `catchUp:false`.

Done when these files pass.

### Wave 2

**T4. Park and Resume on the server** (after wave 1 is merged)

| File | Change |
|---|---|
| `mods/park/park.ts` (new) | `createPark(host)`. The host is a small interface server.ts fills: `sessions()`, `note(id, row)`, `stopCard(id)`, `inFlight(id)`, `background`, `scheduler`, `message`, `resumeRun`, `resumeParallel`, `rerunShell`, `dir`, `redact`. |
| `mods/park/mod.json` (new) | `kind: command`, `/park` with `"open": "park"`, "Park Reins: stop work and write where each chat is". |
| `server.ts` | Wire `createPark`. Routes: `GET /api/park` gives `{parked, how, at, items, missed}`. `POST /api/park {auto?, open?: string[]}`. `POST /api/park/items/<key> {act:'resume'\|'dismiss'}`. `POST /api/park/dismiss-all`. `POST /api/park/login-plain {on}`. At start, before `recover` (`:2446`), see whether `serve.lock` was left by a dead pid (`how='sudden'`). Otherwise a `park.json` from this home's last park gives `parked`. Then `recover(..., cut)` and `mergeCuts`. While parked, new messages, runs and new chats answer 409 "Reins is parked. Resume an item or press Unpark." `scheduler.stop()` runs on park and `start()` on Unpark. `chatState` fills `cut`. The PUT of `start.atLogin` calls `applyLogin` (desktop excepted). `Hosted` gets `park(o)`. |
| `serve.ts` | `runServe`: on stop, `await host.park({auto: true})` (bounded by the time the OS gives, with no timer of ours), then close. |
| `palette.ts` | `OPENS` adds `'park'`. |
| `cli/park.ts` (new) | `reins park`: connects to the running server and POSTs, then prints one line per item. With no server running it says "Reins is not running." |
| `test/park-api.test.ts` (new), `test/palette.test.ts` | |

Park steps, in order:
1. Set parked, so no new work starts.
2. For each chat that is busy, has a live bg item, or is in `open`: append a `park_note` row (from `noteOf`) and add a Cut.
3. A busy run gets a stop card, so it pauses at the next step and stays resumable.
4. A busy plain turn: on a manual park, wait while a tool call is in flight, then send a stop card. An auto park sends the stop card at once.
5. `background.stopAll('Reins parked')` after the items are recorded.
6. `writePark`.

Resume per kind:
- **turn** and **scheduled:** `message(resumeText, [], 'reins')`. The text reads: `[Reins resume] Reins was <parked|stopped suddenly> at <time>. Where we were: <note>. These calls were cut and may or may not have run: <calls>. Check what they did before you run them again, then go on.`
- **run:** `s.resume(runId)`.
- **parallel:** `resumeParallel`.
- **background:** start the same shell command in the same folder, through the shell tool's spawn path. The click is the yes. Helpers items have no rerun: they offer only Resume of the chat turn.

Dismiss marks the item. An item resumes only on a click, never at start.

Test first (park-api.test.ts, with the fake provider):
- (a) Park during a fake turn with a hanging Bash: the chat gets a `park_note`, `park.json` has a turn item, and a new message gets a 409.
- (b) Park during a playbook run: the run pauses, it is not `run_stopped`, and Resume after a restart (a new `hostServer` on the same home) continues from the next step. Check the fake provider's requests.
- (c) A turn stopped by hand before park: no item.
- (d) A stale `serve.lock` with a dead pid plus a chat with a `running` status gives `how: 'sudden'` and one turn item. Start twice more: still one item.
- (e) Resume of a cut turn: the request holds `INTERRUPTED` for the cut call and the resume text names it.
- (f) `GET /api/park` with a key in a cut command shows `***`.
- (g) `reins park` with no server prints the words and exits 1.

Done when (a) to (g) and palette.test.ts pass.

### Wave 3

**T5. The app: Park button, Resume card, note row; the desktop parks by itself**

| File | Change |
|---|---|
| `app/src/ResumeCard.tsx` (new) | The card above the panes. One row per item: title, what, how, then Resume and Dismiss. Dismiss all. A second list for missed jobs. W41 tokens only. It is hidden when there are no open items. Errors go to `say`. |
| `app/src/rows/park_note.tsx` (new) | The "Where we are" row in the chat, with its four lines and a Resume button while the item is open. |
| `app/src/App.tsx` | Read `GET /api/park` at start and on the stream's `park` event. Mount `ResumeCard` above `Panes`. Resume calls `openIn(layout, sessionId)` (`layout.ts:34`), so the pane layout is kept. Park posts `open` with the tab ids. |
| `app/src/StatusBar.tsx` | A "Park" button, with "Unpark" while parked. |
| `app/src/Composer.tsx` | `views.park` opens the same confirm as the button. |
| `app/src/api.ts` | `park()`, `parkState()`, `parkItem()`. |
| `desktop/main.mjs`, `desktop/tray.mjs` | `win.on('session-end')` (Windows shutdown and log off), `powerMonitor.on('suspend')` and `powerMonitor.on('shutdown')` (macOS) POST `/api/park {auto:true}` and do not wait past the event. The tray gets a "Park" item. |
| `test/park.browser.test.ts` (new), `app/test/resume-card.test.ts` (new), `test/desktop-tray.test.ts` | |

Test first:
- browser: open two panes, park, and see the note rows and the card. Restart on the same home: the same port, the token works, `reins-layout` is the same, both panes are back, and the card is above them. Resume opens the item's chat in its pane, and Dismiss removes the row.
- unit: the card shows nothing when there are no items. A sudden item shows "Stopped suddenly".
- desktop-tray: the menu has Park, and the park-on-event helper posts `auto:true`.
- The token test (tokens.css) passes on the new files.

Done when these files pass and the desktop smoke run says SMOKE OK.

Merge order: wave 1 (T1, T2, T3, T4a; no shared files), then T4, then T5.

## 4. Risks and the test that catches each

| Risk | Guard | Test |
|---|---|---|
| A resumed turn redoes a write or a shell command that already ran | The model sees `INTERRUPTED` for the cut call. The resume text names the call and says to check before running it again. Shell calls still ask unless auto-approve is on. A finished call that is already in the history is never re-run. | T4 (e); T3 note test (the cut call is in `running`) |
| Resuming something the owner stopped on purpose | Only chats still running at park or kill become items. A Stop leaves `status idle`. Nothing resumes without a click. | T3 cuts (chat stopped by hand: none); T4 (c) |
| A run that park stopped can no longer be resumed | Park uses the stop card (a pause), never `run.stop()`. | T4 (b) |
| Two servers after login (desktop item plus plain item) | The desktop removes the plain item when its own is on. `serve.lock` lets one win, and the other opens its address. | T1 (d); T2 desktop-tray; T4 login-plain route |
| The fixed port is taken by another app | Fall back to a free port, say so, and save the new one. An explicit `--port` never falls back and fails with words. | T1 (b), (c) |
| Secrets in park notes or `park.json` | The log is already redacted, and the note and the cut commands pass `redact` again. `park.json` and `serve.last` are 0o600 in the Reins home, which agent tools refuse and the shell scan names. | T3 note (`***`); T4 (f); T1 (e) |
| A resume loop after a crash at start | No auto resume. Items merge by key, so another crash adds nothing. A resumed item that is cut again comes back once, still waiting for a click. | T4 (d) |
| A token that never changes lives longer if stolen | It stays in the 0o600 home file, like the lock already does. Deleting `serve.last` gives a new token at the next start. | T1 (a); README line |
| The OS ends Reins before the auto park is done | Notes and `park.json` are written first, fast, with no model call. A park cut halfway still reads as `sudden` because the lock is stale, and recover fills in the rest. | T4 (d) |
| A plain server started hidden by `wscript` gets no signal at shutdown | It shows as "Stopped suddenly", with the same items. The desktop app is the one that parks cleanly at shutdown. This is said in the hint. | T4 (d) |

Skipped:
- `park.polish` (a cheap model polishes the note): the note is plain data, so add it when the owner asks.
- Linux login items: add with `~/.config/autostart` when someone asks.

## Lead fixes after the review (these win over the text above)

The review is docs/plan/w48-review.md. Do every BLOCKING fix exactly as the review states it, with its test, in the task named here, plus the non-blocking items that touch your own files:

- **T1:** 1 (read the old lock before `runningLock`, keep `sudden`), 11 (the lock stores the boot time; a lock from another boot is stale).
- **T2:** 9 (`openAtLogin = start.atLogin`, one-time copy from `desktop.tray`), 10 (T2 ships only `login.ts`, the desktop files and `RestoreSettings.tsx`; no `cli/serve.ts` or server.ts edits).
- **T3:** 6 (a run paused by hand gives no item; park's stop card uses a fixed marker), 7 (a cut in a parallel run's task chat gives one `parallel` item per run id).
- **T4a:** 12, first half (mark a late fire `caughtUp: true`).
- **T4:** 2 (park waits for each busy run's `run_paused`, or detaches; a park never stops a run), 3 (one `deps.parked()` check in `withTurn`, which every path uses), 4 (parked lives in memory only; a fresh start is never parked), 5 (a resumed turn runs with auto-approve off until it ends), 8 (`test/park-kill.test.ts`, a real `taskkill /F` of `node dist/cli.js serve` mid-turn, then restart), 10 (call `applyLogin` at start and on the PUT), 12 second half (list `caughtUp`/missed runs since this boot; send the `park` stream event through `subs`).
- Waves: wave 1 = T1, T2, T3, T4a; wave 2 = T4; wave 3 = T5 (as planned).
- **Test scope:** run only the tests your task touches, one file at a time, never the whole suite. **allow.json** is the lead's; builders may run `E:/bench/allow-sync.py` so their own guard passes.
