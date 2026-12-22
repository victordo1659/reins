# W58 "Nothing fails silently": plan

Branch feat/w58-silent from main 0b2f2f05. File and line facts were read at 24b89efa (same code). No code was changed. Built after W57 is merged, so line numbers in the shared files will move: find the named function, not the number. I could not read the W57 plan; its file list comes from the brief.

## 1. The gaps today

| # | Gap | State | Where |
|---|---|---|---|
| 1 | PowerShell reports exit 0 for a program that failed | **open**, foreground and background: both run `BOOTSTRAP` | loop/shell.ts:132-135; background.ts:118-122 |
| 2 | Knowl dies in a session | **half fixed**. It starts again at the next use (waits 1 s, then 5 s; the third failure in 10 minutes needs Restart). The agent gets "Memory stopped while answering." as if it were a normal answer. The person gets no row. A Knowl that failed to start is called "still starting" | memory-knowl/index.ts:311-337, 425-439, 633, 645-656; session.ts:2774 |
| 3 | MCP server dies while idle | **open**. No row, no restart until a chat opens, its tools leave the list, and Mods says "Failed to start". Death under a call is already told to both (W49) | mcp/pool.ts:144-154, 224, 266-273; server.ts:534 |
| 4a | Scheduled job fails | Listed in the Inbox and on Schedule. **Open:** nothing in the chat that made the job, and the job does not store that chat | scheduler/jobs.ts:7-13; deliver.ts (`via: 'app'`); tool.ts |
| 4b | The jobs file is broken | **open and worse**: `readJobs` moves the file away and returns words, and index.ts:20 drops them. All jobs vanish with no word | scheduler/index.ts:20; jobs.ts:27-30 |
| 4c | Parallel run ends | **open**. Only a copy the fix loop gave up on writes to the owner chat. A failed setup, conflict or gate changes the board only | server.ts:599-618, 626-631; parallel-run.ts:274-368 |
| 4d | Playbook run fails | **fixed**: it runs in the same chat, so its rows are there. **One hole:** when the reply fails or is stopped, the playbook the agent promised is dropped with no word | session.ts:1963-1971, 2993-2999 |
| 4e | Helper fails | Background: fixed (W49). **Open:** the note says "Helper 2 (x) **done**" also for one that failed | session.ts:2931-2942 |
| 5 | The server stops with no trace | **open**, see section 2.2 | serve.ts; cli.ts:95-101; park.ts:251-258; ResumeCard.tsx:19; App.tsx:350 |
| 6 | Swallowed errors | 8 empty catches worth a word, plus 3 that lose the reason, see section 2.4 | |
| 7 | Prompt size | see section 2.5 | |

## 2. Decisions

### 2.1 Shell exit code

New `BOOTSTRAP` end (replaces shell.ts:135; the two lines before it stay):

```ts
  "$s=$r.ReadToEnd();try{$sb=[scriptblock]::Create($s+[char]10+';$global:ReinsOk=$?')}catch{$sb=[scriptblock]::Create($s)};if(!$sb){exit 1};" +
  "$Error.Clear();$global:LASTEXITCODE=0;& $sb;$c=$LASTEXITCODE;if($ReinsOk -or ($c -eq -1 -and $s -match 'select.* -f')){exit 0};if($c){exit $c};" +
  "$e=$Error[0];if($ReinsOk -eq $false -and $e -and $e.FullyQualifiedErrorId -notlike 'NativeCommandError*' -and $e.InvocationInfo.Line -notmatch 'SilentlyContinue|-ea 0'){exit 1};exit 0";
```

The rule: **the last statement decides.** It worked: 0. It failed: the program's code, else 1 for a cmdlet error. Run on real Windows PowerShell 5.1, about 60 cases:

