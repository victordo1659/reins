# W30 C: Task 4b of docs/plan/w30-plan.md

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w30-lean). Do NOT git add, commit, stash, checkout or reset. Do not list processes. Read `docs/plan/w30-spec.md` and `docs/plan/w30-plan.md` (v2) first; they are the spec. Each change gets a test that is red without it: check by putting back HEAD's version of the source file, running the test, and restoring (say which tests went red). Run tests with `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2 <files>` (big groups crash vitest on Windows: keep groups small). Then `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .` and eslint on changed files. Another builder works in the same tree on other files: touch only the files your tasks name. Report (plain words, short bullets, no em dashes) to `docs/plan/w30-report-C.md`. No Docker, no paid runs.

Also (small, from builder A's report docs/plan/w30-report-A.md): after an unload, reins_find can still print "(loaded)" for that item because the `loaded` set is not synced. Make the unload clear the item from the set the find reads (or have find ask the same state), with a test. Keep it data-driven.

HEAD is e33b1ba (Tasks 1, 2, 3 and 4a are committed). Builder F0 (figlet, WSL only) may be running; it touches no source.
