# W42 T10 build brief: Menus and Delete for playbooks, Schedule and the Agents board

Do task T10 of docs/plan/w42-plan.md exactly (v3), following its "Rules for every builder". The owner's six answers and wording rules are at the top of the plan. W41 (tokens, the look) is merged; use the tokens, never raw sizes or colours.

Your worktree is E:/coding/reins-w42-T10 (branch w42/T10); node_modules is installed and built. Work only there. 1 other builders run at the same time in their own worktrees: never open, build in or write to any other folder under E:/coding, and touch only the files the plan's file table gives T10. Do not commit, push, or run `npm ci`/`npm install`.

Screenshots: the harness is at packages/server/test/zz-shots.browser.test.ts. Writing under E:/bench may be refused, so use SHOTS_OUT=spike/tmp/w42-shots and SHOTS_SCREENS for the screens you touch (both themes). Shoot before (now, after one `npm run build`) into T10/before and after your change into T10/after. Delete the harness file before you report.

Runs, in the foreground, one file at a time: browser tests after `npm run build`, `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1`; other tests `--pool=forks --maxWorkers=1`. Write the tests first and see them fail. Run your own tests, every test the plan says T10 may break, the token test, and all app tests (packages/app/test) once at the end. A browser test that times out once: rerun alone before calling it a failure. Headless only, never a headed browser or a real desktop window. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files.

Plain short words in any user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w42-report-T10.md and end with: files changed, tests run with counts (and which failed before your change), screenshot paths, anything done differently and why.
