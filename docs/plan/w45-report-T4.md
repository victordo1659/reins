# W45 T4 report: panes, drag to split, restore, keys on the focused pane

## Files changed
- `packages/app/src/Panes.tsx` (new): flat list of panes keyed by pane id and placed by `rects()` percent, split bars (`Grip`), drag with ghost and drop preview.
- `packages/app/src/panes.css` (new): pane placement, focus mark, bar line, `.drop-preview`, `.pane-drag` (both `pointer-events: none`), `user-select: none` on the body while dragging.
- `packages/app/src/App.tsx`: `tabs` state became `layout` state (`setLayout` keeps `layoutRef` current at once); `show`/`select`/`focusPane`/`dropLayout`; close, close others, prune, CHAT_GONE; `pane-next`; `focus-box` uses `#chat-input`; `<Panes>` replaces `.chatcol`.
- `packages/app/src/tabs.css`: `.chatcol` rules are now `.pane`.
- `packages/app/src/shortcuts.ts`: `pane-next` (Alt+\ in a browser, Ctrl+\ in the desktop app, "Next pane") and `CODES.Backslash`.
- `packages/app/test/shortcuts.test.ts`: match and hint cases for `pane-next`.
- `packages/server/test/split.browser.test.ts` (new).
- `docs/plan/w45-report-T4.md` (this file).
- Not touched: `no-kind-branch.allow.json` (the guard passes as is; `App.tsx:497` is unchanged), `layout.ts`, `Grip.tsx`, `ChatTabs.tsx`, `Chat.tsx`, `Composer.tsx`.

## Lead fixes and review items done
- Clicking or focusing inside the focused pane calls nothing. Only another pane goes through `select`. Browser case: Code tab, click in the editor, the tab stays Code and `t=text` stays in the address.
- `selected` follows focus. A drag, a close and a CHAT_GONE or prune that moves focus end in `show(newActive)`. A refused "Discard unsaved changes?" cancels the drop. `split`/`move` already choose the source pane's next tab with `tabs.ts` `close`. Test 1 checks `s=` and the status bar (cost 0.5 is seeded on Bravo only).
- Panes do not remount: one flat list keyed by pane id. A browser case scrolls Alpha's feed up 300 px, splits Charlie off under it, and `scrollTop` is the same (within 2 px).
- Review non-blocking items done: `CODES.Backslash` plus the hint test, `pointer-events: none` on the ghost and preview, `user-select: none` while dragging, focus on the neighbour's tab when a pane closes, the layout write error shown once through `say`.
- On screen: a chat moved to another pane opens at its newest message (it remounts). That is only the plan's note, there is no new text for it on screen.

## Tests run
| Test | Result |
|---|---|
| `split.browser.test.ts` (new) | 1 passed (1 test with all 10 plan cases and the 3 lead cases). Written first, but I ran it only after the code existed. Its first runs failed on test-side mistakes (tab locator, Chai vs Playwright matchers, a click on a bar crossing, a held-turn delete), none on the panes. |
| `shortcuts.test.ts` | 28 passed (the 2 new ones would fail without the rows; I added the rows in the same step as the test) |
| `no-kind-branch.test.ts` (core) | 15 passed, no allow-list change |
| all `core/test/no-*.test.ts` and `server/test/no-*.test.ts` | all passed (kind-branch 30 over 2 projects, style-literal 10 over 2, cli 3, emdash 1, login 13, memory-name 4, provider-name 3) |
| `tokens.test.ts` + `shortcuts.test.ts` | 67 passed (after the last edit) |
| all `packages/app/test` | 138 files, 1722 tests passed (run before the last small prune edit in App.tsx; tokens and shortcuts were re-run after it) |
| `tabs`, `panels`, `unsent`, `command-bar`, `grips`, `media` browser | 1 passed each |
| `chat-actions.browser` | 7 passed |
| `menus.browser` | failed once (line 159: after archiving a tab, focus was not on a tab), fixed, then 1 passed |
| tsc `-p .` and `-p packages/app` | clean |
| eslint on Panes.tsx, App.tsx, shortcuts.ts, shortcuts.test.ts, split.browser.test.ts | clean |

## Done differently, and why
- **Prune after an archive.** `menus.browser` showed that moving the shown chat to the next tab after an archive makes the new Composer grab focus from the tab. An archived chat in a pane that stays now remains on show without a tab, as before. The shown chat switches only when its pane went (focus changed) or the chat is deleted.
- **Test 9 uses Alpha and Echo, not D and B.** Alpha and Bravo are still running at that point and the server waits for a running chat on delete or archive (it hung the test). Alpha has been stopped by the Esc step, so it is deleted; Echo (alone in a pane after Charlie's tab is closed) is archived. Same two cases (delete, archive), same reload check.
- **`afterAll` does not wait on `srv.close()` for more than 5 s.** The test engine frees only the newest held turn, so Bravo's turn can never end. This is test-side only.
- **Bar drag in the test starts a quarter down the bar**, not at its middle, because the vertical bar and the two horizontal bars cross at the middle.
- **`focus-box` and Alt+L** use `#chat-input`, so they reach the focused pane's box. Test 4 checks it in the right pane.
- **Close other tabs** works inside the tab's own pane only (new `keepOnly` in App.tsx).
- **Unfocused panes** get no `restore`, `onState`, `onDirty` or `draft`, only the focused pane does, so a second pane on the same folder cannot overwrite its editor state.
- Not done here: the right-click menu items and command bar items (T5, `more` is not passed) and the small-window mode (T6).
- The `focus-box`-style double confirm on a refused "Discard unsaved changes?" (pointerdown then focus) is guarded by `layoutRef`, which has the new focus at once. I reasoned this from the code and did not test a refused confirm.
- New files are CRLF like their neighbours.
