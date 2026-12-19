# W43 T7 build brief

Do task T7 of docs/plan/w43-plan.md exactly, including section 5 "Lead fixes after the review", which wins over the task text where they differ. The review is E:/bench/w43-review-out/final.txt (read its items for T7).

Your worktree is E:/coding/reins-w43-T7 (branch w43/T7); node_modules is installed and built. Work only there. Never open, build in or write to any other folder under E:/coding. Touch only the files the plan gives T7 (plus section 5). Do not commit, push, or run `npm ci`/`npm install`. If you find another file must change, change it only if no other task in your wave owns it, and say so in the report.

The guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list. When a line you changed for a real reason trips it, pipe the guard output into the helper: `CI=1 node node_modules/vitest/vitest.mjs run packages/core/test/no-kind-branch.test.ts --project core 2>&1 | python E:/bench/allow-sync.py E:/coding/reins-w43-T7`, then check the diff. Never rename code to dodge the guard.

Runs, in the foreground, one file at a time: other tests `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`; browser tests after `npm run build` with `--pool=threads`. Write the tests first and see them fail. Run your new test, every test in your "Done when", the guard tests (packages/core/test/no-*.test.ts, packages/server/test/no-*.test.ts), and every test file that reads a kind you changed (grep the old kind name in packages/*/test). Headless only. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files.

Plain short words in user-facing strings, no em dashes. Keep each file's line endings. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w43-report-T7.md and end with: files changed, tests run with counts (which failed before your change), anything done differently and why.
