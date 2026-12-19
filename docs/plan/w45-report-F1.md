# W45 F1 report

All three blocking items are fixed. Each test was written first and seen to fail.

## What changed

1. **One chat, one pane** (`App.tsx`, the pane render). `cur` is the focused pane's chat only when the selected chat is not in another pane. This covers Back, Forward and a load whose hash names a chat in an unfocused pane.
2. **Narrow title bar** (`app.css`, `TitleBar.tsx`).
   - Always: `.pane` is a container, buttons do not wrap, and the folder name shrinks first.
   - 640 px and under: the folder name and the chevron are hidden, Run is only its icon (`aria-label="Run <name>"`), and the Chat/Playbook switch has no left margin.
   - 440 px and under: Run is hidden and "Run <name>" is the first item in More.
   - Tokens only: the widths are multiples of 4 and the token test passes.
3. **Keyboard focus** (`App.tsx`). `refocus` now takes a null id and is defined before `dropLayout`, which calls it. The two calls in `splitChat` and `moveChat` are removed. It is also called:
   - in the prune effect, when a pane went;
   - in the CHAT_GONE path (archive from the title bar), when a pane went;
   - in `closeTab`, for an unfocused pane that went. The old inline `setTimeout` in the focused path now uses `refocus`.

Non-blocking items done:
- Esc after a refused confirm: the stop key is ignored when the target is inside a pane that is not focused (`Chat.tsx`).
- Closing a tab in an unfocused pane when the pane goes and focus moves: the new focused pane's chat is shown (`closeTab`).

## Not done, and why

- Confirm asked twice (`onFocus` plus `onPointerDown`): needs a press ref and a change in how Panes handles tab presses. It is a behaviour change with its own test, not a small fix.
- Hidden panes with `display: none` in a small window: a design choice (inert, or a scroll test). Left for a decision.
- Split bar names: needs the pane titles passed into `Panes.tsx` and the existing tests that look for "Resize panes" changed.
- Pane order versus "Pane N": a note, not a fix, and the plan owns the doc.
- Dead code (`layout.ts focusPane`, `tabs.ts prune/writeTabs`, `reins-tabs` cleanup), the duplicate `under`/`leaves`, the 560/400 constant, `MAX_PANES` in `commandBar.ts` and the `keepOnly` test: other files than the three fixes. Safe but separate.
- Saving the pane width in `onDone`: touches `Panes.tsx` and the save timing that tests cover.
- Side panel minimum 160 versus 180: the plan and the code disagree, so someone must say which is right.
- No Run-button check inside a real narrow pane: the new test checks that the title bar fits and the title is wider than the folder, but it does not open a playbook to show the Run icon or the More item. The CSS and markup are in place.
- No change was needed in `no-kind-branch.allow.json`.

## Files changed

- `packages/app/src/App.tsx`
- `packages/app/src/TitleBar.tsx`
- `packages/app/src/app.css`
- `packages/app/src/Chat.tsx`
- `packages/server/test/split-f1.browser.test.ts` (new)
- `docs/plan/w45-report-F1.md` (new)

## Tests

Build: `npm run build` ok. Typecheck `-p .` and `-p packages/app`: clean. eslint on the four changed source files and the new test: clean.

| File | Result |
| --- | --- |
| split-f1.browser | 3 passed (failed 3 of 3 before the fix) |
| split.browser | 1 passed |
| split-menu.browser | 1 passed |
| split-small.browser | 1 passed |
| tabs.browser | 1 passed |
| menus.browser | 1 passed |
| grips.browser | 1 passed |
| command-bar.browser | 1 passed |
| no-kind-branch | 30 passed |
| m3-fix-b-guard | 12 passed |
| fence-guard | 2 passed |
| keep-guard | 15 passed, 2 skipped |
| tokens | 51 passed |
| all of packages/app/test | 138 files, 1725 passed |

Nothing was committed or pushed, and no install was run.
