# W49 "First day": plan

Branch fix/w49-first-day from main 2988337. Facts come from the owner's real chat log (`~/.reins/reins.db`, chat 6b2af661417a, read only) and from read-only calls to his running server (pid 13368). Times are seconds from when the chat was created.

## 0. What was measured

| What | Measured | Where |
|---|---|---|
| "yo" message row to reply text | 61.14 to 84.87 = **23.7 s** | session_log |
| message row to the start of recall (`began`, memory.ts:401) | 61.14 to about 73.5 = **12.4 s** | recall row logged 75.23 with `ms: 1740`; `ms` counts from `began` and includes the Knowl wait |
| recall (standing tier pack plus recall, 4 + 5 items, 558 tokens) | 1.74 s | memory row |
| recall row to first engine row (prep after memory, hostConfig, login freshen, model) | 75.23 to 84.87 = **9.6 s** | session_log. Haiku with 57 thinking tokens should take 1 to 2 s, so most of this is not the model |
| input tokens for "yo" | 17,125 | usage row |
| `GET /api/state` (28 KB) | 848, 1401, 2059, 3213 ms | probe, 4 calls |
| a 15 ms route sent 100 ms after `/api/state` | **3126 ms** | probe: the state route **blocks the event loop** |
| `GET /api/palette?cwd=D:\coding\reins` | 557 ms | probe |
| `GET /api/memory?cwd=...` | 912 ms | probe |
| `GET /api/workflows?cwd=...` | 197 ms | probe |
| picker script up to `Show()` on this PC | 3.0 to 3.5 s (PowerShell plus Forms 2.1 s, `Add-Type` C# compile 1.1 s) | ran the script without the dialog |
| 7 `settings {autoApprove:true}` rows in 0.36 s, then false (23.83), true (24.28) | every click sent `true`: the switch never moved | session_log |
| two "Model set to ..." notes at 43.76 and 57.96, before any message | | session_log |

Not confirmed (needs the trace of T2): how the 12.4 s and the 9.6 s split between engine open, the synchronous skill scans and the event loop being blocked by other routes. The owner's 1 to 3 minute picker did not reproduce here (3.3 s).

## 1. Problems, root causes, fixes

### P1. "yo" took 24 s
Traced path of a plain message (session.ts): `startPlain` logs the row (1900), then `turnReply`: `capCheck`, `ensureEngine` (1291; if the engine is not open, `openEngine` 910 runs), the compaction check, UserPromptSubmit hooks, **then** `withMemory` (1340), then the playbook fit (1350) and the suggestions (1360), then `call` (1384). Engine turn then asks `hostConfig('reins')` (loop/engine.ts:721), which waits on `ready()` of Knowl (mods/memory-knowl/index.ts:615), capped at `ROUTE_MS` 10 s (memory.ts:527).
- Everything is serial: recall starts only after the engine is open, so its wait adds to the engine's.
- The model switch at 57.96 drops the warm engine; the send at 61.12 opens a new one. `openEngine` does synchronous scans: `countsLine(findCtx())` (948) lists all skills through `findSkills` (server.ts:1306, skills.ts:127-143, `readdirSync`/`lstatSync` per skill, 168 Hermes skills); pins are resolved (954); `files.move` awaits `memory.storeOf` (server.ts:685). After memory, `playbookFor` and `suggest(items(findCtx()))` scan the skills again. Palette, which does the same scan, takes 557 ms on his folder.
- The server event loop is blocked for 1 to 3 s at a time by `/api/state` (P2), and rows and timers of the turn wait behind it.
- Knowl warm-up **already exists**: server start warms the 2 newest folders (server.ts:672), opening a chat warms its folder (server.ts:910), and the handshake runs a warm query (memory-knowl/index.ts:378). But the slot stops after `memory.idleMinutes` 30 (settings.ts:112), and the first message of a chat may wait `FIRST_MS` 15 s (memory.ts:104, 405).
- No rule skips recall: "yo" became the query `yo` and pulled 9 notes, with Useful / Not useful buttons on each (rows/memory.tsx).
- 17,125 tokens: system text (guidance, `AGENTS.md` of D:/coding/reins 8 KB, `USER.md` 3.6 KB, the counts line, Knowl guidance 1.4 KB) and tool schemas (loop tools, the fixed agent tools, Knowl's tools with long descriptions, the pinned web tools `loader.webPinned`, native web search). The split is not measured yet (T7 measures it first).

Fix: (a) start recall when the message arrives, at the same time as the engine open, and wait on it only where the text is built; (b) skip recall for chatter: every word of the message is in a data file of greetings and acks (`memory-chatter.json`: yo, hi, hey, thanks, ok, ...). A skipped recall keeps `memFresh` so the next real message gets the standing tier; it writes no row; (c) cache the skill list per folder, checked by the folder's mtime, so a turn does not rescan 168 folders; (d) the recall row becomes one closed line ("Memory: 9 notes"), its notes and buttons inside; (e) cut the prompt after the breakdown (T7).

### P2. His own message did not show
The page drew the working line from `sentAt` (Chat.tsx:147, FeedView.tsx:178), so not even the `status: running` row had reached the app. The stream itself is fine: rows go out synchronously (server.ts:2084) and the app flushes every 16 ms (App.tsx:182). Root cause: **the server's event loop is blocked**. `/api/state` (server.ts:1664-1671) calls, for every open chat, `providerState` (838), which calls `providerRefusal` for every installed provider (session.ts:835). That calls `checkEnv().facts` (engines.ts:271-287), which runs `readSecrets` (a `readFileSync` of the secrets file, secrets.ts:37) plus `keyStatus`/`keyFor` (login files) **every time**. On top of that, `list(pr)` (server.ts:413) builds the model list from the catalog for every provider, twice (providers and `groups`, 856), and `hide()` redacts the whole answer. The app reads `/api/state` on every connect, when Settings closes, on every archive or delete, on a login row, and from ModStore, settings/providers and settings/roles. Palette (557 ms) and the skill scans add more blocking. Which of these costs the most is to be confirmed by a CPU profile (T1 step 1).
Fix: one secrets and login read per request (memoize `facts` per call or per tick); the model lists cached until the catalog or the mods change; the skill list cached (shared with P1c). Plus an optimistic row in the app: the person's text shows the moment Send is pressed and is replaced by the server's `message` row.

### P3. Auto-approve switch
Chat.tsx:326 has `checked={autoApprove}`, which follows `State.autoApprove`. That value changes only when a live `settings` row comes back (state.ts:153). With the loop blocked (P2), the switch did not move, so each click sent `true` again. The server side is fast and right (session.ts:2989 `putSetting`, global).
Fix: a local wanted value. The switch moves at once. It clears when a live `autoApprove` row with that value arrives (or any later live `autoApprove` row, which wins). A failed post puts the server's value back and shows the error words through `onError` and `say`. The words "Saved." show after a good post.

### P4. Folder picker
picker.ts:5-67 starts `powershell -EncodedCommand` on every click: PowerShell and Windows Forms load in 2.1 s, then `Add-Type -TypeDefinition` compiles C# with csc in 1.1 s, then the dialog shows. That is 3.3 s here. The 1 to 3 minutes are **not reproduced**. Likely causes, not confirmed: the dialog opened behind Brave (the Alt key trick at picker.ts:14 fails when the server cannot take the foreground), or Defender scanned the fresh csc DLL. The app's only feedback is the toast at App.tsx:709.
Fix: (a) a fast path that needs no dialog. In the folder chooser (FrontDoor.tsx:101 and the New chat flow), a path box with Open, and child folder suggestions as you type, read through a new async route (`fs.promises.readdir`, folders only). The Recent folders sit right under it. (b) The native dialog kept warm: compile the helper once to `~/.reins/cache/pick-<sha of script>.dll` (`Add-Type -OutputAssembly`; later `Add-Type -Path`), and keep one PowerShell process started and waiting on stdin (started on win32 when the folder chooser is first shown, replaced after each use, ended when the server stops). (c) After 5 s with no answer, the toast also says "The window may be behind your browser. You can paste the path here instead." and focuses the path box.

### P5. Drag a chat from the side list into a pane
Only tabs start a drag: ChatTabs.tsx:45 calls `onDrag`, and `Panes.start` (Panes.tsx:65) is handed out only through `render` (Panes.tsx:31). Rail items (Rail.tsx:54) and search hits have no press handler. `split` and `move` (layout.ts:84-105) return the layout unchanged when the chat is in no pane (`paneOf` null), so a chat that is not open could not land anyway.
Fix: Panes exposes `start` through a ref the App passes to Rail and to the search list. `split` and `move` accept a chat that is not open (it becomes the new pane's tab, or a tab of the target pane). A chat open in another pane is moved there, never copied (the `openIn` rule, layout.ts:33). A press that moves less than `MOVED` is still a click (select).

### P6. Scroll bars
No rule styles the scroll bars anywhere (the only one is `scrollbar-width: none` at tabs.css:4). The side list shows the native Windows bar with its arrows.
Fix: one sheet, `scroll.css`, imported in main.tsx after tokens.css. `* { scrollbar-width: thin; scrollbar-color: var(--scroll) transparent }`, plus `::-webkit-scrollbar` rules (8 px, a rounded thumb, no buttons), the thumb in `--scroll` and on hover in `--scroll-hi`. New tokens `--scroll` and `--scroll-hi` in both themes in tokens.css (from `--line2` and `--t3`). The side list gets `scrollbar-gutter: stable` so the bar sits inside its edge.

### P7. "Model set to ..." before the first message
`applySwitch` always logs the note (session.ts:694). A new chat has no `engineSessionId` and no user `message` row.
Fix: before the first message, log the `settings` row (the picker needs it) but no note. A fallback switch (`o.words`) still says its words.

## 2. Tasks

House rules for every task: tests first, seen failing, run one file at a time with `/d/nodejs/node`; only the task's own tests. Plain words, no em dashes, W41 tokens only. Errors are shown, never swallowed. No default limits. New `no-kind-branch` allow list entries: run `E:/bench/allow-sync.py` and list the changed entries in the report. The lead re-runs it at merge, because two builders may touch the allow list. Every speed fix reports the time before and after on the owner's PC, with the probe from T1 (`scripts/probe-routes.mjs`, read-only: it reads `serve.lock` and times routes), or with the trace from T2.

### Wave 1 (5 in parallel)

**T1. The server stops blocking: state, palette, skill list**
| Files | |
|---|---|
| packages/server/src/engines.ts | `checkEnvFrom`: secrets and login files read once per call batch |
| packages/server/src/server.ts | state route; `list` cache; `skillsFor` cache |
| packages/server/src/skills.ts | `findSkills` cache keyed by root mtimes |
| scripts/probe-routes.mjs (new) | read-only timing of routes, plus "a cheap route while state runs" |
| packages/server/test/state-speed.test.ts (new) | |
Test first: a server with 100 chats and 6 providers. One `GET /api/state` reads the secrets file at most once (spy on `fs.readFileSync` for `secretsFile`); today it reads it hundreds of times. Two palette calls on a folder with 168 skill folders do one `readdirSync` per root; today they rescan. A skill added between the calls is seen (the mtime changes).
Steps: 1) run the server against a **copy** of `~/.reins` with `node --cpu-prof` and record the top 5 functions of `/api/state` in the report; 2) fix those, starting with `facts`; 3) cache `list(pr)` until the catalog refreshes or the mods change; 4) the skill cache.
Done when: on the owner's PC, `/api/state` is under 150 ms (from 848 to 3213), the 15 ms route sent during it is under 50 ms (from 3126), and palette is under 100 ms (from 557).

