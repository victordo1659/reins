# W41 T1a build brief

Do task T1a of docs/plan/w41-plan.md exactly (v2), following its "Rules for every builder". Read docs/plan/w41-audit.md for the exact tokens. Branch feat/w41-look in E:/coding/reins-wt-w41 at f08a3b9 (T0 landed: app.css split, tokens.css exists). node_modules is installed. You are the only builder now.

Screenshot harness: the T0 harness is at E:/bench/w41-shots/zz-shots.browser.test.ts (writing under E:/bench may be refused for you; if so, copy it to spike/tmp/w41-shots/ and set SHOTS_OUT=spike/tmp/w41-shots). Copy it into packages/server/test/ only to run it, delete it before you finish. Shoot before (now) and after, into <SHOTS_OUT>/T1a/before and /after, with SHOTS_SCREENS as the plan says.

Touch only the files T1a names, plus its new tests. Do not commit, push, or run `npm ci`/`npm install`. Browser tests: `npm run build` first, then `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1`; other tests `--pool=forks --maxWorkers=1`, one file at a time. Headless only, never a headed browser or a real desktop window. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files. Run every app test file and every browser test file once at the end and list failures (memory-page.browser is known flaky in batches: rerun alone).

Plain short words in any user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. End with: files changed, tests run with counts, screenshot paths, anything done differently and why.
