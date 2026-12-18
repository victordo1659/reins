# W41 T4a build brief: Settings: nav in the side panel, sections

Do task T4a of docs/plan/w41-plan.md exactly (v2), following its "Rules for every builder". Read docs/plan/w41-audit.md for the exact tokens and docs/plan/w41-mockup.html for the look. T0 and T1a are landed (app.css split, tokens.css, the token test, pending markers).

Your worktree is E:/coding/reins-w41-T4a (branch w41/T4a); node_modules is installed and built. Work only there. Five other builders run at the same time in their own worktrees: never open, build in or write to any other folder under E:/coding, and touch only the files the plan's file table gives T4a. Do not commit, push, or run `npm ci`/`npm install`.

Screenshots: the harness is at packages/server/test/zz-shots.browser.test.ts. Writing under E:/bench may be refused, so use SHOTS_OUT=spike/tmp/w41-shots and SHOTS_SCREENS for your own screens (both themes). Shoot before (now, after one `npm run build`) into T4a/before and after your change into T4a/after. Delete the harness file before you report.

Runs, in the foreground, one file at a time: browser tests after `npm run build`, `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1`; other tests `--pool=forks --maxWorkers=1`. Run the token test, your own tests, every test the plan says T4a may break, and all app tests (packages/app/test) once at the end. The machine is busy with 5 other builders: a browser test that times out once, rerun alone before calling it a failure. Headless only, never a headed browser or a real desktop window. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files.

Plain short words in any user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w41-report-T4a.md and end with: files changed, tests run with counts, screenshot paths, anything done differently and why.
