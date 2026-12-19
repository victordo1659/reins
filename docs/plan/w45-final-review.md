# W45 final review

I could only read, so I reviewed the files at HEAD and did not run `git diff` or any tests. There was no Write or ExitPlanMode tool, so the whole review is in this message.

**Verdict: merge after fixes.** All four lead fixes hold. Three small problems remain.

## BLOCKING

**1. Back or Forward can show one chat in two panes and reload a pane that did not move** (checked in code)
- **Evidence:** The Back/Forward handler calls `setSelected(at.s)` directly (`App.tsx:373`). Only a later effect moves the layout focus to that chat's pane (`App.tsx:469`). In the render between them, the focused pane draws `sess` (`App.tsx:648`) while the chat's own pane also draws it (`App.tsx:651-654`). So for one frame:
  - two Chats and two Composers exist for the same chat;
  - the old focused pane's chat reloads twice and loses its scroll, which breaks lead fix 3.
- The same thing happens at load when the hash names a chat in a pane that is not focused. The other direct `setSelected` calls are at `App.tsx:271` and `:467`.
- **Fix:** Add one guard where the panes are drawn, so every path is covered. At `App.tsx:648`:
  `const cur = on && (!selected || (paneOf(layout, selected) ?? p) === p) ? sess : st.sessions[pane.active ?? ''];`
- Add a test case: focus pane 1, go Back to an entry whose `s=` is in pane 2, and check that the `.sx-feed` `scrollTop` of pane 1 is unchanged.

**2. The chat header breaks in a quarter pane** (checked in code and in `w45-four.png`)
- **Evidence:**
  - `.crumb .s` shrinks (`app.css:50`) but `.crumb .p` does not, so the folder name stays whole and the chat title is cut to "Alpha ...".
  - `.rlbtn` has a fixed height (`app.css:56`) but no `white-space: nowrap`, so "Run other" wraps out of the button (`TitleBar.tsx:28`).
- **Fix:** Use a container query on the pane, and drop or fold things in this order:
  1. Always:
     - `.pane { container-type: inline-size }`;
     - `.titlebar > button { white-space: nowrap }`;
     - `.crumb .p { flex-shrink: 4; min-width: 0; overflow: hidden; text-overflow: ellipsis }`, so the folder name gives up space before the title.
  2. `@container (max-width: 640px)`:
     - hide the folder name and the chevron (`.crumb .p, .crumb .ico`); the folder stays in the `title` tooltip;
     - show Run as its play icon only, with `aria-label="Run <name>"`;
     - set `.seg { margin-left: 0 }`.
  3. `@container (max-width: 440px)`: move Run into the More menu as "Run <name>", and keep the Chat/Playbook switch and More.
- Add a test at 1280x800 with four panes: the `.titlebar` height equals `--h-title`, and `.crumb .s` is wider than `.crumb .p`.

**3. Keyboard focus is lost after a drop or when a pane goes away** (checked in code)
- **Evidence:** A drag starts with a press on the tab button, which takes focus. After the drop, that button has been redrawn elsewhere and focus falls to the page body. `dropLayout` (`App.tsx:335-340`) has no `refocus`. Only the menu and command bar paths call it (`:521`, `:528`).
- The same happens when a pane's only chat is archived from the title bar or deleted: the prune path (`App.tsx:467`) does not refocus. Closing the last tab of an unfocused pane with its x button also loses focus (`App.tsx:485`).
- With focus on the body, Esc stops the focused chat (`Chat.tsx:161`), so this has a side effect too.
- **Fix:**
  - Call `refocus(a)` at the end of `dropLayout`, and remove the calls at `:521` and `:528`.
  - In the prune effect, when `order(l).length < order(before).length`, call `refocus(l.panes[l.focus].active)`.
  - In `closeTab`, when the pane went, focus the active tab of the focused pane.

## Lead fixes and the brief's checks

- **Clicks in the focused pane change nothing:** holds (checked in code). `Panes.tsx:121` checks against `lay.current.focus`, and the test at `split.browser:132-139` would fail without that guard.
- **`selected`, the hash and the status bar follow the focused pane:** hold, apart from blocking 1 (checked in code).
  - Code: `dropLayout` `App.tsx:335-340`, `focusPane` `:330-333`, `closeTab` `:480-492`, CHAT_GONE `:259-277`, prune `:457-468`.
  - Tests: `split.browser:127-128` and `:223`.
  - A refused "Discard unsaved changes?" cancels the drop (`App.tsx:337`). This is in the code but no test covers it, as the T4 report says.
