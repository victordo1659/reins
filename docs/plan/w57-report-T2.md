# W57 T2 report: Settings > Appearance

## What changed

- **Settings > Appearance**, first in the list, group "Look" (`settings/look.tsx`, `settings/index.ts`). Theme: Dark, Light, Same as Windows. Text size: Small 0.9, Normal 1, Big 1.15.
- `theme.ts`: `system` choice that follows Windows live, the text size (`reins-size`), and one window event from `applyTheme`. `App.tsx` listens to it; `main.tsx` applies both at start. The sun and moon button picks the opposite of what shows, as a fixed choice.
- `tokens.css`: `zoom: var(--zoom)` on the root. The `.ico` rules are untouched.
- New `zoom.ts` (`rect`, `at`, `page`), used in `ContextMenu`, `Dropdown`, `Pop`, `Grip`, `Panes`, `CanvasView`, `App.tsx` (split check). `elementFromPoint` still gets raw window points.
- Every `vh` and `vw` is divided by `var(--zoom)` (9 css files).
- The `.waitline` rule is gone from `chat.css` (for T3).

**Beyond the plan:** `Chat.tsx`, one line. `offsetX` is also in window pixels, so at Small a press on the chat's scroll bar was not counted as the person's own move and the log did not go back to live. The plan did not list it (a browser test showed it failing).

## Tests

| File | Result | Seen failing first |
|---|---|---|
| `app/test/theme.test.ts` | 9 pass | 4 new ones |
| `app/test/zoom.test.ts` (new) | 3 pass | the file (no `zoom.ts`) |
| `app/test/settingsRegistry.test.ts` | 4 pass | 2 |
| `server/test/look-size.browser.test.ts` (new) | 7 pass | see below |
| `server/test/settings.browser.test.ts` (two lists get the new entry) | 1 pass | not run before the change |

`look-size.browser.test.ts`:
- Menus, dropdown, grips, tabs, canvas (Small and Big): both failed with the zoom in and no conversions, at the first check (menu position).
- Chat scroll bar: Small failed before the `Chat.tsx` fix. Big passed before it.
- The section itself: **not seen failing**. The section was already built at its first run.
- No page scroll bar at 900 and 1600: these failed at first, but because of the test's own setup (see the first finding below). So they were not seen failing for a fault this task fixes.

Also run, one file at a time, all pass: app `tokens` 55, `canvasView` 13, `paneReady` 3, `commandBar` 15, `rowClass` 4, `plainWords` 15, `w53-sweep` 5; browser `grips` 1, `split` 2, `split-f1` 3, `split-menu` 1, `split-small` 1, `canvas` 2, `canvas-chips` 3, `menus` 1, `scroll` 2, `stick` 9, `sidebar` 1, `tabs` 1, `command-bar` 1, `final-fixes` 6, `clicks` 1, `panels` 1, `files` 1, `list-menus-*` 3; `no-kind-branch` guard. Both typechecks and eslint on changed files are clean.

No lines for `no-kind-branch.allow.json`.

## Pictures

`docs/plan/w57-shots/`: chat, settings and canvas, Small and Big, 900 and 1600 wide (`SHOTS=1` on the new test). `docs/` is ignored by git, so add them by hand if wanted. I looked at three of them: chat Big 900, canvas Big 900, settings Small 1600.

## For the lead

- **Status bar overflow, at Normal too:** at 900 px, a chat that is not logged in makes the page 1007 px wide (the warning and Log in do not shrink). At Big it is 1158 px. Not fixed; the test logs in with a fake token.
- **Big at 900 px is tight** on the Playbook view: the chat title shows as "A...", the toolbar wraps and the canvas is narrow.
- **"Done" shows as "ne"** on the turn line of my seeded test chat, at Normal as well. Cause not looked into.
- **Line endings:** the new files and the rewritten `theme.ts` are LF on disk (the Write tool). `core.autocrlf` is true here, so git stores the same either way.
- Not done: no CHANGELOG entry (the task did not ask for one).