| Command | Today | New |
|---|---|---|
| program exits 3 (also in `if`, `foreach`, `$x = ...`, `> file`, after `cd`, or with a comment after it) | 0 | **3** |
| program exits 3, then a cmdlet that works | 0 | 0 |
| program exits 3 `\| Out-Null` or `\| Select-Object` | 0 | **3** |
| program exits 3 `\|` program exits 0 | 0 | 0 |
| program exits 0 but writes to stderr, with `2>&1` | 0 | 0 |
| endless program `\| Select-Object -First 1` (PowerShell stops it, code -1) | 0 | 0 |
| last cmdlet fails (`Get-Content nope`), or no such command | 0 | **1** |
| the same with `-ErrorAction SilentlyContinue` or `-ea 0` | 0 | 0 |
| `Write-Error x` last, or a cmdlet error with more after it | 0 | 0 |
| `script.ps1` with its own `exit 7`, last | 0 | **7** |
| `exit 5`, `...; exit 0`, `exit $LASTEXITCODE` | 5, 0, 3 | the same |
| `throw`; text that does not parse | 1 | 1, same words |
| `param(...)`, `end {...}`, `using ...` as the whole command, program exits 3 | 0 | **3** |

Why not just `exit $LASTEXITCODE`: tried. It calls `program fails; cmdlet works` a failure, and it turns a parse error into exit 0.

Still 0 after this (known limits, written in the comment): a failing program inside `& { }`, a function or `try/finally`, and `Start-Process`. New non-zero codes that are not failures: `findstr` with no match (1) and `robocopy` (1 to 7 when it copied). The agent sees the code and the output, as in cmd and bash.

The chip, `endOf` (runningHere.ts:48) and the wake text need no change. The Inbox (inboxRows.ts:17) and the chat row (bg_ended.tsx) must also count a non-zero exit as failed.

### 2.2 The server leaves a trace

What can kill it, and what can be written (tried with small scripts on Node 24.15):

| Cause | Can it write? | Shown as |
|---|---|---|
| Uncaught error, unhandled rejection | yes: `uncaughtExceptionMonitor` sees both and changes nothing else | `an error: <message>` |
| **The parent process ends and stderr was its pipe** | the next stderr line is an uncaught `EPIPE`, exit 1. cli.ts:96 guards stdout only. **A real bug: fix it** (with the guard the process lives on) | no longer a stop |
| Console window closed (SIGHUP), kill (SIGTERM), Ctrl-Break | yes, in the signal handler | `the console window was closed`, `it was told to stop`, `Ctrl-Break` |
| `process.exit` in code | yes, `exit` event | `exit code N` |
| Out of memory | no JS runs. The last heartbeat has the heap size | `no reason was written. Memory was nearly full (3.9 of 4.1 GB)` |
| Computer off or restarted | no. The boot time is later than the last heartbeat | `the computer was turned off or restarted` |
| Task Manager, taskkill, the parent's job object | no | `no reason was written` |
| Ctrl-C, Quit | yes, log only | nothing: the person asked for it |

- `<home>/last-run.json`: `{ pid, start, alive, heapMb, limitMb, end?: { at, why, asked } }`, written at start, every 30 s and at the end. `<home>/server.log`: one line per start, stop and server error.
- **Not Node's own fatal report.** I tried `process.report.excludeEnv = true`: the out-of-memory report still held an environment secret in plain text.
- No service and no watchdog: nothing found needs one.
- The person sees it on the Resume card that is already there: `Reins stopped at 17:12: the console window was closed.` With no reason: `Reins stopped at about 17:12: no reason was written.` Today that card shows the time of the **new start**, and nothing at all when no chat was cut.
- What happened on 2026-12-22 cannot be proven. The EPIPE bug fits "no chat running, nothing in a log", but so does a kill from outside.

### 2.3 Words for the chat rows

All use rows that exist: `watch` (red) for a failure, `note` for the rest.