**T2. "yo" does not wait on memory; trace; no early model note**
| Files | |
|---|---|
| packages/server/src/session.ts | start recall at message time; await it where the text is built; `applySwitch` note rule |
| packages/server/src/memory.ts | chatter skip; `REINS_TRACE` marks |
| packages/server/src/memory-chatter.json (new) | the words that skip recall |
| packages/server/test/session-first-reply.test.ts (new) | |
Test first, with a fake engine and a fake memory backend: (1) an engine open that takes 2 s and a recall that takes 2 s: the reply starts after about 2 s, not 4 (fake clock). (2) "yo": `recall` and `pack` are never called, no memory row is logged, and the next message "fix the login test" gets the standing tier and recall. (3) "yo, why does the login test fail" still recalls. (4) A model change on a new chat logs a `settings` row and no note; after one message it logs the note. (5) Stop during the early recall sends nothing (same rule as session.ts:1342).
Steps: `REINS_TRACE=1` writes one stderr line per phase (`message`, `engine open`, `recall`, `prep`, `request sent`, `first byte`) with ms since the message; run it once on the owner's PC before the change and put the split in the report. Then start `withMemory` in `turnReply` before `ensureEngine`, keeping its abort in `memTurns`; the chatter skip in `beforeTurn`; the note rule in `applySwitch`.
Done when: the trace on the owner's PC shows "yo" reaching `request sent` under 1 s after `message` with a warm engine and under 3 s after a model switch (from 13.4 s or more); the report gives both traces.

