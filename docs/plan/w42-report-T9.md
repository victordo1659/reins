# W42 T9 report: right-click menus

## What changed
- `ContextMenu.tsx`: one menu for items `{ label, go, hint?, danger?, disabled? } | { label, confirm: { words, yes, go } } | '-'`.
  - A `confirm` item swaps the menu for the words, a danger `yes` button and `Keep` (focused).
  - `page` variant: fixed to the page, placed with `placeMenu` on the window.
  - `useRowMenu()`: `open` is a row's `onContextMenu`, `node` is drawn once. From the keyboard (the event is not button 2, or has no point) it sits at the row's bottom left. Escape returns the focus to the row.
  - `chatItems()`: the items Chats and tabs share (Archive or Unarchive, `-`, `Delete…` with the confirm). It calls `CHAT_GONE` after each change, and shows the server's words with `say`.
- `CanvasView.tsx:472`: maps its `Item[]` to `MenuItem` (`go: () => act[a]?.(…)`). The canvas menu is unchanged.
- `playbook.css`: `.sx-menu.page`, disabled item, `.words`.
- `main.tsx`: one `contextmenu` listener on `document`. It prevents the event unless it is already prevented, or the target is in input, textarea, `[contenteditable]`, `a[href]`, `img`, or a selection exists.
- `Rail.tsx`: `onContextMenu` on each row: `Rename`, `Archive`/`Unarchive`, `-`, `Delete…`. After a delete the focus goes to the next visible row, else the previous, else New chat.
- `ChatTabs.tsx`: `Close tab`, `Close other tabs`, `-`, `Archive`, `Delete…`.
- New `server/test/menus.browser.test.ts`.

## Tests
- `menus.browser.test.ts` (1 test, covering plan items 1 to 6 plus the tab menu). Red first: `TimeoutError: locator.waitFor: Timeout 15000ms exceeded` (no menu on right-click). Green now.
  - Two test-side fixes on the way, not product bugs: the spy for `contextmenu` is installed with `addInitScript` (a reload dropped it), and the "next row" is read from the whole list.
- Run and green: `canvas.browser` (2, plan item 7), `skill-ui.browser` (3), `tabs.browser`, `archive.browser`, `menus.browser`: 8 tests in 5 files.
- Guards (no-kind-branch, no-style-literal, no-memory-name, no-provider-name, no-emdash) and `tokens.test.ts`: 48 tests in 7 files, green.
- All app tests: 135 files, 1666 tests, green.
- `tsc --noEmit` for `.` and `packages/app`: clean. eslint on the changed files: clean.
- Nothing failed before my change except my new test.

## Screenshots
`spike/tmp/w42-shots/T9/before/` and `.../after/`, dark and light:
- before: `menu-chat`, `tabs`, `playbook`;
- after: the same three, plus `chat-confirm`, `tabs-menu`, `playbook-menu` (new harness screens, no before for these).

The harness file is deleted.

## Done differently
- **Prop is `go`, not `run`.** `no-kind-branch` treats `run` as a block name and flagged every line with `run:`. The shape is the same.
- **`chatItems` and `useRowMenu` live in `ContextMenu.tsx`**, not a new file: the table gives T9 no new app file, and Rail and ChatTabs need the same items.
- **Archive is not shared with `TitleBar.tsx`** (T12's file). `chatItems` repeats its short function (archive, the calm "Chat archived." toast with Undo).
- **"Close other tabs"** closes one tab per render (an effect in `ChatTabs.tsx`), because `closeTab` in `App.tsx` reads the tabs of its own render and a loop would keep only the last close. I could not change `App.tsx`.
- **Keyboard detection** uses `e.button === 2` plus a non-zero point. Chromium gives the keyboard's context menu a real point (the row's centre), so a zero test alone put the menu far from the row.
- `ContextMenu.tsx` and the new test are CRLF.
- Left: the `Delete` for playbooks, Schedule and Agents is T10's.

## Files changed
`packages/app/src/ContextMenu.tsx`, `CanvasView.tsx`, `playbook.css`, `main.tsx`, `Rail.tsx`, `ChatTabs.tsx`; new `packages/server/test/menus.browser.test.ts`; this report.