| When | Person sees | Agent gets |
|---|---|---|
| MCP server dies idle | in each open chat of that folder that used it: `MCP server X stopped. Its last line was: ... Reins starts it again with the next message.` | on its next call, in front of the result: `[Reins: MCP server X had stopped and was started again. What it held in memory is gone.]` |
| Memory call fails because Knowl is down | `Memory failed. <words>` | the same words |
| Knowl failed to start | its real words, not "still starting" | same as today |
| Parallel run fails | `The parallel run "T" failed. <first line of its words>` | the same as a message, once idle, through `pendingCaps`. Not when the person stopped it |
| Parallel run done | `The parallel run "T" is done: 3 merged.` plus ` Not merged: a, b.` | nothing (no cost) |
| Scheduled job failed, stopped, skipped or missed | in the chat that made it: `The scheduled job "N" failed: <why>.` A streak is told once, as today | `reins_cron list` also shows the why |
| Playbook dropped | `The playbook "P" did not start, because the reply failed.` (or `was stopped.`) | nothing |
| Helper failed | `Helper 2 (x) did not finish: <why>.` | same as today ("Not finished: ...") |

### 2.4 Swallowed errors

I listed about 253 empty catches (231 in server/src, 22 in app/src) and read each with its comment, without tracing every one. **About 245 are harmless** (closing, caches, polls, storage off), including all 22 in the app. Worth a word:

| Where | What is lost | Words |
|---|---|---|
| session.ts:613 and memory.ts:529 | the memory tools are missing | `Memory failed. <why>`, once per chat |
| session.ts:2968 | the answers of background helpers | the item ends as failed: `the answers could not be saved: <why>` |
| background.ts:83, 90 | output, while the agent is still given the path | note, once per item: `The output of background b3 could not be saved: <why>`; the wake text says `Full output: <path> (not complete)` |
| scheduler/run.ts:127 | a tick that throws each time: no job ever runs | on Schedule: `Jobs are not running: <why>` |
| secrets.ts:45 | a broken key file reads as "no keys", and **the next save overwrites it** | keep it as `secrets.json.bad-<time>` before the save, plus a server.log line |
| discord/bridge.ts:446 (from :475) | a message sent in Discord | posted there: `Reins could not take this message. Send it again.` |
| discord/outbound.ts:132 | a file for Discord | posted there: `The file <name> could not be sent.` |
| server.ts:2347-2352 (reason lost) | why a request failed | server.log; the answer becomes `Internal error. The reason is in server.log in the Reins home folder.` |
| server.ts:2726-2730 (reason lost) | why a chat channel did not start | on its Mods row: `The chat channel did not start: <why>.` |
| store.ts:485 (stderr only) | chat history on a full disk | red row, once per server run: `This chat's history cannot be saved. The work goes on, but these rows will be gone after a restart.` |

### 2.5 Prompt size

`prompt-size.test.ts` in a temp home, chars/4, total **8,901**:

| Part | Tokens |
|---|---|
| AGENTS.md (8 KB fixture) | 2,093 |
| USER.md (3.6 KB fixture) | 905 |
| 13 fixed tools | 2,751 (Grep 368, reins_helpers 330, reins_skill 286, shell 259, Edit 238, ...) |
| 3 Knowl tools and their guidance | 522 + 342 |
| Installed names (168 skills) and the rule | 798 |
| Reins guidance (5 files) | about 870 |
| Work rules, first line, card note | 563 |

At the owner's size (336 skills, about 250 MCP tools, the numbers noted in finder.ts; names made up) the names add 825 + 2,025, so about **11,750**. The other 5,000 or so are not explained: the owner's real files were not read, and a provider's count is not chars/4 (names and paths cost more).

| Cut | Saves | Loses |
|---|---|---|
| **MCP names by server, prefix written once:** `mcp__blender__: add_marker, ...` | **about 950** (2,025 to 1,072 at 250 tools) | nothing: the full name is prefix plus name, and a bare name loads too |
| **Tool names in the first line** (`You have these tools: ...`): the tool list has them | **48** | nothing |
| Doubled sentences in 30-parallel, 50-memory, 40-save | 64, 35, 7 | tests pin some of them. **Not worth it** |