**T3. The app shows what you did at once: your message, the switch, the recall line**
| Files | |
|---|---|
| packages/app/src/sending.ts (new) | pure: pending rows, which server row replaces which |
| packages/app/src/Chat.tsx | optimistic message; Auto-approve wanted value, "Saved.", error words |
| packages/app/src/FeedView.tsx | draws the pending row as a user message (dimmed, "Sending") |
| packages/app/src/rows/memory.tsx | recall row: one closed line, notes and buttons inside |
| packages/server/test/first-day-app.browser.test.ts (new) | |
Test first (Playwright, headless; the stream held with `page.route('**/api/stream*')`, which never answers): (1) type "yo" and press Send: "yo" is visible within 300 ms; today it is not. (2) Let the stream through: exactly one "yo" row, the server's. (3) A post that fails (500): the pending row goes, the error words show, and the text goes back to the box. (4) Click the switch: it is on within 100 ms with the stream held; today it stays off. (5) A failing settings post: the switch goes back off, and the error words show. (6) Two rows "yo" sent twice: two rows, never one or three. (7) The recall row is closed and reads "Memory: 9 notes".
Steps: a pending entry is `{ text, media, after: lastSeq, at }`. The first user `message` row with `seq > after` and the same text replaces it, in order. There is no time cap; it goes only when that row comes or the post fails. Drop the 10 s `sent` timer for that path.
Done when: tests pass. On the owner's PC the message shows within 100 ms of Send, while the stream is slow too (shown with a held stream in devtools).

