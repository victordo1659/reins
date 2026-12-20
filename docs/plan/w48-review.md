**Verdict: build after fixes.** The facts in the plan hold up: I checked about 40 file:line claims and they are right, apart from three wrong file paths (non-blocking 1). The design has holes in the safety rules, in what counts as cut, and in one wave 1 file table. Each needs a small, exact fix before builders start.

## BLOCKING

1. **"Stopped suddenly" can never be detected** (checked in code). The plan checks `serve.lock` for a dead pid "before `recover` (:2446)". By then `takeLock` (server.ts:2438-2445) has already replaced the stale lock with this process's pid. **Fix:** read the lock before `runningLock` at server.ts:2384, keep `sudden = file existed && its pid is dead`, and pass that on.

2. **An auto park kills playbook runs instead of pausing them** (checked in code). The stop card only pauses at the next step (run.ts:872-875), but `runServe` closes right after. `shutdown()` then finds no resume question yet and calls `run.stop()` (session.ts:3080-3082). That logs `run_stopped`, and `resume` refuses it (session.ts:1737). T4 (b) covers only a manual park. **Fix:** either park waits for each busy run's `run_paused` before close, or park passes `detach: true` to `shutdown` so it never stops a run. **Test:** auto park during a run with a hanging tool, close, restart, Resume goes on from the next step.

3. **Parked only blocks HTTP routes, but internal callers still start turns** (checked in code). These all call `s.message` directly:
   - `flushWakes` (server.ts:643) and `flushCaps` (server.ts:655), which fire on `onIdle` when park stops a turn;
   - the wave fix loop `fx.send` (parallel-wave.ts:216);
   - scheduler `startChat` (server.ts:2192);
   - channel mods such as Discord.

   **Fix:** one `deps.parked()` check in `withTurn` (session.ts:1974), which every path goes through. Resume of an item clears parked first. **Test:** park, then a pending wake or a channel message sends no request to the fake provider.

4. **Whether parked lasts across a restart is not defined** (from reading only). With Ctrl-C and Quit auto parking, every start could come up returning 409 until Unpark. **Fix:** parked lives in memory only, a fresh start is never parked, and `park.json` holds items only. Add a test.

5. **"Never repeat a write or shell command" rests on the model** (checked in code). Shell calls ask only when auto-approve is off. Scheduled jobs set `chatAuto` from `job.autoApprove` (server.ts:2186). `INTERRUPTED` exists only in the loop engine (loop/engine.ts:299); CLI engines resume with `--resume`. **Fix:** the resume turn runs with auto-approve off until `turn_ended` or `turn_failed`, then the old value comes back. **Test:** a chat with `chatAuto: true` resumes, the fake model sends the same Bash again, a question appears and the command did not run.

6. **A run the owner paused comes back as a Resume item** (checked in code). Stop on a busy run pauses it (run.ts:825), and recover turns any run that has not ended into `run_detached`, which becomes a Cut (recover.ts:31-35). The T3 test "stopped by hand" covers plain turns only. **Fix:** park's stop card uses a fixed marker text. A run whose last row is `run_paused {reason:'stop'}` without that marker gives no item. Add the test.

7. **A parallel run in phase `running` (the common case) gives no parallel item** (checked in code). recover.ts:80 only acts on setup, merging and gating. Its task chats would each give a separate `run` item, which skips `resumeParallel`'s `halted` reset and `wave.kick` (server.ts:1031). **Fix:** in T3, any cut in a chat listed in `store.listParallel()` tasks becomes one `parallel` item per run id, and T4 resumes it through `resumeParallel`. Add the test.

8. **No test really kills the server** (checked in code). T4 (d) writes a fake lock. **Fix:** add `test/park-kill.test.ts`:
   - spawn `node dist/cli.js serve` on a temp home with the fake provider;
   - start a turn with a hanging Bash;
   - kill it with `taskkill /F`, as background-shell.test.ts:249 already does;
   - restart and assert `how: 'sudden'`, exactly one item, and zero provider requests for 5s;
   - Resume, then check the request holds `INTERRUPTED`.

