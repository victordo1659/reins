# W55 F1: the fixes after the final review

Read docs/plan/w55-final-review.md, then the code it names. Do these, nothing else:

1. NON-BLOCKING 1, 2 and 3, as the review says, each with its test (3: check the pressed range button in the browser test by its style, both themes).
2. NON-BLOCKING 4: only the line in `noteLines`. 5 and 6: as the review says, each with a test.
3. "T7's untested parts": the first three tests of that table. Skip the fourth.
4. "Can be deleted": all of it. No real database has the column yet, so no migration.
5. Run the new shots again (the T8 browser test makes them) and look at them.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead; temp homes only, never the owner's home or running server; never open a real window; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Write docs/plan/w55-report-F1.md: what changed, tests with counts and which were seen failing first, anything done differently or not done.
