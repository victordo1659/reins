# W54 F1: the fixes after the final review

Read docs/plan/w54-final-review.md, then the code in packages/server/src/mods/cua-driver/. Do these, nothing else:

1. `index.ts:191`: a `read` with no text throws `Cua Driver gave no text for this window.`
2. Tests for blocking point 1 that are missing: closing a chat in the middle of a batch, and a server restart (a normal stop). The app the fake driver started survives both.
3. NON-BLOCKING 1 (two processes and the download) and 3 (wide spaces in a title), as the review says, each with a test.
4. NON-BLOCKING 2: a short command must not stay open for the download. Smallest fix: only the running server starts it at load; elsewhere it starts at first use. If the mod cannot tell, let the download not hold the process open, and leave no half file that is trusted.
5. NON-BLOCKING 5: read how `zoomed` is used. If another chat's zoom could move an approved click, refuse a `zoomed` step unless this chat's own zoom was the last one on that window. With a test on the fake driver.
6. README: the points the review lists. Also say plainly that text the agent types, a password too, shows on the approval card and in the chat log.
7. `index.ts:196` and `:249`: remove the JPEG cases. The lead saw PNG from the real driver.
8. Delete docs/plan/w54-old-plan.md.

Checked by the lead on the real 0.76.3 driver on 2026-12-22, read only, so put these in the README as checked: `list_windows` gives `structuredContent.windows[]` with numeric `window_id` and `pid`; `get_window_state` gives one text block with the control tree and one `image/png` block; a wrong window id sets `isError`; Hermes' `.cua-driver` folder did not change. Still not checked: `run_steps`, password fields, `esc.ps1`.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead (put the exact lines in the report); temp homes only, never the owner's home or running server; never open a real window, never run the desktop smoke, stub pickFolder in browser tests; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Do not start the real driver and do not download it. Write docs/plan/w54-report-F1.md: what changed, tests with counts and which were seen failing first, anything done differently or not done.
