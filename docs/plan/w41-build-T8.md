# W41 T8 build brief: Dialogs and menus

Do task T8 of docs/plan/w41-plan.md exactly (v2), following its "Rules for every builder". Read docs/plan/w41-audit.md for the exact tokens and docs/plan/w41-mockup.html for the look. Waves 0 to 2 are landed (tokens, shell, Chat, Memory, Settings, Providers, Mods). Known bug to fix: in the chat title bar menu, "Compress context" overlaps "Rename". Also check the provider row More menu near the bottom of a long list is not clipped.

Your worktree is E:/coding/reins-w41-T8 (branch w41/T8); node_modules is installed and built. Work only there. Three other builders run at the same time in their own worktrees: never open, build in or write to any other folder under E:/coding, and touch only the files the plan's file table gives T8. Do not commit, push, or run `npm ci`/`npm install`.

Screenshots: the harness is at packages/server/test/zz-shots.browser.test.ts. Writing under E:/bench may be refused, so use SHOTS_OUT=spike/tmp/w41-shots and SHOTS_SCREENS for your own screens (both themes). Shoot before (now, after one `npm run build`) into T8/before and after your change into T8/after. Delete the harness file before you report.

Runs, in the foreground, one file at a time: browser tests after `npm run build`, `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1`; other tests `--pool=forks --maxWorkers=1`. Run the token test, your own tests, every test the plan says T8 may break, and all app tests (packages/app/test) once at the end. The machine is busy with 3 other builders: a browser test that times out once, rerun alone before calling it a failure. Headless only, never a headed browser or a real desktop window. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files.

Plain short words in any user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w41-report-T8.md and end with: files changed, tests run with counts, screenshot paths, anything done differently and why.
