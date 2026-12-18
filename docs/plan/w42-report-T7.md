# W42 T7 report: open-chat tabs and the owner's keys

## Files changed
- `packages/app/src/tabs.ts` (new, pure: `open`, `close`, `next`, `nth`, `prune`, `readTabs`, `writeTabs`; key `reins-tabs`)
- `packages/app/src/ChatTabs.tsx` (new), `packages/app/src/tabs.css` (new, tokens only)
- `packages/app/src/App.tsx` (tab state, `select` opens a tab, prune on state change, `closeTab`, the keys, `.chatcol` wrapper in the Chat branch only)
- `packages/app/src/shortcuts.ts` (rows: `new`, `tab-next`, `tab-prev`, `tab-1`..`tab-9`, `focus-box`; Ctrl and Alt forms; hint label shows `Tab` not `TAB`)
- `desktop/main.mjs` (`before-input-event` blocks Ctrl+W; smoke sends Ctrl+K, checks the Command bar, sends Escape, prints `SMOKE FAIL: keys`)
- Tests: `packages/app/test/tabs.test.ts` (new), `packages/app/test/shortcuts.test.ts`, `packages/server/test/tabs.browser.test.ts` (new)
- Existing test lines: `background-chip:57`, `canvas:472,540`, `horse:67`, `live:109,132`, `smoke:224,565`, `vibe:95`

## Tests run
- `tabs.test.ts` 6, `shortcuts.test.ts` 14, `tokens.test.ts` 51: pass.
- All app tests: 133 files, 1656 tests, pass.
- Guards (5 files): 48 pass.
- `tabs.browser.test.ts` 1/1 pass. It covers plan cases 1 to 8, plus middle click, arrow keys and Alt+L.
- Browser, run alone: `background-chip` 4, `canvas` 2, `horse` 1, `smoke` 3, `vibe` 7, `memory-page` 1: pass.
- `live.browser.test.ts` 1: failed 2 of 6 runs (a `getAttribute` timeout, then a right-click timeout at `:488`), then passed 4 runs in a row. The other 3 builders were running at the same time, so I think it is load. The `:259-279` overflow checks never failed. Lead: run it once more on a quiet machine.
- `tsc -p .` and `tsc -p packages/app`: clean. eslint on changed files: clean.
- Not red first: I wrote the unit and browser tests before the code but did not run them against the old code. The first browser runs failed on my test setup (token in hash, late Welcome dialog, Playwright matchers), not on the code.
- Not run: `npm run pack; npm run smoke` (the lead's), and the lead's manual Ctrl+T, Ctrl+Tab, Ctrl+2, Ctrl+W presses.

## Screenshots
`spike/tmp/w42-shots/T7/before/` and `.../after/`: `tabs-dark.png`, `tabs-light.png`, `chat-dark.png`, `chat-light.png`. Harness file deleted.

## Done differently
- The tab is a `button role=tab` and the close button is its sibling, not inside it. That keeps the tab's name equal to the chat title, so `Close tab` text never leaks into tab queries.
- The status dot in a tab is `aria-hidden`, with the status in the tab's `title`. A `role="img"` dot would have added the status word to the tab name.
- Besides `select()`, an effect opens a tab for the selected chat when it comes from the address (reload, Back).
- The "New chat" button title still says `Ctrl+O` (it opens the folder window, which has no Alt form). `Rail.tsx` is not in T7's file list, so I left it. `commandBar.ts` hint `Ctrl O` is T11's.
- The test for the harness's own `getByRole('tab', { name: 'Chat' })` needed `exact: true` too; the harness was deleted. `w2-shots.real.test.ts:360` has the same non-exact query and is not in T7's list, so I did not touch it.
