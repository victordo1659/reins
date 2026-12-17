# W41 T0 build brief

Do task T0 of docs/plan/w41-plan.md exactly (v2, commit c09a754), following its "Rules for every builder". Read docs/plan/w41-audit.md for the tokens and direction. Branch feat/w41-look in E:/coding/reins-wt-w41 (node_modules is installed). Sonnet medium, one session. You are the only builder now.

Touch only the files T0 names, plus new test or harness files it names. Do not commit, push, or run `npm ci`/`npm install`. Browser tests: `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=threads --maxWorkers=1` after `npm run build`; other tests `--pool=forks --maxWorkers=1`. Headless Playwright only, never a headed browser or a real desktop window. Typecheck `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files.

Plain short words in any user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. End with: files changed, tests run with counts, screenshots written (paths), and anything in the plan you could not do or did differently and why.
