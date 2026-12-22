**Verdict: change before building.** The split is right: no file is shared inside the wave, and nothing opens a real window or moves the mouse. All 7 owner points are covered, but five spots would break an existing test or still leave something silent or false.

This was read-only: I could not re-run the PowerShell table, the token counts or the Node kill trials. The empty-catch count looks right (22 in the app, about the same total).

## BLOCKING

**1. False "Reins stopped" after a normal Ctrl-C (A3)**
- **Where:** `packages/server/src/serve.ts:42`, `cli-host.ts:151`, `cli/ask.ts:102,114`
- **What breaks:** `hostServer` also runs inside `reins ask`, `cron`, `key` and `mods`.
  - `ask` ends a repeated Ctrl-C with `process.exit(130)`, so the card would say "exit code 130".
  - `cron`, `key` and `mods` have no SIGINT handler, yet `cli-host.ts:100` tells the person to press Ctrl-C. The card would say "no reason was written".
- **Fix:** start the trace in `runServe`, after `hostServer` returns. The desktop app goes through `runServe` too. Add a test that an own-host command writes no `last-run.json`.

**2. The broken jobs file can still vanish without a word (C4)**
- **Where:** `packages/server/src/server.ts:736`, also `mods/scheduler/deliver.ts:34,65`
- **What breaks:** `jobsNow` calls `readJobs` too, and `readJobs` moves the file. Park uses it at boot and on every `/api/park`. If it reads first, the scheduler finds no file and has no words to show.
- **Fix:** keep the words inside `readJobs` (`jobs.ts:26-29`), in a map by folder, and let the API read them there. That stays in C's files. The test must read through `jobsNow` first, or it passes with the bug in place.

**3. Knowl dying during a call gives no row, and one test breaks (B3)**
- **Where:** `mods/memory-knowl/index.ts:649-655`, `mods/memory-knowl/client.ts:71-79`
- **What breaks:**
  - `callText` catches the death and returns it as normal text, so the `catch` in `callTool` never sees it. That is gap 2 itself.
  - "Slot is not ready" is too wide. A folder with no git repository has no slot, and `memory-knowl-tools.test.ts:194` wants text there, not a throw. The plan does not list that test.
- **Fix:** check the slot after `callText` returns as well as in the `catch`. Throw `down` only when its state is `error`. Test a death in the middle of a call.

**4. The real Knowl failure is hidden after "still starting" (B3)**
- **Where:** `packages/server/src/session.ts:609,615`
- **What breaks:** `toldPending` allows one note per chat. A slow start logs "Its tools come with your next message." If the start then fails, the real words are dropped and the false promise stays.
- **Fix:** remember the last text, and log when it changes.

**5. MCP: two rows for one death, and a test that hangs (B2)**
- **Where:** `mcp/pool.ts:224,335-349`, `mcp/client.ts:39`
- **What breaks:**
  - On close, the client rejects the call before it resolves `exited`. The call's `finally` therefore runs before `fail`, so "no call open" is already true. The person gets the W49 row and the new one.
  - "`call` first waits for a starting slot" breaks `mcp-cache.test.ts:76-89`, which wants "not available" at once from a server that hangs at start. The plan does not list that file.
- **Fix:** mark the slot as told in the `catch` at `pool.ts:340`, and skip `onDied` when it is marked. Wait only for a slot that restarts one that `ran`. Test exactly one row for a death under a call.

## NON-BLOCKING

- **Halted runs (B1):** `halted` stays true after Stop all, and `mergeRoute` (`server.ts:1388`) does not clear it. Stop all, then Merge, then a conflict would not reach the agent. Skip the message only for the "Stopped before the tasks started." end, and do not call that end "failed" in the row.
- **Row colour (2.3, C3):** 2.3 says every failure is a red `watch` row, but `host.note` (`server.ts:2426`) writes a plain `note`. Say that jobs use a note, or give B a host method for it.
- **Computer turned off (2.2):** with Windows Fast Startup, a shutdown may not reset the uptime, so `bootTime` can miss it. The card then says "no reason was written". That is still true, but the table promises more.
- **Shell limits (2.1):** add one to the comment. A top-level `return` skips the added line, so an older program's code can come out as the exit code.
- **Same 500, second place:** `server.ts:2520` also answers "Internal error." and loses the reason. `mods/README.md:533` documents the old words. Give both to B.
- **Tests that pass today:** "one that dies at start is not retried each turn" is already `mcp-pool.test.ts:127`. "A wrong note id gives no row" and "Ctrl-C gives nothing" are also true now. Keep them as guards, not as tests that fail first.
- **First start after the update:** there is no `last-run.json` yet, so a stale lock alone gives no `stopped`. The `/api/park` test must write that file.

**Can be left out**
- **Loading an MCP tool by its bare name (C6):** the new row already says to put the prefix in front. With bare names, a skill of the same name wins at `finder.ts:331` and the wrong item loads. The 950 tokens are saved either way.