# W42 T4 report: Panels that collapse

## What changed
- `packages/app/src/panels.ts` (new): `readPanels`, `setPanel`, `usePanel`; stored in localStorage `reins-panels` (`{"side":false}` means hidden); sets or removes `data-side` / `data-inspector` (`hidden`) on `<html>`; applies the stored state when first imported, before React draws.
- `Activity.tsx`: rail button above Settings, `Hide side panel` / `Show side panel`, `aria-expanded`, title `Hide side panel (Chats, the playbook list, Settings sections). Ctrl+B`; `useShortcut('side', toggle)`. New export `InspectorToggle` (the inspector button, same hook).
- `shortcuts.ts`: row `side`, Ctrl+B.
- `app.css` (after the `.shell.lone` rule): `[data-side='hidden'] .shell` has two columns; `[data-side='hidden'] .shell > .rail` is `display: none` (out of the tab order). Covers the narrow form too, because the attribute rule is more specific than the 1360 px one.
- `TextTab.tsx`: one import line, and `<InspectorToggle />` as the last child of `.canvaswrap` (in the `:488-497` block).
- `playbook.css`: toggle position and hide rules next to `:60`; the stacked form next to `:225` (drops the 220 px row when hidden). `.canvaswrap` got `position: relative` (line 60).
- Tests: `packages/app/test/panels.test.ts`, `packages/server/test/panels.browser.test.ts`.

## Tests
- `panels.test.ts` red first: `Failed to load url ../src/panels.js ... Does the file exist?` (4 failed). Now 4 passed.
- `panels.browser.test.ts`: 1 passed. It checks: Hide side panel hides `navigation 'Chats'` and widens main; Ctrl+B shows and hides it; after reload it stays hidden and a MutationObserver saw no moment where the panel was drawn while hidden; on a playbook Hide inspector hides `complementary 'Inspector'` and widens the canvas, Show inspector restores the same width; the inspector state survives a reload.
- Not red first for the browser test: its first runs failed on test-code mistakes (a bad URL, Playwright `expect` matchers under vitest), not on the missing feature. The feature code was written before I ran it. The unit test is the red-first one.
- Also run, all passed: token test, the 5 guards (9 files, 103 tests with panels and tokens), `canvas.browser` (2), `smoke.browser` (3), `settings.browser` (2), all app tests `packages/app/test` (132 files, 1642 tests). None failed before or after my change.
- `tsc --noEmit` for `-p .` and `-p packages/app`: clean. eslint on the changed files: clean.

## Test edits
- None to existing tests.

## Screenshots
- `spike/tmp/w42-shots/T4/before/` and `spike/tmp/w42-shots/T4/after/`: `side-hidden`, `chat`, `playbook`, dark and light. In `before`, `side-hidden` is the same as `chat`. For `after` I edited the harness copy so `side-hidden` clicks Hide side panel. The harness file is deleted.

## Done differently
- `TextTab.tsx` has one import line outside the `:488-497` block. The plan limits that file to the block, but a component needs an import. The hook lives in `InspectorToggle` in `Activity.tsx`, so `TextTab` gains no state.
- The inspector toggle's icon is an inline svg, because `icons.tsx` is not in T4's files. Same for the side button.
- New CSS rules for the toggle sit next to `playbook.css:60` and `:225`, since there is no other T4 place for them. T9 owns `.sx-menu` at `:141-146`, which I did not touch.
- The toggle sits left of the panel when it is open (`calc(var(--w-insp) + var(--s2))`) so it never covers the panel's header, and at the right corner when hidden or stacked.

## Left
- Drag widths wait for W45 (ponytail kept).
