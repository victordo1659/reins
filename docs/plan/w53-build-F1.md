# W53 F1: what the final review found

Read docs/plan/w53-final-review.md first. Do these, tests first and seen failing:

- Section 1: items 1 to 6 and 8 to 15, with the fix written there. Item 7: a rise in scroll position counts as "the person scrolled down" only after a real wheel, key, touch or scrollbar move down; add the case to stick.browser (scroll up past turns that change size and stay there).
- Section 2: the last output line of a background job goes in the chip's `title`.
- Section 3: Settings > Memory in one card; the three places that still use the long money form use `brief`. Background names stay as they are.
- Section 4: all four.
- Section 5: all three.
- Section 6: look-shots two-panes and canvas height, sidebar.browser, background-chip tick or cross; run clicks.browser once with item 3 undone to see it fail.
- Section 7: all, except the error-to-words helper (leave it).
- `growth-chat.browser.test.ts` fails twice in the gate (E:/bench/w53-gate/growth-chat.browser.test.ts.log): find the cause and fix it.

Do NOT change the sizes in tokens.css, or widths and font sizes of pages: the lead is changing those now, in tokens.css, for big windows.

Rules: run only the tests your work touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead (put the exact lines in the report); temp homes only, never the owner's home or running server; never open a real window, never run the desktop smoke, stub pickFolder in browser tests; plain words, no em dashes; write files with Write or Edit, never PowerShell; keep line ends; no commit, push or npm ci; no git checkout, reset, stash or clean, except `git checkout HEAD -- docs/plan/w50-shots`.

Write docs/plan/w53-report-F1.md: what changed per item, tests with counts and which were seen failing first, anything done differently or not done.
