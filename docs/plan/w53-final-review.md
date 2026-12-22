# W53 final review

I read the code and opened seven of the pictures. I had no way to run tests, a build or the app, so test results below come from the task reports. I wrote no plan file, because your brief says to change nothing and I have no write tool here.

## 1. BLOCKING

**Must fix before merge**

1. **The chat list breaks in the narrow sidebar.**
   - **Cause:** `chips.css:7-9` styles every `.strip ul` and `.strip li`. The narrow sidebar is also `.strip` (`Sidebar.tsx:103`), and its slide-out panel sits inside it.
   - **Result:** under 880 px, or with the sidebar hidden, the chats of a folder sit side by side. `app.css:52-53` also moves the Inbox count and the theme button in that panel.
   - **Fix:** write `section.strip ul` and `section.strip li`. In app.css, use `.side.strip > .ibtn, .side.strip > nav .ibtn` and `.side.strip > nav .badge`.

2. **A third of the playbook canvas is blank at 1100x760.**
   - **Cause:** `playbook.css:231` always keeps a 220 px row for the step panel, even when no step is picked. The rule is old, but the wider sidebar now pushes the editor under its 700 px limit.
   - **Result:** you can see it in `t10/playbook-visual-light-1100x760.png`. The "before" picture is fine.
   - **Fix:** put the 220 px row and the 564 px height on `.canvaswrap:has(> .bpanel)`. Without a panel, use one row and `min-height: 340px`. Keep line 235 after it.

3. **Add and Remove on a mod's page cannot be seen.**
   - **Cause:** `chat.css:239` gives every `.acts` `opacity: 0`, and this also hits `ModStore.tsx:116`.
   - **Result:** the buttons work, but stay unseen until they get focus. The old app has the same rule, so this is not new.
   - **Fix:** change the selector to `.msg > .acts`.

4. **Rename does nothing when the sidebar is narrow or hidden.**
   - **Cause:** `App.tsx:686` and `App.tsx:769` start a rename, but the list with the name box is not on the page. Picking Rename inside the slide-out panel also closes the panel (`Sidebar.tsx:108`).
   - **Fix:** at `App.tsx:707`, use `asking={pathBox || renaming !== null}`.

5. **Settings search does not find "Learning".** `settings/index.ts:29` has "learn", but the search needs the whole typed word. **Fix:** add `learning lessons corrections` to the words.

6. **The browser's Back skips a page after Settings.**
   - **Cause:** `viewHash.ts:35` leaves out `set`, so opening Settings replaces the page you came from.
   - **Fix:** add `at.set === to.set` to `newEntry`, remove the cleanup at `App.tsx:419`, and update the viewHash test.

**Check by hand**

7. **Scrolling up may throw you back to live.** I have not reproduced this.
   - **Cause:** `Chat.tsx:339` treats any rise in scroll position near the old end as "the person scrolled down". A turn above that takes its real size can cause the same rise.
   - **Fix:** count it only after a real wheel, key or touch move down.

**Smaller bugs**

8. **Opening "Worked for ..." on the last turn can push it off screen.** While live, any size change jumps to the end (`Chat.tsx:317`). **Fix:** leave live when a person opens a fold.
9. **Inbox numbers can differ.** The page counts the queue question (`InboxPage.tsx:53`), but the badge does not (`App.tsx:694`). That question also shows as a toast. **Fix:** use one count for both.
10. **Wrong end words in the running strip** (`runningHere.ts:11` and `33-38`). A paused run says "done", a run you stopped says "failed", and a helper always gets a tick. **Fix:** show the real end word.
11. **An open log closes about 5 s after its job ends** (`RunStrip.tsx:73`). **Fix:** `if (!busy && !shown) return null`.
12. **A parallel chip opens Agents without picking that run** (`RunStrip.tsx:81`). **Fix:** pass the run id.
13. **"Stop all?" stays armed with no time limit** (`RunStrip.tsx:112`). **Fix:** disarm it after a few seconds.
14. **The folder box opens the narrow sidebar only once.** `App.tsx:509` sets `pathBox` and nothing clears it. **Fix:** clear it after Start.
15. **Run shows twice in a pane under 440 px.** `app.css:82` hides the button, but `chat.css:76` loads later and shows it again. **Fix:** use `.titlebar > button.rlbtn:has(.rltx)` there, so Playbook and Files stay.

