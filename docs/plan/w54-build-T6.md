# W54 T6

Build task T6 of docs/plan/w54-plan.md. Read the whole plan first; its "Lead fixes after the review" section at the end wins over the rest. packages/server/src/mods/computer/shape.ts is committed: use it, do not change it (if it cannot work, say so in the report).

Hard rule from the owner: never run anything that drives the real mouse or keyboard or opens a real window. Never set REINS_REAL_DESKTOP. Compiling Native.cs to check that it builds is fine; calling its input, hook or capture functions is not.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead; temp homes only, never the owner's home or running server; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Write docs/plan/w54-report-T6.md: what changed, tests with counts and which were seen failing first, anything done differently or not done.
