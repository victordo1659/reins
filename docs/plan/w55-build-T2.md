# W55 T2

Build task T2 of docs/plan/w55-plan.md. Read the whole plan first; its "Lead fixes after the review" section at the end wins over the rest. packages/server/src/usage-types.ts is committed: use it, do not change it (if it cannot work, say so in the report).

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead; temp homes only, never the owner's home or running server; never open a real window; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Write docs/plan/w55-report-T2.md: what changed, tests with counts and which were seen failing first, anything done differently or not done.