**Looked at and fine**
- **Folding:** errors, refusals, questions and shown pictures stay visible. Failed calls are counted on the button, and failed or stopped turns stay open. Only pictures the AI did not mark as shown are folded.
- **Stop:** I found no double Stop. A playbook has one, on the run line.

## 2. Gone and not listed as dropped

- **Close in Settings**, which took you back to where you were. The Back fix (item 6) covers most of it.
- **The last output line of a background job, in the chat.** It is now only in the log, Agents and Running. Put it in the chip's `title` (`RunStrip.tsx:106`), or list it as dropped.

## 3. Lead notes not done

- **T6:** I found nothing missing.
- **T10:** the failure on a slow computer was never reproduced. The fix is proven only with a hand-made height change.
- **T12, background names:** they still show the raw command, such as `& 'D:\nodejs\nod...` (`agents.ts:101`). T12's report says so.
- **T12, Settings > Memory:** it still uses two cards, not one.
- **T12, costs:** Agents shows `$0.0000` beside `<$0.001` in the t10 picture. `ParallelGroup.tsx:65`, `StepChips.tsx:34` and `NodeWindow.tsx:51` still use the long form. **Fix:** use `brief`.
- **T12, pictures:** `w53-shots/after/` is not in this worktree. The newest set I could check was t10, so some of its faults may be fixed since.

## 4. Keyboard and screen reader

- **Opening a Settings section loses focus** (`Settings.tsx:15-19`). Mods, Schedule and Memory move it to Back. **Fix:** do the same here.
- **The slide-out sidebar is called a dialog but does not take focus**, and Esc does not give it back (`Sidebar.tsx:104-109`). **Fix:** focus the panel on open and the panel button on close.
- **Light contrast is a little low.** "No chats yet" (`Rail.tsx:70`, `app.css:114`) is about 4.27 to 1, and 4.5 is needed. **Fix:** use `--t2` for `.rail .hint`. I found no clear problem in dark.
- **An open Memory note is not in the address**, so reload or the browser's Back loses it. **Fix:** use `d`, as other pages do.

## 5. Speed

- **`RunStrip.tsx:22-30`:** every pane sends two requests every 3 s, even when nothing runs or the window is hidden. The old chip sent one. **Fix:** pass in the parallel list App already has, and use `usePoll` from `RunRow.tsx`, which stops when hidden.
- **`RunStrip.tsx:31`:** it walks all rows of the chat on every render, and every second while busy. **Fix:** `useMemo` on the rows.
- **`Chat.tsx:146`:** it builds the run again beside the cached one. **Fix:** use `runOf(sess)`.

The last two matter most in long chats. I did not measure them.

## 6. Tests that prove too little

- **`look-shots.browser.test.ts:164-167`:** "two-panes" presses Ctrl+\, which means "Next pane", not split. Both two-panes pictures I opened show one pane. **Fix:** use the "Split right" command, then wait for two panes.
- **The same file:** it did not catch the blank canvas. **Fix:** check that the canvas reaches the bottom of the editor.
- **`sidebar.browser`:** it only waits for the "Chats" list, so item 1 passes. **Fix:** check that two chats sit one above the other.
- **`settings.browser.test.ts:146`:** the Memory limit went from 2 screens to 3, and Safety and Roles from 1 to 2. The reason is written there, but the test no longer guards "few things per page".
- **`background-chip.browser`:** it checks that a mark exists, not whether it is a tick or a cross.
- **`stick.browser`:** it has no case for scrolling up past turns that change size.
- **`clicks.browser`:** it has never been seen to fail. Test it once against the hidden Add button.
- **Full browser suite:** T12 did not run it, and some of its page tests ran before its last CSS fix.

## 7. What can be deleted

- The `parked` prop of `InboxPage`, which is always null (`App.tsx:743`).
- The `.sidehead > .anchor` rules (`app.css:67-69`). I found no use of them.
- The `opacity: 1` override at `agents.css:33`, after item 3 is fixed.
- `withoutSet` (`viewHash.ts:27-32`), after item 6 is fixed.
- Double folder-name helpers in `TitleBar.tsx:9` and `FilesSide.tsx:10`. Use `folderName` from `state.ts:187`.
- The error-to-words helper, repeated in at least seven files. Keep one.
- `count` in `feedGroups.ts` and `plural` in `SchedulePage.tsx` do the same job. Keep one.
- The comment at `FeedView.tsx:40` about search hits, which is not true.

**Not ready to merge: items 1 to 6 are faults a person will hit, and each has a small fix; after that, check item 7 by hand and run the full browser suite once.**