So about 1,000 tokens go without loss. More would need fewer names, which goes against the owner's W52 choice.

## 3. Tasks

**Lead first, one commit** (all three builders import it): new `packages/server/src/server-log.ts` with `logLine(dir: string, text: string): void`. It appends `<ISO time> <text>` to `<dir>/server.log`, never throws, and at 1 MB renames the file to `server.log.old` first. The caller redacts. Test: `server-log.test.ts` (writes, rolls over, a folder that is missing does not throw).

Then one wave, three builders, no shared files.

### Builder A: the server's trace

**Files:** new server/src/last-run.ts, serve.ts, cli.ts, cli/serve.ts, mods/park/park.ts; app/src/api.ts, ResumeCard.tsx, App.tsx (one line). Tests: new last-run.test.ts, serve-signal, cli-cron, park-api, app resume-card.

**Change**
1. cli.ts:96: also `ignoreEpipe(process.stderr)`.
2. last-run.ts: `startTrace(dir, { proc, now, redact })` returns `{ end(why, asked), stop() }`. It writes the start, beats every 30 s (`unref`), and listens to `uncaughtExceptionMonitor` and `exit`. The first reason wins, but an error replaces an asked stop. A beat after an **error** end removes that end: Electron shows its own box and lives on. `readStop(dir)` gives `{ at, words, about } | undefined` from the table in 2.2, using `bootTime` of lock.ts.
3. `hostServer`: start the trace only **after** `startServer` worked, so a second start never overwrites the file of the running one, and `park.boot` still reads the old one. `close()` ends it as asked.
4. `signalStop` resolves with the reason and also takes `SIGBREAK`; `stop` becomes `Promise<string | void>`. The reason must be written **in the handler**, before park: Windows gives about 10 s. SIGINT and no reason count as asked.
5. `park.boot`: keep `readStop(host.dir)` in memory and use its time for `at` when sudden. `view()` adds `stopped?: { at, words, about }`. `dismissAll` clears it. No server.ts change.
6. `ParkView` gets `stopped`. The card shows its line as the title, with Dismiss all, also with no items; the date is added when it is not today. App.tsx:350 (`withCard`) must also test `parked.stopped`.

**Tests that fail first:** an uncaught error and a rejection each leave their message (key hidden); no end gives "no reason was written" with the last heartbeat; a nearly full heap and a later boot time give their words; Ctrl-C gives nothing; a second start on a live home leaves the file alone; a child process whose parent closed the pipe lives after a stderr write; a stale lock with **no** cut chat gives `stopped` in `/api/park`; the card draws with only `stopped`.

**Done:** those tests, park-kill and park-address pass; typecheck (root and app).

### Builder B: chats hear about their work

**Files:** server/src/session.ts, server.ts, background.ts, memory.ts, mcp/pool.ts, mods/memory-knowl/index.ts. Tests: session-helpers, helpers-background, background-shell, background-wake, mcp-pool, mcp-routes, memory-knowl-backend, memory-service, parallel tests, server.test.

**Change**
1. **Parallel:** in `runDeps.save` (server.ts:600), after the patch, a phase of `done` or `failed` calls `parallelEnded(id)`. It writes the row of 2.3 in the owner chat. A failure also goes to `pendingCaps` and `flushCaps`, but not for a halted run. This one place covers every end, `startJob` too. `interrupted` stays with the Resume card.
2. **MCP:** a slot remembers `ran` once ready.
   - `ensure` also starts a failed slot again when it `ran`; the new slot must get ready before it counts as `ran`, so a server that cannot start is not tried each turn.
   - `fail` keeps the tool cache when it `ran`.
   - `call` first waits for a starting slot of that server.
   - New dep `onDied(cwd, id, words)`, only with no call open and not for `url` servers (a session that ends is normal there).
   - server.ts writes the row in open chats of that folder whose `engine` rows hold `mcp__<id>__`.
   - `modStatus`: `Stopped: <why>` or `Failed to start: <why>`.
