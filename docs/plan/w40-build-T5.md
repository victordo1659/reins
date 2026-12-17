# W40 T5 build brief

Do task T5 of docs/plan/w40-plan.md exactly, following its "Rules for every builder" and the spec docs/plan/w40-spec.md (v3). Branch feat/w40-self in E:/coding/reins-wt-w40 (node_modules is installed). Sonnet medium, one session.

Other builders work in this same folder at the same time on other tasks of the same wave: touch ONLY the files your task names (and its own new test files). Ignore other changed or new files in `git status`; never revert, format or stage them. Do not commit, push, or run `npm ci`/`npm install`.

Write the task's tests first and see them fail, then make them pass. Run only your own test files: `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`. Then run `node node_modules/typescript/bin/tsc --noEmit -p packages/server` (or the package you touched) and eslint on your files. If tsc fails only in files another builder is editing, say so and do not fix them.

Plain short words in every user-facing string, no em dashes. Never read a home folder, `.env`, auth files or tokens. End with: files changed, tests run with counts, anything in the plan you could not do or did differently and why.

Wave 1 (T2 learn-log.ts, T3 learn-signals.ts, T4 review.ts/settings.ts/learn-words.ts) is committed at 7251684: read those files and their docs/plan/w40-report-T2..T4.md reports; use their exports, do not change them unless your task names them.
