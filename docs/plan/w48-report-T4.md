# W48 T4 report: Park and Resume on the server

Base: the WIP commit 60cd54a ("W48 T4 WIP ... untested"). I reviewed it against the plan and the lead fixes, kept most of it, and fixed what follows. Nothing is committed.

## Kept from the WIP (checked by tests)

- `mods/park/park.ts` (`createPark(host)`), `mods/park/mod.json` (`/park`, `open: park`), `palette.ts` (`OPENS` has `park`).
- server.ts wiring: `GET/POST /api/park`, `items/<key>`, `unpark`, `dismiss-all`, `login-plain`; 409 with "Reins is parked. Resume an item or press Unpark." while parked; `scheduler.stop()` on park, `start()` on Unpark; `park.boot()` after `recover` and before the chats open; the `park` stream event through the stream's subscribers; `applyLogin` at start and on the PUT of `start.atLogin`.
- session.ts: one `parkedAck()` check in `withTurn` (B3) plus the direct paths; a paused run does not go on while parked.
- B2: a busy run gets the park stop card (a pause) and park waits for its `run_paused`; it never calls `run.stop()`.
- B4: parked lives in memory only, a fresh start is never parked.
- B5: a resumed turn runs with auto-approve off until the chat is idle.
- serve.ts: on stop, `await host.park({ auto: true })`, then close.
- `cli/park.ts` (`reins park`).
- `test/park-kill.test.ts` (B8).

## Fixed or added

1. **A run waiting at its gate was stopped by a park.** The stop card answers a waiting gate question with stop, which ends the run. Now a run that waits only on a gate, budget, resume, switch or usd question (the kinds a server close detaches on) is at a safe point already: no stop card, no wait. It stays an item and resumes. `ParkChat` got `asks` (the kinds of the open questions); server.ts fills it from `s.open()`.
2. **A manual park waited forever on a turn whose tool call waits on its approval card.** The call never started, so it never ends. The manual wait now ends when the chat is not `running` (a `waiting` chat has nothing in flight), then the stop card goes.
3. **Re-cut keys (review non-blocking 3).** `run:` and `bg:` keys had no seq, so a run that was resumed and cut again merged into the old, already resumed item and never came back. One `cutKey` table in `park/cuts.ts` now gives every key, used by both park and recover: turn = last status row seq, run = the run's last `step_started` seq, bg = the `bg_started` seq, parallel = the run id.
4. **`openRun` in park.ts** now skips a run whose last row is `run_detached` (left by an older start), as recover does.
5. **`scheduled`** is true only while the job's run is still `running` or `needs-you`; an old scheduled chat the owner now talks in is a plain turn.
6. **A park's waits read a closed store after the server closed** (an unhandled "statement has been finalized" in the test run). `park.close()` now ends every wait; server close calls it before the store goes.

## Tests (each file run alone, `--pool=forks --maxWorkers=1`)

| File | Result |
|---|---|
| test/park-api.test.ts | 14 passed (5 new: gate run, manual park on a waiting turn, re-cut run item, B3 wake held until Unpark, B7 parallel item and its Resume) |
| test/park-close.test.ts (new) | 1 passed (failed first with "statement has been finalized") |
| test/cli-park.test.ts (new, (g)) | 2 passed |
| test/park-kill.test.ts (B8, after `npm run build`) | 1 passed |
| park-cuts 7, recover 13, background-recover 5, palette 19, kinds-w32 50, cron-server 34, serve 4, park-note 2, park-address 9, park-login 8, cli-registry 10, session-question 6, session-auto 31 | all passed |

The new tests for items 1, 2 and 3 failed before the fix (watched). The B3 wake test and the B7 test passed at once: the WIP already handled them, so they guard it now.

Typechecks `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the changed files: clean.

## Done differently, and open points

- `packages/core/test/no-kind-branch.test.ts` fails on new plain-word hits in the W48 files (`done`, `run`, `stop`, `now`, `cmd`, `gate`) and two stale lines (the old `recover.ts` run key and the old `session.ts` card line). I left `no-kind-branch.allow.json` alone as told; the lead syncs it (`E:/bench/allow-sync.py`).
- park.ts and park-api.test.ts came from the WIP with LF endings. `core.autocrlf` is true here, so git stores LF either way; new files are LF for the same reason.