**T4 (wave 2, see below).**

**T5. Drag a chat from the side list or a search hit into a pane**
| Files | |
|---|---|
| packages/app/src/layout.ts | `split`/`move` take a chat in no pane |
| packages/app/src/Panes.tsx | `start` exposed through a ref |
| packages/app/src/Rail.tsx | items start a drag on a left press |
| packages/app/src/App.tsx | passes the ref; the search list's hits get it too |
| packages/app/test/layout.test.ts (existing, add cases) and packages/server/test/split.browser.test.ts (add cases) | |
Test first: layout: `split(l, p, 'right', closedId)` gives a new pane with that chat; today it returns `l`. `move` of a chat open in pane A to pane B leaves it only in B. Browser: drag a side list row to the right edge of the pane: two panes, the chat in the new one, and the chat appears once in all panes. A short press on a row still just selects it. Drag a search hit into a pane centre: it opens there.
Done when: the tests pass, and the W45 tab drag tests still pass (split.browser.test.ts).

**T6. Thin themed scroll bars**
| Files | |
|---|---|
| packages/app/src/scroll.css (new) | |
| packages/app/src/tokens.css | `--scroll`, `--scroll-hi` in both themes |
| packages/app/src/main.tsx | import scroll.css |
| packages/server/test/scroll.browser.test.ts (new) | |
Test first: in dark and in light theme, the side list, the chat feed and the Settings body have `scrollbar-width: thin` and a `scrollbar-color` equal to the token values; today they are `auto`. The side list's `clientWidth` with a scroll bar stays inside its box (`scrollbar-gutter: stable`). tokens.test.ts still passes (no raw sizes or colours outside tokens.css).
Done when: the tests pass, plus one screenshot per theme of the side list in the report.

