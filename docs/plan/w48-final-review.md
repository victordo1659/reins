**Verdict: fix before merge.** The core holds up. Every turn starter in `session.ts` checks the parked state, the kill test really kills, park pauses runs and never stops them, the desktop tests don't drive the real desktop, and the card and note row are wired in. But six gaps break owner asks or the rules. Each has a small fix.

I reviewed by reading the code only. My tools here can't run git, tests or a build, and can't write the plan file, so I didn't run the diff or any test, and the review is printed here instead.

## Checked and OK
- **Every turn starter honours parked.** `parkedAck()` runs in `runFile` (session.ts:1717), `resume` (:1758), `compress` (:1948), `template` (:2028), `withTurn` (:2002, which covers message, tagged and `runPrompt`), the idle card (:2975) and auto-resume (:491). In server.ts it guards `flushWakes`/`flushCaps` (:671, :683) and the planner (:1002).
- **The kill test kills.** `taskkill /PID /F /T` on a spawned `dist/cli.js serve` (park-kill.test.ts:25).
- **Park pauses runs.** It waits for each `run_paused` (park.ts:141-145). A run waiting at a gate is not stopped (park.ts:50-51, test at :206). The stop card interrupts the turn in flight (core run.ts:839), so a hanging tool doesn't stall it.
- **Parallel runs give one item** (`parallel:<id>`, de-duplicated in both park and recover).
- **Desktop:** `parkNow` is tested with a fake fetch, and it is not wired in `--smoke`.
- **App:** the card mounts above `Panes` (App.tsx:342), and the note row's Resume reads the shared park state.

## BLOCKING

1. **A wake can start a model turn in a cut chat with no ask** (server.ts:669-690, :725; park.ts:207).
   - A wake that was waiting while parked goes out on Unpark, or when any *other* item is resumed, because `act` calls `unpark()`.
   - The cut chat then runs a turn with no resume text and its old auto-approve, so it can repeat the cut call. The test "B3: a wake ... goes out on Unpark" pins this.
   - **Fix:** `flushWakes`/`flushCaps` skip a chat while `park.cut(id)` is true. After that item's Resume or Dismiss in `act`, call `flushWakes(id)`/`flushCaps(id)`.

2. **No SIGHUP, so closing the console window or logging out on macOS is a sudden stop, not a park** (cli/serve.ts:54-57).
   - The plan (§1) and T2 asked for it. Review B10 moved T2 off `cli/serve.ts`, and T4 never added it.
   - **Fix:** add `process.once('SIGHUP', () => resolve())`.

3. **A parallel run that is resumed and cut again never comes back** (park/cuts.ts:34).
   - `cutKey.parallel` has no seq. `mergeCuts` keeps the old item marked resumed and drops the new cut. That is the exact bug the "one cutKey table" fix claims to close.
   - **Fix:** key it `parallel:<id>:<n>`, where `n` is a resume count kept on the parallel record (`patchParallel` in `host.resumeParallel`). Park and recover both read that record. Add a re-cut test like the run one (park-api.test.ts:228).

4. **A parallel Resume that does nothing is marked resumed** (server.ts:747-752).
   - `resumeParallel` answers 200 even when every task result is `nothing`. That is the usual result for a run recover marked `interrupted` in merging or gating (recover.ts:103-106). The item disappears and nothing happened.
   - **Fix:** in the host's `resumeParallel`, return 409 with words such as "Nothing in this parallel run could resume. Open it to merge or check it again." when no task result is `resumed`.

5. **After a restart, a parallel Resume stops at a second resume question in each task** (server.ts:1159-1162).
   - `s.resume(rid)` restores the run at its park pause, which asks again (server.ts:733 says so). `resumeRun` answers it (:734-742), but `resumeParallel` doesn't. With auto-approve off, the owner has to click Resume again in every task chat. Test B7 never restarts, so it misses this.
   - **Fix:** in park's `resumeParallel` host, resume each task's detached run through the same `resumeRun` path. Add a restart variant of the B7 test.

6. **The desktop auto park on Windows shutdown probably never lands, and nothing checks it** (desktop/main.mjs:165-168, tray.mjs:67-71).
   - `session-end` sends a fire-and-forget HTTP POST to the server in the same process, then returns at once. Windows can end the process right after that handler returns, before the request is handled. It would then read as "Stopped suddenly". Nothing is lost, but runs are cut mid-step instead of paused.
   - **Fix:** park in-process and synchronously. `park()` writes the notes and `park.json` without waiting. Pass a `park` hook out of `main()` (or through the `open` callback) and call it in the handler.
   - Then check once by hand: shut down Windows with a run going, and the next start should show "Parked".

## NON-BLOCKING
1. **park-kill.test.ts:49:** `it.skipIf(!dist)` passes green with no build. Fail with words instead. It also skips the review B8 steps "Resume, then the request holds INTERRUPTED" and the 5 s quiet check (it waits only 1 s).
2. **server.ts:2630:** the login item set at start ignores its result, so a `reg add` failure is silent. Print the `note`.
3. **tray.mjs:71:** a failed tray "Park" click is swallowed. Ignoring failures is fine for the auto park. A manual click should show a notification.
4. **Work can run while parked.** Answering a run's resume question in the chat (`answer`, server.ts:313) or `/api/parallel/<id>/resume` (:1998) resumes work while Reins stays parked, and the item stays open. Either clear the matching item or answer 409.
5. **park.ts:207:** `act` unparks before the resume. If the resume fails (busy), Reins is left unparked with nothing resumed.
6. **park.ts:197-198:** resuming a run or parallel run after a sudden kill is not under `askAll`. A step that was cut can repeat a shell call with auto-approve on. Apply `autoOff` for `how: 'sudden'`.
7. **ResumeCard.tsx:43, App.tsx:342:** the missed-jobs list has no Dismiss, so the card stays until the next start.
8. **Sleep (main.mjs:167):** Reins stays parked after waking, and the scheduler waits for a click. On `powerMonitor 'resume'`, unpark if the sleep was what parked it, or say so on the card.
9. **serve.ts:93:** Ctrl-C prints nothing while the park waits. Add "Parking. Press Ctrl-C again to stop now."
10. **main.mjs:36:** `seedLogin` runs whenever `atLogin !== true` and the marker file is missing, so it would overwrite a `false` the owner saved. This holds if `/api/restore/settings` returns defaults (tray.mjs:23), which I haven't checked.
11. **session.ts:2972-2973:** park's stop card goes through `card()`. In a chat whose newest note names a parallel run, that calls `stopRun` on the whole run (server.ts:1187-1190): the job is halted and its tasks get stop cards with no park marker. Park should call the stop route directly.
12. **server.ts:2635:** `wave.kick` at start still sends fix rounds with no click (review non-blocking 7 is still open).
13. **Deviation:** a background Resume sends a resume turn instead of rerunning the command. It is safer and goes through approval. Note it in the report.