# W40 T11 build brief

Do task T11 of docs/plan/w40-plan.md exactly, following its "Rules for every builder" and the spec docs/plan/w40-spec.md (v3). Branch feat/w40-self in E:/coding/reins-wt-w40 (node_modules is installed). Sonnet medium, one session.

You are the only builder now. Touch only the files your task names, the extra file list below, and new test files. Do not commit, push, or run `npm ci`/`npm install`.

Write the task's tests first and see them fail, then make them pass. Run only your own test files: `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`. Then run `node node_modules/typescript/bin/tsc --noEmit -p packages/server` (or the package you touched) and eslint on your files. If tsc fails only in files another builder is editing, say so and do not fix them.

Plain short words in every user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. End with: files changed, tests run with counts, anything in the plan you could not do or did differently and why.

Waves 1 to 4 are committed at e6e8bc4 (read docs/plan/w40-report-T2..T10.md). The model order for learning is now: bgreview role, engine small, cheapest same-provider catalog model, free chat model, else skip; set whichever makes the fake provider used (the plan names roles.map.judge; check which role key T9 actually reads). (learn-log, learn-signals, learn-words, review.ts prompts, settings, learn-pass, session logging, routes, app): read those files and their docs/plan/w40-report-T2..T4.md reports; use their exports, do not change them unless your task names them.
