# W45 T6 report: small windows

## What changed
- `Panes.tsx`: the existing ResizeObserver size now drives `small` (more than one pane and the pane area under 640 wide or 440 high). The root gets the classes `panes many one`. The focused pane also renders the line "Showing this pane only. Make the window bigger to see all N." (`.pane-one`, `role="status"`).
- `panes.css`: `.panes.one > .pane:not(.on)` and `.grip` are `display: none`, so they stay mounted. The focused pane fills the area (`inset: 0 !important` beats the inline percent placement). `order: -1` puts the line under the strip. Tokens only.
- New `packages/server/test/split-small.browser.test.ts`.

## Files changed
- packages/app/src/Panes.tsx
- packages/app/src/panes.css
- packages/server/test/split-small.browser.test.ts (new)
- docs/plan/w45-report-T6.md

## Tests run
- `split-small.browser.test.ts`: failed before the change (3 panes stayed visible at 700x500); 1 passed after.
- `split.browser.test.ts` (T4, still passes): 1 passed.
- Guards `packages/core/test/no-*.test.ts` and `packages/server/test/no-*.test.ts`: no-kind-branch 30, no-style-literal 10, no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3, all passed. The allow list needed no sync.
- `packages/app/test/tokens.test.ts`: 51 passed.
- All app tests (`packages/app/test`): 138 files, 1722 passed.
- `tsc --noEmit` for `-p .` and `-p packages/app`: clean. eslint on changed files: clean.

## Done differently
- The size limit is measured on the pane area, not the window, so the line is reached at a wider window than 640 when the side panels are open. This matches "under 640 x 440" for the area the panes use. The test shrinks to 700x500.
- Lead fixes 1 to 4 touch other tasks. Fix 2 (`selected` follows focus) needed nothing here: Alt+\ goes through the existing focus path.
- Not done: the hidden panes are `display: none`, so their scroll position can reset in some browsers when shown again. Text and bar values are kept (tested). Scroll is not tested.
- The files are CRLF and I kept that.
