I'm done reading and the review is below. I used Read, Glob and Grep only and changed nothing. I couldn't write the plan-mode file because no Write tool was available, so the whole review is in this message.

# W45 plan review

**Verdict: build after fixes.** The model, the waves and the tests are sound. Four problems would ship visible bugs.

## BLOCKING

**1. Clicking inside the focused pane resets it** (checked in code)
- **Evidence:** Plan T4 step 5 says the pane section's `onPointerDown`/`onFocus` calls `select(active)`. `select` (`App.tsx:298-308`) skips `leave()` when `id === selected`, but it still runs `setChanged(null)`, `setSide('sessions')` and `setTab('chat')`. So any click or focus inside the focused pane would:
  - close the Changes view;
  - throw the user out of the Playbook Visual or Code view;
  - flip the Playbooks side panel to Chats.
- **Fix:** In T4 step 5, call `select` only when `paneId !== layout.focus`. Add a T4 browser case: the focused pane is on the Code tab, click in the editor, and the tab stays Code and `t=` stays in the hash.

**2. `selected` and the focused pane can disagree** (checked in code)
- **Evidence:** T4 step 6 says "Pointerup calls `split` or `move`", which changes only the layout. `selected` (`App.tsx:67`) is not updated. Neither is `sess` (`:473`), which drives the StatusBar, `commands().stop` (`:497`), `newHere` (`:444`) and the hash. Example: drag tab B out of a pane whose active chat is A. The new pane is focused, but Esc, Stop, Ctrl+T and the status bar still mean A. The move also skips `leave()`, so unsaved Playbook changes are lost without the "Discard unsaved changes?" ask.
- **Fix:** Every layout change that moves focus (drag split or move, the menu, the command bar, closing a pane, prune) ends with `select(newActive)`. A refused `leave()` cancels the drop. When `split`/`move` takes a tab out of a pane, they should use `tabs.ts` `close` (`tabs.ts:12`) to pick that pane's new active tab. In T4 test 1, also assert that the hash `s=` and the StatusBar name B.

**3. Splitting remounts the panes that did not move, so they lose scroll and composer state** (checked in code)
- **Evidence:** T4 step 6 draws the tree as nested flex boxes (`a`, `Grip`, `b`). A split turns a leaf into a nested box, so React remounts the target pane's `Chat`. Closing a pane remounts its sibling the same way.
  - `stick` resets to true (`Chat.tsx:45`), so the log jumps to the bottom (`:205`).
  - Open knots (`:56`), `RestorePreview` (`:61`) and in-flight uploads and media chips (`Composer.tsx:68-69`) are lost.
  - The brief asks for scroll to stay right. T4 test 6 checks only unsent text, which survives anyway because of the flush on unmount (`Composer.tsx:95`).
- **Fix:**
  - T1 adds a pure `rects(l)` giving each pane's and each bar's position in percent.
  - `Panes.tsx` draws the panes as one flat list keyed by pane id, placed absolutely. Only a chat that actually moves remounts.
  - §1 says plainly that a chat moved to another pane opens at its newest message.
  - Add to T4: scroll pane A up 300 px, split C off A, and A's `.sx-feed` `scrollTop` is unchanged.

**4. The side panel handle is in the wrong place at 1360 px and below** (checked in code)
- **Evidence:** `app.css:123-125` sets a literal `200px` column, while `--w-side` stays 256 (`tokens.css:15`). `SideGrip` sits at `calc(var(--w-bar) + var(--w-side))` and its value starts at 256. Until the first drag, the handle floats 56 px into the main area, and the first drag jumps the panel by 56 px.
- **Fix:** In T2, make `:124` `@media (max-width:1360px) { :root:not([data-side-w]) { --w-side: 200px } }` instead of the grid line. Add to the T2 browser test: at 1300 px, the undragged grip's left edge equals the right edge of `nav[aria-label="Chats"]`.

## Non-blocking

