# W58 A

Build task: Builder A of docs/plan/w58-plan.md. Read the whole plan first; its "Lead fixes after the review" section at the end wins over the rest.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead (put the exact lines in the report); temp homes only, never the owner's home or running server; never open a real window, never run the desktop smoke, stub pickFolder in browser tests; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Write docs/plan/w58-report-A.md: what changed, tests with counts and which were seen failing first, anything done differently or not done.
