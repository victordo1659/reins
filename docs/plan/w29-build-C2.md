# W29 C2: mid-turn clearing must trigger on the real context size

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-C2.md` (plain words, short bullets, no em dashes).

## The bug (real run, ProgramBench jq, Reins build with W29 C 39b17e8)

Read `docs/plan/w29-report-C.md`. The real per-call context (provider usage: input + cacheRead + cacheWrite) grew 5k, 6k, ... 168k, 180k, 189k over 43 calls and never dropped: `clearOldResults` never fired. Its trigger is `tokensOf(history)` (characters / 4, history only, no system prompt or tool list). Code and JSON run nearer 3 characters per token, so 189k real tokens estimate as about 140k, under the 150k trigger.

## Fix

Trigger on the real size when it is known: the last model call's reported prompt size (input + cache read + cache write, from the usage the engine already records per call) plus an estimate of what was added since (the new tool results). Fall back to the estimate only when there is no usage yet (first call) or the provider gives none. Cut target stays relative (about 55% of the trigger), measured the same way: scale the estimate by the observed real/estimated ratio from the last call, so the cut lands near the target. Keep everything else from C (newest 30k kept, only tool result bodies, cleared prefix persists, setting `clearResultsAt`).

## Tests

- Fake provider that reports usage larger than chars/4 (like real code): clearing fires when reported size crosses the trigger even though the estimate is under it; red without the fix.
- No usage reported: the old estimate path still works.
- The existing `loop-clear.test.ts` tests stay green. tsc, eslint on changed files, loop tests with `--maxWorkers=2`.

No Docker, no benchmark, no paid runs.
