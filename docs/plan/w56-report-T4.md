# W56 T4 report: results of background work reach a running turn (B5)

## What changed
- `packages/server/src/server.ts`: new `endedWork(id)`. It takes the chat's waiting wake, writes the row `Background b1 ended. Its result went to the agent in this turn.` and returns the redacted wake text. It returns nothing while closing, parked, or with an open park item. `flushWakes` and `endedWork` build the text with one function, `wakeWords`. `endedWork` is passed in `deps`.
- `packages/server/src/session.ts`: `SessionDeps.endedWork`, and `hostNotes` at the engine open: not on the final answer, not inside a run.
- No engine edit. It holds for shell jobs and helpers (same queue). A batch cut by Stop never asks for notes, so the wake stays queued.
- `packages/server/test/background-wake.test.ts`: two tests (one job, two jobs).

## Tests
Seen failing first: both new tests, before the source change (a wake message still came: 1, expected 0).

| File | Result |
|---|---|
| background-wake | 12/12 passed in one run with the 10 s wait raised for that run only (see below) |
| helpers-background | 8/8 |
| ask-wake | 2/2 |
| loop-host-notes | 2/2 (second run) |
| park-api | 20 tests, each passed at least once: 15 in the full run, the other 5 in filtered reruns. No single clean full run |
| no-kind-branch (guard) | 30 tests over two projects, 29 passed. The one miss was a 30 s timeout in `core`; the same whole-tree scan passed in `core-copy` |

Both typechecks and eslint on the three changed files are clean.

**Timeouts.** The machine was heavily loaded (CPU up to 100%, other builds running). With the normal 10 s `until` wait, no full run of background-wake was clean: 2 to 10 tests timed out, and which ones changed from run to run. For one diagnostic run I raised the default in `test/helpers.ts` to 90 s (plus longer test and hook timeouts), got 12/12, and put it back. That file has no diff. The lead should rerun background-wake on a quiet machine (park-api has since passed, see the second pass).

## Second pass (rerun on the finished change)
The code and the report above were already in the worktree. The red run before the source change is from that first pass and was not repeated.

| Check | Result |
|---|---|
| background-wake, normal 10 s wait | still not clean under load: 4 of 12 failed, then (the failed tests only) 3 of 4, then 9 of 12; all `timed out waiting`. The two new tests passed in both full runs |
| background-wake, `until` raised to 90 s for one run, then put back | 12/12 |
| helpers-background, ask-wake, loop-host-notes | 8/8, 2/2, 2/2 |
| park-api | 20/20 in one clean full run (replaces the partial result above) |
| both typechecks, eslint on the three changed files | clean |

The no-kind-branch guard was not rerun.

## Done differently
- With more than one item the row says `Their results went` instead of `Its result went`. Items are named in the order they ended.
- The new tests wait up to 40 s for each turn, not 10 s.

## Not done
- no-kind-branch allow list: no lines to add.
- One `wait.mjs` process from a temp home (`reins-http-pW5BQR`) was seen running during the run, probably left by a timed-out test. I did not stop it, since other worktrees run the same tests; a later check for its process id found nothing.
