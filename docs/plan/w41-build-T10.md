# W41 T10 build brief: Sweep

Do task T10 of docs/plan/w41-plan.md exactly (v2), following its "Rules for every builder". Read docs/plan/w41-audit.md for the exact tokens and docs/plan/w41-mockup.html for the look. Waves 0 to 3 are landed. Also clean up what earlier builders left for you: the old popover animation in app.css that menus.css now overrides (T8), the unused `.bump` class LiveLogView.tsx adds (T7), the leftover animations with the default easing at the end of app.css (T1a), and on Providers "not logged in" shows twice per row (once in the details line, once in the status): show it once.

Your worktree is E:/coding/reins-w41-T10 (branch w41/T10); node_modules is installed and built. Work only there. You are the only builder. Touch only what T10 needs. Do not commit, push, or run `npm ci`/`npm install`.

Screenshots: the harness is at packages/server/test/zz-shots.browser.test.ts. Writing under E:/bench may be refused, so use SHOTS_OUT=spike/tmp/w41-shots and SHOTS_SCREENS for your own screens (both themes). Shoot before (now, after one `npm run build`) into T10/before and after your change into T10/after. Delete the harness file before you report.

Runs, in the foreground, one file at a time: browser tests after `npm run build`, `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1`; other tests `--pool=forks --maxWorkers=1`. Run the token test, your own tests, every test the plan says T10 may break, and at the end all app tests (packages/app/test) and every browser test (packages/server/test/*.browser.test.ts), one file at a time. Shoot all screens at the end (no SHOTS_SCREENS filter). A browser test that times out once, rerun alone before calling it a failure. Headless only, never a headed browser or a real desktop window. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files.

Plain short words in any user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w41-report-T10.md and end with: files changed, tests run with counts, screenshot paths, anything done differently and why.
