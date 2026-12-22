# W53 T7: Memory

Built in the `w53/T7` worktree. Nothing is committed.

## For the lead

1. **Merge together with T6.** The Memory page no longer draws `LearningSettings`. Until T6 draws it in Settings > Memory, Learning is nowhere on screen.
2. **Kind guard:** no lines to add. `no-kind-branch.test` passes.
3. **Not seen:** reading `E:\bench\w53\hermes-*.png` was refused by permissions. Sizes come from the shared parts.
4. **Line ends:** `memory-page.css` was rewritten whole and is LF now. `core.autocrlf` is true, so the committed content is the same. The other changed files are CRLF.

## What changed

- **Page:** built on `Page`, `PageHeader`, `Card` and `ListRow`. Title "Memory" (was "What Reins remembers"), the same grey line under it, "Tidy now" as the main action when memory is ready. Folder and the filters share one row. The notes are one card of rows.
- **A note** opens in place of the list, with "Back" and the breadcrumb. Edit and Hide are header actions. Back and opening move the keyboard focus (to Back, then to the row you came from). Up and Down walk the rows.
- **States** (loading, off, starting, broken, folder question, no chat) draw under the header, as a card. The "no open chat" page was already wrapped by T1b in `App.tsx`; I did not touch it.
- **What Reins learned** stays, as a `PageSection` with a card of rows.
- **CSS:** the old page, list, card and title rules are deleted. `memory-controls.css` now only serves Settings.

## Behaviour that differs from before

- The list is a list of buttons, not a listbox. Every row is a tab stop.
- An open note no longer closes by itself when a save or a filter drops it from the list. It stays until Back.
- A note that is hidden says "Hidden" on its own page, and after Hide the focus goes to "Show again".

## Tests

Written first and seen failing against the old page:

| File | Failed first | Now |
|---|---|---|
| `learned.test` | 2 | 13 pass |
| `w5Settings.test` | 1 | 25 pass |
| `memory-page.browser` | 1 | 1 pass |
| `tidy.browser` | 1 | 1 pass |

Also run, all pass: `growth-chat.browser` 1 (only the heading name changed, not seen failing), `tabs.browser` 1, `tokens.test` 54, `plainWords.test` 15, `memorySettings.test` 9, `no-memory-name.test` 4, `no-kind-branch.test` (30 in its 2 files).

`tsc --noEmit` for the root and `packages/app`, and `eslint` on the changed files: pass.

I looked once at the list and an open note at 1440x900 (temporary screenshots, since removed). That showed one extra gap above the tidy line, fixed afterwards and not looked at again.

## Done differently or not done

- `learned.test` and `w5Settings.test` are not in the task's file list; both check this page (the review asked for `learned.test`).
- The open note is not in the address: a reload shows the list. The plan gives `d` to jobs and mods only, and `MemoryPage` keeps today's props.
- The states "off" and "starting" are checked in the browser by their words; the header is checked there in the broken state, and in `w5Settings.test` while loading. It is drawn the same way in all of them.
