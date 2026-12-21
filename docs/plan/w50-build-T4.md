# W50 T4

Build task T4 of docs/plan/w50-plan.md (read the whole plan first; its "Lead fixes after the review" section at the end wins over the rest). Look at E:/bench/w50/shot*.png.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files; leave packages/core/test/no-kind-branch.allow.json to the lead; temp homes only, never the owner home or running server; plain words, no em dashes, keep CRLF; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make. Write docs/plan/w50-report-T4.md: what changed, before/after numbers, tests with counts, anything done differently.
