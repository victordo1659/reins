# W45 T1 report: the layout model

## Files changed
- `packages/app/src/layout.ts` (new)
- `packages/app/test/layout.test.ts` (new)
- `docs/plan/w45-report-T1.md` (this report)

Both code files use CRLF, like `tabs.ts`. No other file was touched, and `no-kind-branch.allow.json` needed no change.

## What it holds
The plan's `Node`, `Pane`, `Layout` and `Side` types and every function listed for T1: `one`, `order`, `paneOf`, `focusPane`, `openIn`, `closeIn`, `split`, `move`, `resize`, `prune`, `join`, `dropSide`, `readLayout`, `writeLayout`. Lead fix 3 adds `rects(l)`, which gives each pane's and each bar's place in percent. Each bar has its `path`, so `resize` can use it directly.

## Tests run
- `layout.test.ts`: 16 passed.
- Guards: `no-kind-branch` (30 passed with the second file in that run), `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3. All passed.
- `tokens.test.ts`: 51 passed. `plainWords.test.ts`: 19 passed.
- Typecheck `-p .` and `-p packages/app`: clean. eslint on both new files: clean.
- No app code was changed, so I did not run all app tests or any browser test.

## Which tests failed before the change
- The new tests had no module to import before `layout.ts` existed, so they could not run. I wrote the module and the test file together and did not run the test file alone first.
- The first run of the test file failed once (15 of 16 passed). A helper in my own test was wrong: it built a fourth pane by accident. I fixed the test, and the module did not change.

## Done differently
- `closeIn` and `prune` share one `removePane` helper. It gives the focus to the first leaf of the removed pane's sibling, which is the rule in the plan.
- `split` also refuses `center` and a chat that is in no pane.
- `readLayout` is strict about the saved shape. It falls back to the old tabs when:
  - the tree and the `panes` record do not name the same panes;
  - the focus names an unknown pane;
  - the same pane appears twice in the tree;
  - the tree holds more than four panes.
  
  It drops a chat id that sits in a second pane (the review's non-blocking item). It clamps `at` to 15..85.
- `join` keeps the focused pane's id and its active tab.
- `one(tabs, active)` stores `active` as given. `readLayout` on the old tabs therefore gives `active: null`, as the plan says.