- **Panes that do not move never remount:** holds (checked in code), apart from blocking 1. Panes are one flat list keyed by pane id (`Panes.tsx:115-119`). Scroll is tested at `split.browser:162-171`.
- **Side grip at 1360 px and below:** holds (checked in code). The narrow width is now a variable (`app.css:123-125`), the grip reads the width in use (`Grip.tsx:42,46`), and `grips.browser:88-90` checks the alignment.
- **Keys and Esc act on the focused pane only:**
  - Esc is limited to the focused chat (`Chat.tsx:157`) and skips during a drag (`:163`). The keys use `tabsRef` from the focused pane (`App.tsx:475,500-502,548`). The test at `split.browser:205-258` checks exactly one stop, for A. (checked in code)
  - Desktop shell (from reading only): there is no desktop package here. The desktop app uses the same handlers through the Ctrl rows (`shortcuts.ts:10-18`), but no test presses Ctrl+\ or Ctrl+Tab with panes.
- **Two panes showing the same chat:** `openIn` refuses a copy (`layout.ts:34-42`) and `readLayout` drops repeated ids (`layout.ts:200-204`). The only gap is blocking 1. (checked in code)
- **A saved layout naming a deleted or archived chat:** handled by `prune` (`layout.ts:122-131`) and the effect at `App.tsx:457-468`, tested at `split.browser:297-309`. That test archives through `/close`; I assumed that route archives the chat and did not check it. (checked in code)
- **A pane whose last tab closes:** `closeIn` and `removePane` handle it (`layout.ts:53-76`), and the neighbour's tab gets focus (`App.tsx:490`). (checked in code)
- **Small windows:** `Panes.tsx:106,123` and `panes.css:9-12`, tested in `split-small.browser`. (checked in code)
- **Accessibility:** every split bar and grip has `role="separator"`, a name, a value, arrow keys, Home, End and Enter (`Grip.tsx:19-33`). The focus mark is shown (`panes.css:6`), and focus is visible on a bar (`grip.css:6`). Focus after a move or close is covered in blocking 3. (checked in code)

## Non-blocking

- **The confirm can ask twice or at an awkward time** (from reading only). The section has both `onPointerDown` and `onFocus` (`Panes.tsx:121`). After a refused "Discard unsaved changes?", the focus event asks again. A press on a tab in another pane opens the confirm during the press, in the middle of a drag. Fix: ignore `onFocus` while a press is in progress (set a ref on pointerdown), and leave tab presses to the click and the drop.
- **Esc after a refused confirm** (checked in code). Keyboard focus stays in the other pane, and `t.closest('.sx-feed')` matches any pane's feed, so Esc stops the focused pane's chat (`Chat.tsx:161`). Also require that `t.closest('.pane')` is `.pane.on`.
- **Closing a tab while the focused pane shows an archived chat** (checked in code). That chat has no tab. If the pane's last tab closes, the pane goes away but `selected` stays (`App.tsx:485`). Call `show` when `r.layout.focus !== l.focus`.
- **Hidden panes in a small window use `display: none`** (`panes.css:9`). The plan says their scroll is kept, but nothing tests it, and T6 says it may reset. Use `visibility: hidden` with `inert`, or add a scroll check to `split-small`.
- **All split bars share one name, "Resize panes"** (`Panes.tsx:128`). With three bars a screen reader cannot tell them apart. Name them by the panes they sit between.
- **Page order and pane numbers can differ** (`Panes.tsx:115`). Panes are drawn in the order they were made, so after a split left or up, Tab order and screen reader order differ from "Pane N". This is the cost of never remounting a pane. Write it down.
- **Dead code:**
  - `layout.ts:29` `focusPane` is not used. App has its own function with the same name (`App.tsx:330`).
  - `tabs.ts:29` `prune` and `tabs.ts:38` `writeTabs` are only used by tests now.
  - `reins-tabs` is never cleared after the move to `reins-layout`.
- **Duplicated helpers and numbers:**
  - `Panes.tsx:9` `under` repeats `layout.ts:22` `leaves`; export one.
  - The room sizes 560 and 400 appear at both `Panes.tsx:61` and `App.tsx:517`; put one constant in `layout.ts`.
  - `commandBar.ts:61` writes `4` instead of `MAX_PANES`.
  - `keepOnly` (`App.tsx:479`) is layout logic outside `layout.ts` and has no test.
- **The pane width is saved on every pointer move** (`Panes.tsx:129` with `App.tsx:472`). Save it in `onDone` instead.
- **The side panel's minimum width is 160** (`panels.ts:47`), but the plan says 180.
- **Name guard (no-kind-branch):** I saw no code renamed to get past it in the new files, and the reports say no allow-list change was needed (from reading only).

## Unverified

- I read the final files, not the diff, so I cannot say whether existing tests (`tabs.browser`, `menus.browser` and others) were weakened.
- I ran no tests and relied on the counts in the reports. The T4 and T5 browser tests were not seen failing before the code was written.
- No test covers a refused "Discard unsaved changes?" during a drag, the desktop Ctrl+\ key, or scroll in small-window mode.
- `w45-four.png` is 1440x900, not 1280x800, so a real quarter pane at 1280x800 will be narrower still.