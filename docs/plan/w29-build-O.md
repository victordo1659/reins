# W29 O: fix the old failing server tests (they fail on aadb3ee too)

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Do not list processes. Report to `docs/plan/w29-report-O.md` (plain words, short bullets, no em dashes).

Failing tests (each fails the same on the older commit aadb3ee, so they are not from W29):
- packages/server/test/mods-api.test.ts (10 tests): Browse/list returns about 340 real skills and MCP servers from this machine (~/.claude, Hermes folders, etc.) instead of only test data.
- packages/server/test/mods-firstrun.test.ts (2) and catalog-mods.test.ts (1): same look, real machine items leak into lists.
- settings.browser, plain-words.browser, tidy.browser: a locator times out (15 s).

Find the root cause. For the leak: find where Browse sources are found (home dir, env vars, other apps' folders) and how the test helpers set the home. If the PRODUCT reads paths it should take from an overridable root (so tests and users with a custom home are isolated), fix the product; else fix the shared test helper (one place, not per test). For the browser ones: check whether they fail alone and why (screenshot or page text at the timeout); fix a real bug if it is one, else fix the test's wait, never just raise timeouts blindly.

Run each file alone: `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=1 <file>` (big groups crash vitest on Windows). Then tsc and eslint on changed files. No Docker, no paid runs.
