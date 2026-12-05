# W30 E: a full disk must not crash Reins

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w30-lean). Do NOT git add, commit, stash, checkout or reset. Do not list processes. Read `docs/plan/w30-spec.md` and `docs/plan/w30-plan.md` (v2) first; they are the spec. Each change gets a test that is red without it: check by putting back HEAD's version of the source file, running the test, and restoring (say which tests went red). Run tests with `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2 <files>` (big groups crash vitest on Windows: keep groups small). Then `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .` and eslint on changed files. Another builder works in the same tree on other files: touch only the files your tasks name. Report (plain words, short bullets, no em dashes) to `docs/plan/w30-report-E.md`. No Docker, no paid runs.

## The bug (real run, ProgramBench figlet, 2026-12-05, `reins ask` in a container)
The container disk filled up mid-run. Reins then crashed and exited 1, losing the whole run (and its cost total):

```
Error: database or disk is full
    at Object.appendLog (dist/store.js:385)   insLog.run(...)
    at Object.appendLog (dist/store.js:151)
    at log (dist/session.js:214)
    at refresh (dist/session.js:287)
    at dist/session.js:1634
  code: 'ERR_SQLITE_ERROR', errcode: 13
```

An unhandled rejection from a chat-log write killed the process. A failed log write must never end the agent's work.

## Fix
- Find the root (packages/server/src/store.ts appendLog and the session `log`/`refresh` callers; grep every caller of appendLog). Make a failed write in the log path non-fatal: catch at the one shared place, keep the turn going, warn ONCE per session on stderr (and as a chat note if that path exists and does not itself write to the same store), count dropped rows. Do not swallow errors on writes that carry state the next turn needs (conversation file, cost totals): for those, say what happens today and whether a full disk there also kills the process; fix the same way only if losing that row is safe, else end the turn with a clear error instead of a crash.
- Also check: is there a process-level unhandledRejection handler in the CLI (`reins ask`) that turns any such error into exit 1 without a final cost line? If the run ends early for any reason, the cost line should still print.
- Tests: a store whose insert throws SQLITE_FULL (stub) -> the turn finishes, one warning, exit 0 for `reins ask` if the model finished. Red without the fix.