### Wave 2 (after wave 1 merges; 2 in parallel)

**T7. A short prompt for a plain reply**
| Files | |
|---|---|
| packages/server/src/loop/engine.ts | builds the request; reports its parts |
| packages/server/src/agent-tools.ts | which agent tools are fixed and which can be loaded |
| packages/server/src/mods/memory-knowl/mod.json, tools.json | Knowl tool descriptions, whether they are fixed |
| packages/server/src/session.ts (pins block only, openEngine 950-965) | the pinned web tools |
| packages/server/test/prompt-size.test.ts (new) | |
Test first: a chat on the default provider with memory on, 168 synthetic skills, `loader.webPinned` true and the owner's `AGENTS.md` size; a fake fetch records the request for "yo". The test prints the tokens per part (system, each tool) and fails above a budget written after step 1 (half of today's figure).
Steps: 1) measure and put the table in the report; 2) cut the biggest parts a plain reply does not need, for example tools that can be loaded instead of being fixed (`reins_find` already loads them), shorter descriptions, the pinned web tools loaded on first use; 3) keep one tool list for the whole chat (the cache rule at session.ts:940).
Done when: "yo" on the owner's PC uses half or fewer of 17,125 input tokens. The report gives the before and after table and the trace time from T2.

**T4. The folder picker in about a second, and a path box**
| Files | |
|---|---|
| packages/server/src/picker.ts | compiled helper cached; one warm process |
| packages/server/src/folders.ts (new) | async child folder listing |
| packages/server/src/server.ts | the route for folders; start the warm process when the chooser opens |
| packages/app/src/FrontDoor.tsx | path box, suggestions, Recent folders under it |
| packages/app/src/App.tsx | 5 s hint, focus the path box |
| packages/server/test/picker.test.ts (add cases), packages/server/test/folder-box.browser.test.ts (new) | |
Test first: picker: with a fake spawn, the second pick reuses the waiting process and sends one line; a cached DLL is loaded with `-Path` and nothing is compiled; a crashed warm process is replaced and the pick still works. Folders: a listing of a big folder awaits (it never blocks: a 15 ms route answers during it); a path that is not a folder says "That is not a folder." Browser: type `D:/cod` and `D:/coding` shows; Enter opens a chat there; Recent folders open with one click; the dialog toast turns into the hint after 5 s (fake timer).
Done when: on the owner's PC, from click to the dialog on screen is at most 1.2 s (from 3.3 s here and 1 to 3 minutes for him), shown by a `shown` line the script writes just before `Show()`; the path box opens a chat in under 300 ms.

## 3. Risks and the test that catches each

