# W41 T4a: Settings nav in the side panel, sections

## Changed
- `packages/app/src/settings/Settings.tsx`: new `SettingsSide` (`aside.rail`: `Settings` h2, `Close settings` x button, the five sections as `.item` rows). `Settings` is now only `main.providers` with the problem line and the open section.
- `packages/app/src/App.tsx`: while Settings is open the side column draws `SettingsSide`.
- `packages/app/src/settings/Section.tsx`: the line has class `lead`.
- `packages/app/src/settings/settings.css`: page frame (main background, 32 px edge, 880 wide), nav rows, Details and More as 44 px chevron rows between hairlines.
- `packages/app/src/memory-settings.css`: tokens, 20 px title in `--t1` (was blue), weights 500, no section bottom border.
- Pending marker removed from `settings.css` and `memory-settings.css`.

## Test edits (same checks)
- `settingsMain(page)` / `main` nav lookup -> `page`: the one section list now lives in the side panel. Files: `settings`, `front-door`, `chat-cap`, `firstrun`, `w5-shots.real`, `w9-shots.real`.
- `settings.browser`: level-2 `Settings` heading asked of `page`: same heading, moved.
- `main` button `Close` -> `page` button `Close settings` (`settings.browser` twice, `front-door.browser` once): same action.
- `w5-shots.real` and `w9-shots.real` were edited and not run (real-model tests).
- I did not run the tests against the old code to see them go red.

## Tests run
- `packages/app/test`, all: 130 files, 1607 tests passed (includes the token test, 35).
- `packages/server/test` browser tests, one at a time, all passed: settings 2, front-door 3, chat-cap 1, firstrun 3, memory-settings 1, memory-page 1, goal-chip 1, p29c 1, providers 1, mcp 1.
- `tsc` (root and `packages/app`) clean. eslint on the changed TS files clean.
- The section fit check (900x760) passes.

## Screenshots
- `spike/tmp/w41-shots/T4a/before/` and `spike/tmp/w41-shots/T4a/after/`: `settings-providers`, `settings-safety`, `settings-mods`, dark and light.
- `E:/bench` was not used, as the brief allowed.

## Done differently
- `Saved.` now sits at the top right of the section, out of the flow. The empty status line left a large gap between the title and the lead. Its text and place in the tree are unchanged.
- The Auto-approve row on Safety shares a hairline with More (one extra selector in `settings.css`).
- Page padding and background are set on `main.providers` in `settings.css`, because `providers.css` belongs to T4b.

## Left, owned by others
- Logo, rail and status bar (T1b); provider cards, the ink `Add custom endpoint` and the gap around the keys line (T4b); Mods category truncation and pills (T5).
- After the merge, check Providers: T4b changes `providers.css`, which `main.providers` still reads.
