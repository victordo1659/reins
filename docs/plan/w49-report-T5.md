# W49 T5 report: drag a chat from the side list or a search hit into a pane

## What changed
- `layout.ts`: `split` and `move` accept a chat that is in no pane (it is added, never copied). A chat open in pane A moves to B and leaves A.
- `Panes.tsx`: a `dragRef` prop is set to `start` while mounted.
- `Rail.tsx`: a left press on a chat row (not an archived one) calls `onDrag`. Under 6 px it is still only a click.
- `CommandBox.tsx`: a press on a line that names a chat starts the drag. Once the pointer moves 6 px the box closes (lead fix, review 8), so the drop reaches the panes.
- `App.tsx`: one `dragRef`, passed to `Panes`, `Rail` and `CommandBox`.

## Files changed
- packages/app/src/layout.ts, Panes.tsx, Rail.tsx, App.tsx, CommandBox.tsx
- packages/app/src/commandBar.ts and find.ts: not in the plan. `Cmd` got an optional `chat` id and the search hits set it. No other task owns them.
- packages/core/test/no-kind-branch.allow.json: two entries rewritten by hand for those two changed lines (the helper reported "removed 0, added 0", so the entries were edited directly, same text plus the new field).
- packages/app/test/layout.test.ts (2 cases added), packages/server/test/split.browser.test.ts (new describe added)
- docs/plan/w49-report-T5.md

## Tests
- layout.test.ts: 18 passed. Before the change 1 of the new cases failed (the "no pane" case). The "move A to B" case passed before too, because `move` already did that.
- split.browser.test.ts: 2 passed (the W45 tab drag test and the new one). The new one was not run red first. I wrote the code before the browser test.
- chat-search.browser.test.ts: 1 passed (CommandBox was touched).
- Guards: core no-kind-branch 15, no-style-literal 5. Server no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3. All passed. no-kind-branch failed once on the two lines above, then passed after the allow edit.
- packages/app/test/tokens.test.ts: 51 passed.
- All app tests: 139 files, 1738 tests passed.
- tsc `-p .` and `-p packages/app`: clean. eslint on changed files: clean.

## Done differently
- The browser test mocks `/api/search` with `page.route` (one hit) instead of the chat-search mod, so it does not depend on the mod's index.
- The new browser cases cover: a 3 px press only selects, a row dragged to the right edge, a chat in no pane dragged to a bottom edge (3 panes), and a hit dragged to a pane centre (box closes, chat in one pane). Each chat shows as exactly one tab.
- The `Cmd` interface line is one line again after the edit, so the allow list needed no wrapped entry.