3. **Memory:** knowl `callTool` throws an error marked `down` when its slot is not ready after the failure; any other error stays text. memory.ts passes `down` on, `callBackend` logs the row and returns the words. index.ts:313 says "Memory stopped."; :633 gives the slot's words when its state is `error`. `hostConfig` failures become the `pending` note.
4. **Helpers and playbook:** the words of 2.3 at session.ts:2941, and in `startPlain` when `after` is dropped.
5. **From 2.4:** session.ts:2968, background.ts:83 and 90, server.ts:2347 and 2726, and the full disk row (`store.droppedLogs()`, checked in `onRow`).

**Tests that fail first:** a gate that fails and a setup that throws each give one red row and one message in the owner chat, a stopped run gives a row and no message, done gives one note; an MCP server that exits idle gives one row in the chat that used it, none in the others, and the next call works with the line in front; one that dies at start is not retried each turn; a down Knowl gives a row and the words, a wrong note id gives no row; a failed helper's note has no "done"; a stopped reply with a playbook waiting says so; a log file that cannot be written gives one note.

**To update:** mcp-routes:116, server.test:129 (words). **Done:** the touched test files pass; typecheck.

### Builder C: exit codes, jobs, prompt

**Files:** server/src/loop/shell.ts, loop/system.ts, finder.ts, secrets.ts, mods/scheduler/{jobs,api,tool,run,deliver,index}.ts, mods/discord/{bridge,outbound}.ts; app/src/inboxRows.ts, rows/bg_ended.tsx, SchedulePage.tsx. Tests: loop-shell, background-chip.browser, scheduler tests, finder, prompt-size, loop-approvals, secrets, app inbox-rows.

**Change**
1. **Shell:** the text of 2.1 and a new comment. It must stay ASCII with no `"` in it (loop-shell.test.ts:175).
2. **Inbox and row:** failed when `failed`, or when `exit` is there and not 0. `ended, exit 0` stays.
3. **Jobs:** `Job.from?: string`, set in `save` from `CronReq.from`, which only the tool fills from `ctx.sessionId` (never from the body; an update keeps the old one). In `deliver`, right after the streak check: the note of 2.3 by `host.note(job.from, ...)`, unless `from` is the run's own chat. `lineOf` shows the why.
4. **Schedule page:** the words of `readJobs` and of a failed tick are kept in memory, go to `logLine` once, and come back as `problem` in `GET /api/cron`. The page shows it as its error line. A good tick clears the tick's words only.
5. **Secrets and Discord:** as in 2.4.
6. **Prompt:** `namesBlock` groups items that have a `server` (not by kind) when the name starts with `mcp__<server>__`; the row starts `MCP tools (put the prefix in front of the name):`. `resolve` also takes a bare name of a `server` item; two hits give the words of today. system.ts drops the list of tool names.

**Tests that fail first:** the table of 2.1 as `it.each` (Windows only); a background command that exits 3 ends with `exit 3`; exit 3 in the Inbox is failed; a job made by the agent that fails leaves one note in its chat, a second failure in a row none; a broken jobs.json gives `problem`; a broken secrets file is still there after `setKey`; 250 MCP names take under 1,150 tokens, every one still loads by full name, and by bare name when only one server has it.

**To update:** loop-shell:245-251 (`exit 7`), background-chip.browser:29 (drop `; exit $LASTEXITCODE`), loop-approvals:624, `BUDGET` 8941 to 8893. **Done:** the touched test files pass; typecheck.

### After the wave (lead)

Merge A, B, C. Run the touched tests, `no-kind-branch.test.ts`, then typecheck, then build, never together. Browser tests headless only. No live check on the owner's server or home.

## 4. Shared with W57