| Risk | Caught by |
|---|---|
| The optimistic row is drawn next to the server row (a duplicate) | T3 test 2: exactly one "yo" after the stream comes |
| The optimistic row never clears (a failed post, or text the server changed, such as a redacted key) | T3 test 3 (failed post). Also: a pending row whose text the server row does not match is replaced by the first user row after `after`; a test sends text with a saved key in it |
| Two quick sends of the same text join into one | T3 test 6 |
| The switch shows on while the server says off (failed save, or another chat or the CLI changed it) | T3 test 5; plus a case where a live `autoApprove:false` row from another chat arrives after the post: the switch shows off |
| Recall skipped when it mattered | T2 test 3 (chatter plus a question still recalls); the next real message gets the standing tier (test 2); `memory-chatter.json` holds only words with no task meaning, and the test reads the file and fails on any word longer than 8 letters |
| The early recall runs after a Stop, or its row lands after the reply | T2 test 5; the recall row is logged before `request sent` (trace order checked in the test) |
| A drop from the side list opens the chat twice | T5: after the drop, the id is in exactly one pane's tabs (layout test and browser test) |
| A click on a side list row turns into a drag | T5 browser: a press that moves less than 6 px only selects |
| A cache gives an old answer (a key added, a skill added, a mod installed) | T1: a key saved between two state calls shows on the second; a skill folder added shows on the next palette |
| The warm PowerShell is left running, or two dialogs open | T4: the process ends when the server stops (`stopAll` path); a second click while one dialog is open replaces it (server.ts:1351 rule kept) |
| The prompt cut takes away a tool the agent needs | T7: `reins_find` still finds and loads every tool that was removed from the fixed list (test loads each one) |
| Scroll styles break the hidden tab strip bar | T6: `.ctabs` keeps `scrollbar-width: none` |

## Lead fixes after the review (these win over the text above)

The review is docs/plan/w49-review.md. Owner decision after the plan was written (verbatim intent): "it should use its own reasoning to decide to call tools or not", "isnt that supposed to be agents decision?". So:

1. **No automatic memory recall by default, and no chatter skip.** Delete the chatter skip and `memory-chatter.json`; never guess from message length or words. `memory.turnTokens` defaults to 0 (settings.ts), so Reins does not look up memory before a message; the agent calls its memory tool when it decides to. The standing tier (`memory.alwaysTokens`) stays as it is. When a user turns per-message recall on (turnTokens > 0) it keeps today's behaviour; do NOT build the early-recall refactor (drop review items 3, 4, 5 with it). Make sure the memory tool's description tells the agent when to use it (past decisions, project facts, the person's preferences). Tests: with defaults, "yo" calls no `recall` and logs no memory row; with turnTokens > 0, recall still runs; the memory tool is in the tool list.
2. **(T2) Review 1, 2 and 9 as written:** `hostConfig` never waits on a starting Knowl (answers at once with the last list or none); `applySwitch` calls `warm()` after `dropEngine()`; T2 owns `loop/engine.ts` for the trace marks and the hostConfig wait, plus `mods/memory-knowl/index.ts`. Knowl is warmed at server start.
3. **(T3) Review 6, 7, 10 as written:** the pending row also clears on `card_queued` and on post OK plus turn end; add `Composer.tsx` with `onSend(body, media)`; first replay chat 6b2af661417a into `reduceAll`/`feed()` in a test and state the real cause before writing code.
4. **(T5) Review 8:** add `CommandBox.tsx`; the box closes when a drag starts.
5. **(T7)** No heuristics about "plain replies": the prompt is cut for every message (fixed vs loadable tools, shorter descriptions, web tools loaded on first use). The agent still sees how to find and load every tool.
6. **New T8 (wave 2): steer from the terminal.** `reins ask` / `reins run` with a terminal: a line typed while the agent works is sent as a steer (the same `steer` path the app and Discord use), Ctrl+C once stops the turn, twice exits. Files: `cli/ask.ts`, `cli/run.ts`, `cli-terminal.ts` and a new test with a fake stdin. No change when stdin is not a terminal.
7. **Test scope:** run only the tests your task touches, one file at a time. **allow.json** is the lead's; builders may run `E:/bench/allow-sync.py`.
