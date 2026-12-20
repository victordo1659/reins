# W46 T7 report: the Files side and the file in a pane

## Files changed

New:
- `packages/app/src/FilesSide.tsx`: the tree (lazy folders, "N more not shown.", dimmed key files, link mark, `say` on a list error, "Open a chat to see its files.", Refresh).
- `packages/app/src/files.css`: tokens only.
- `packages/server/test/files.browser.test.ts`

Changed:
- `Activity.tsx` (`Side` gets `files`, a "Files" row), `icons.tsx` (`folder`), `commandBar.ts` (a new `v:files` line; `:51-52` untouched).
- `viewHash.ts`: `files` side; `f` read and written; `newEntry` compares `f` (Back closes the file).
- `find.ts`: `listFiles`, `readFile`, `Entry`, `Listing`.
- `FileViewer.tsx`: `FileReply` gets `{ error: string }`; `FileBody` draws `<p class="bad" role="alert">Could not read the file: ...</p>` (lead fix 4); `FileBody` and `FileViewer` take `overWords`; `FileViewer` takes `read` (default `readFileText`); a rejected read now shows its words (was swallowed).
- `Chat.tsx`: props `file`, `onFile`; a `FileView` (path, Copy path, Back to chat, Esc, numbered lines). A 400 refusal goes to `say` and back to the chat; any other failure shows the alert line. The Esc-stops-chat effect returns early when a file is shown, and has it in its deps (lead fix 3).
- `App.tsx`: `file` state from `f=`, written to the address (own history entry), Back and Forward restore it, cleared by `show()` and `goSide`, the `files` side branch, only the focused pane gets `file`.
- Tests: `viewHash.test.ts`, `fileViewer.test.ts`, and `commandBar.test.ts` (one expected list gets "Files").

## Tests

Failed before my change (written first): `viewHash.test.ts` and `fileViewer.test.ts`, 7 tests (the new `f` cases, `newEntry` for `f`, the alert and `overWords`, plus the old `readView` `toEqual` lines that now carry `f: null`). `files.browser.test.ts` could not pass before (no Files side). I also took the Esc guard out once: the browser test then failed with one `stop` card sent; restored, it passes.

After:
- `viewHash.test.ts` + `fileViewer.test.ts`: 25 passed.
- `files.browser.test.ts`: 1 passed (tree order and dimmed `.env`; 500 items and "100 more not shown."; `src/a.ts` shows 3 lines, hash has `f=src%2Fa.ts`, reload keeps it, Back shows the chat; `.env` and the junction give the toast and no file view; a 500 read shows the alert; busy chat, Esc closes the file, no stop card, no interrupt, chat still running; two panes: file only in the focused pane, the other keeps its box).
- Guards `packages/core/test/no-*.test.ts` and `packages/server/test/no-*.test.ts` plus `tokens.test.ts`: 10 files, 115 passed. `no-kind-branch` passed with no allow-list change (no sync needed).
- All app tests: 139 files, 1735 passed, 1 failed (`commandBar.test.ts` views list); fixed, rerun 15 passed.
- Browser: `tabs`, `split`, `command-bar`, `chat-search`, `w2c`: 1 passed each.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on changed files: clean.

## Done differently

- `packages/app/test/commandBar.test.ts` is not in T7's file list. Its Views expectation had to list the new "Files" line; no other task owns it.
- The tree starts closed again after a reload or a trip through another side (state is in memory). The file stays open (it is in the address).
- `show()` always switches to the Chats side (existing behaviour), so a chat opened from the command bar leaves the Files side; the test clicks Files again.
- `Chat.tsx` destructures the new prop as `file: shownFile` because the component already has a local `file` (the open playbook).
- A refused read (400) leaves a never-settling promise after `say` and going back, so the view does not flash an alert before it unmounts.
