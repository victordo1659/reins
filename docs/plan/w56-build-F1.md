# W56 F1: the fixes after the final review

Read docs/plan/w56-final-review.md, then the code it names. Do these, nothing else:

1. BLOCKING 1: both sentences and the test, as the review says. Read the whole milestone playbook once more as the lead agent would: if any other step changes files and does not say to commit, fix it the same way.
2. NON-BLOCKING, all of them except "Other apps' skill folders", the T3 limit and the T4 note, which are accepted. Each with a test. For `agent-tools.ts:22` change the words and the tests that check them.
3. T2: main.mjs always makes its own temp home for a smoke run, so the temp home in desktop/smoke.mjs goes. Do not run the smoke.
4. The prompt cuts of the review's last table, and `BUDGET` back to 9,005 (or lower if the measured size allows, with 40 tokens of room).
5. `steps` becomes a getter, so opening a chat does not parse the playbooks again. A test counts the parses at open.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead (put the exact lines in the report); temp homes only, never the owner's home or running server; never open a real window, never run the desktop smoke, stub pickFolder in browser tests; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Write docs/plan/w56-report-F1.md: what changed, tests with counts and which were seen failing first, the measured prompt size, anything done differently or not done.