| File | Ours | W57 |
|---|---|---|
| session.ts | helpers, `startPlain`, `callBackend`, `hostTools` (B) | yes |
| server.ts | `runDeps`, mcp seam, `modStatus`, 500s, channels, `onRow` (B) | message action, pins |
| App.tsx | one condition (A) | yes |

Not touched by us: loop/engine.ts, loop/store.ts, FeedView, RunLine, Chat, Composer.

## 5. Open choices

| Choice | Pick | Other way |
|---|---|---|
| A cmdlet error in the last statement | exit 1: it did not work | 0 as today |
| Wake the agent when a parallel run fails | yes, once (it costs one reply) | row only |
| Wake it when the run is done | no, a row is enough | wake |
| A dead MCP server | start again with the next message and say so | only say so, the person restarts it |
| Which chats get the MCP row | only those that used it | every open chat in the folder |
| Failed job made on the Schedule page | Inbox and Schedule only: no chat made it | a new chat |
| Show Ctrl-C and Quit at the next start | no, log only | always show |
| Broken key file | keep the file and log it; the provider row already asks for a key | also a line on the start card |
| Doubled guidance sentences | leave them (106 tokens in all) | cut them and change the tests |


---

## Lead fixes after the review (these win over everything above)

The whole review is in docs/plan/w58-review.md. Read the points of your builder there.

**A (server's trace)**
1. Start the trace in `runServe`, after `hostServer` returns, not in `hostServer`: `reins ask`, `cron`, `key` and `mods` host a server too and must leave no `last-run.json`. Test: an own-host command writes no such file.
2. The first start after the update has no `last-run.json`: a stale lock alone gives no `stopped`. The `/api/park` test writes the file itself.
3. Windows Fast Startup can keep the uptime over a shutdown. The words then are "no reason was written". Say so in the comment, no more code.
4. "Ctrl-C gives nothing" is a guard, not a test that must fail first.

**B (chats hear about their work)**
1. Knowl: `callText` returns a death as normal text, so check the slot after it returns as well as in the `catch`. Throw `down` only when the slot's state is `error`. A folder with no git repository has no slot and keeps its text (`memory-knowl-tools.test.ts:194`). Test a death in the middle of a call.
2. `toldPending` (`session.ts:609`) remembers the last text and logs again when it changes, so the real failure follows "still starting".
3. MCP: mark the slot as told in the `catch` at `pool.ts:340`; `onDied` is skipped when it is marked. Test: exactly one row for a death under a call. `call` waits only for a slot that restarts one that `ran` (`mcp-cache.test.ts:76-89` must stay as it is).
4. Parallel: skip the agent's message only for the end "Stopped before the tasks started.", and do not call that end "failed" in the row. A conflict after Stop all and then Merge must reach the agent. Test.
5. Give jobs a host method that writes a red `watch` row, beside `host.note`. C uses it: `host.watch(sessionId, text)`. To keep the files apart, the LEAD adds this method and its type before the wave.
6. `server.ts:2520` also answers "Internal error." and loses the reason: the same fix. `mods/README.md:533` gets the new words.

**C (exit codes, jobs, prompt)**
1. The words of a broken jobs file are kept inside `readJobs` (`jobs.ts`), in a map by folder, and the API reads them there, because `jobsNow` (`server.ts:736`) may read first. The test reads through `jobsNow` first.
2. A failed job writes with `host.watch` (see B5).
3. Shell comment: also name the limit that a top-level `return` skips the added line.
4. Left out: loading an MCP tool by its bare name. The row says to put the prefix in front. Test: every one of 250 names still loads by its full name, and the row names the prefix once per server.
5. `robocopy` and `findstr` codes are shown as they are. The Inbox and the chat row say "ended, exit 1", in the failed colour.

**All:** W57 is merged before you start: find functions by name, not by line. Leave `no-kind-branch.allow.json` to the lead: put the exact lines in the report.