9. **The "one setting" does not control the desktop app** (checked in code). T2 sets `openAtLogin: atLogin || tray`. Since `desktop.tray` defaults to true (settings.ts:148), the desktop still starts at login when "Start Reins when I log in" is off. **Fix:** `openAtLogin = start.atLogin`. On the first desktop start where `start.atLogin` was never saved, save it once from `desktop.tray`. Test this in `test/desktop-tray.test.ts`.

10. **T2's file table cannot work** (checked in code). `cli/serve.ts` has no store: `serveOptions` (cli/serve.ts:12-29) only builds options, and the store opens in serve.ts:40, which is T1's file. **Fix:** T2 ships only `login.ts`, the desktop files and `RestoreSettings.tsx`. T4 calls `applyLogin` at start and on the PUT, both in server.ts. Note also that T2's checkbox returns 400 until T1's `RESTORE_KEYS` change is merged (server.ts:1817).

11. **A reused pid can stop Reins starting after a reboot** (checked in code). `runningLock` trusts any live pid (lock.ts:59-62), and lock.ts:19-20 already notes this limit. `runServe` then returns 1 (serve.ts:73). Start at login after a power loss makes this the main path. **Fix:** the lock stores the boot time (`Date.now() - os.uptime()*1000`), and a lock from another boot is stale. Add the test.

12. **Two pieces T5 needs are never built** (from reading only).
    - `GET /api/park` returns `missed`, but nothing produces it, and a catch-up fire looks like any other run (jobs.ts:6, :102-115). **Fix:** T4a marks the fired Run row `caughtUp: true` when it fired late, past its grace. T4 lists the runs since this boot that are `caughtUp` or `missed`.
    - T5 listens for a stream `park` event that T4 never sends. **Fix:** T4 sends it through `subs` (server.ts:669).

## Non-blocking

1. Wrong paths (checked in code):
   - `palette.ts` is `packages/server/src/palette.ts`.
   - `desktop-tray.test.ts` is at the repo root `test/`.
   - `cron-run.test.ts` does not exist; the watch tests are probably in `cron-server.test.ts` (from reading only).
2. "Saved." is written into the hint text. It should use the existing `saved` prop (RestoreSettings.tsx:34).
3. The Cut key is unclear. "Resumed keeps its state" contradicts "cut again comes back once". The key needs the seq of the row that marked the cut.
4. Rerunning a background command:
   - The command comes from the redacted log, so one that held a key would run `***`. Refuse it with words.
   - The rerun must go through the same approval and W47 rules check as the shell tool.
   - The card should show the command.
5. A manual park waits with no limit while a tool call is in flight, yet test (a) uses a hanging Bash. Either make (a) an auto park or add "Park now".
6. Ports on Windows:
   - Reserved ports (Hyper-V and WSL) fail with EACCES, not EADDRINUSE, so fall back on both.
   - The first start uses port 0, which lands in the 49152+ range that Windows hands out to other apps.
7. `wave.kick` at start (server.ts:2452) can send fix rounds, which are model calls with no click (parallel-wave.ts:216). This is not new, but it clashes with "nothing resumes by itself".
8. Guard tests:
   - T2, T4a and T5 should run `app/test/tokens.test.ts` and `app/test/plainWords.test.ts`.
   - "Resume per kind" should be a `Record<Cut['what'], fn>` map, so the no-kind-branch guard has nothing to flag.
9. Park must be safe to run twice: Electron's `session-end` POST is followed by the window `closed` event, which runs `runServe`'s stop. Add a test.
10. Write `park.json` right after `recover`, before the sessions open. Otherwise a crash in that gap loses items, because recover's `status idle` row hides them.
11. After a sleep park, the desktop should show the card on `powerMonitor 'resume'`.
12. A plain server started by `wscript` always shows "Stopped suddenly" after a shutdown. The plan already says this.

**Summary**
1. Code facts: true apart from three file paths.
2. Collisions: none within a wave, but T2 needs T1's files (B10).
3. "Stopped suddenly" can never be detected (B1).
4. An auto park kills runs instead of pausing them (B2).
5. Internal callers start turns while parked (B3), and parked across a restart is undefined (B4).
6. A resumed turn can repeat a shell command in auto-approve chats (B5).
7. A run the owner paused, and parallel runs in phase `running`, are handled wrong (B6, B7).
8. No test really kills the server (B8).
9. The login setting does not control the desktop, and a reused pid can block start (B9, B11).
10. Missed jobs and the stream `park` event are never built (B12).