- **Code facts** (checked in code): all hold except these small slips.
  - `KeysDialog.tsx:18`, not `:17`.
  - `tabs.browser` does not use `#chat-input`. It checks `.composer textarea` (`tabs.browser.test.ts:118`). The only test users of the id are `media.browser.test.ts:98` and `app/test/warmAllow.test.ts:32`. The default `focused = true` keeps both working.
  - The allow-list lines `App.tsx:497`, `commandBar.ts:23` and `:36` are exact (`no-kind-branch.allow.json:1665-1670`).
  - Ctrl+W is truly absent (`shortcuts.ts:6-23`). The plan is right to correct the brief.
- **The new key's hint will read "Alt Backslash"** (checked in code). `label` falls back to the raw code (`shortcuts.ts:34-35`). T4 must add `Backslash: '\\'` to `CODES` and a hint assertion in `shortcuts.test.ts`.
- **Drag hit test** (from reading only):
  - The `.pane-drag` ghost and `.drop-preview` need `pointer-events: none`, or `elementFromPoint` hits them instead of the pane.
  - Add `user-select: none` on the body while a drag is live.
- **Keyboard focus after a move** (checked in code). The menu returns focus to its opener only if it is still connected (`ContextMenu.tsx:66`). After "Move to pane N" or "Split right" the opener has been remounted elsewhere, so focus drops to the body. Focus `ctab-<id>` after the move, and assert it in the T5 Shift+F10 case.
- **Closing a pane's last tab** (checked in code). Focus goes to the rail's "New chat" button (`ChatTabs.tsx:21`) rather than the neighbour pane. Focus the neighbour's active tab instead.
- **A hand-edited layout** (from reading only). `readLayout` should also drop a chat id that appears in a second pane, or `ctab-<id>` repeats in the page. Add a T1 read case for it.
- **A storage error at import** (from reading only). If `readSizes` fails while `panels.ts` applies sizes at import, `say` fires before App listens (`App.tsx:263`). Say it from the first `setSize` instead.
- **T4 is large for one session** (from reading only). It covers the App state rewrite, `Panes`, the drag and a 10-step browser test. Consider splitting it into T4a (state, flat render, keys, restore) and T4b (drag and preview), run in sequence, since both touch `Panes.tsx`.
- **File collisions** (checked against the tables). None inside a wave:
  - Wave 1: T2 owns `App.tsx` and the CSS files, T3 owns `Chat.tsx`, `Composer.tsx` and `ChatTabs.tsx`, T1 owns only new files.
  - Wave 3: T5 owns `App.tsx` and `commandBar.ts`, T6 owns `Panes.tsx` and `panes.css`.
- **Tests** (from reading only). The real-drag cases (T4 tests 1-3 and 7, T2 drag) and the Esc stop count (T4 test 5) would fail if the feature broke. Existing tests keep their meaning: `getByRole('tablist', { name: 'Open chats' })` still matches "Open chats, pane N" because Playwright matches part of the name. The only gaps are the cases added in blocking 1 to 4.
- **Plain words, tokens, "Saved." and shown errors** are covered (checked in code):
  - "pane" and "split" pass `plainWords.test.ts:138`;
  - `--w-pb` is defined in `tokens.css`, so `tokens.test.ts:114-120` passes;
  - 8 px and 1 px are on the grid (`tokens.test.ts:143`);
  - layout is not a setting, so it needs no "Saved.";
  - write errors go through `say`.

Summary:
1. Verdict: build after fixes.
2. Blocking 1: a click in the focused pane resets the tab, side and Changes view.
3. Blocking 2: `selected` drifts from the focused pane after a drag or menu move.
4. Blocking 3: nested flex boxes remount panes that did not move and lose their scroll.
5. Blocking 4: the side panel handle sits 56 px off at 1360 px and below.
6. The code facts hold, apart from two small line and test-name slips.
7. No two tasks in a wave edit the same file.
8. The real drag tests would fail if broken; add the four cases above.
9. Add `CODES.Backslash`, `pointer-events: none` on the ghost and preview, and focus fixes after a move or a pane close.
10. Consider splitting T4 in two.