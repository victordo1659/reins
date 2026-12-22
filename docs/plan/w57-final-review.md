# W57 final review

I only had search and read tools. `git diff` could not be run, so I compared by reading the files and their W57 marks. I ran no test, build or app, and every finding comes from reading the code. I changed no file.

## 1. Blocking

The server side of the edit holds. By reading, the model does not get replaced messages after:
- a restart, or a compression before or after the edit
- Stop while queued
- an edit of an edit
- an edit in a second window (the second one is refused with 409)
- a helper, review or learn pass that starts after the edit

Background work is stopped only after every refusal check and after the new row is read back (`packages/server/src/session.ts:2001-2012`). The log is only added to. The blocking points are all in the app.

**B1. An edit can be sent by itself, or lose a file.** `startEdit` (`packages/app/src/Composer.tsx:137`) does not check for work in progress.
- **Send during an upload, then Edit:** when the upload ends, `Composer.tsx:155` sends the half-made edit and cuts the chat.
- **Edit during an upload:** the file joins the edit (`:199`) and is missing from the draft that comes back.
- **Edit while a normal Send is on its way:** the end of that Send clears the edit's files and skills (`:271-273`). The text already sent comes back later as the "draft".
- **Edit while voice input is recording or being written out:** the words land in the edit, not in the draft (`:217-225`).

Smallest fix, as the first line of `startEdit.current`:
```ts
if (uploading || sending || rec !== undefined || transcribing) return flash('Wait until the file, the recording or the message is done, then edit.');
```

**B2. Pressing Edit on an old message while editing loses the draft.** `Composer.tsx:138` ends the edit without giving anything back. The person's text, files, skills and template are gone, and the first edit's files and skills stay in the box. Fix: call `endEdit()` there instead of `setEditing(undefined)`. As before W57, the old message's text then replaces the draft text, but files, skills and template are safe.

**B3. "Needs you" is hidden while Changes or a file is open.** See item 4.

**Not blocking**
- **An open question can be folded away.** A background helper started before the message can ask while the person edits. `editRefusal` (`session.ts:1987`) checks only `busy`, and `begin()` (`:1861`) leaves a helper's card open. After Send, the card sits inside the closed "Earlier version" while the chat still says "Needs you". Fix, in `editRefusal`: `if (pending.size) return conflict('Answer the open question first, then edit.');`
- **Memory text after a restart.** If Reins restarts between the edit's row and its turn, `recut` starts as false (`session.ts:359`), so memory text from the replaced part is not sent again (`:1067`). Fix: start `recut` as true when the newest `message` row has `replaces`.
- **The learn pass still sees names of skills used in the replaced part** (`session.ts:2644`). Fix: `inUse(liveRows(rows))`.
- **A review or learn pass already running when the edit is sent** finishes with the old text. The plan accepts that saved memory stays, so I would leave it.
- **Leaving the chat while an edit is being sent** brings back edit mode for a message that is already replaced (`Composer.tsx:118-122`). Send then gives 409, and Cancel gives the draft back. Fix: `edits.delete(id)` when the send succeeds and the box is gone.

## 2. Pins

- **Good:** another window, archive and undo, delete, and an old database (`packages/server/src/store.ts:330`). A second Pin keeps the chat's place.
- **Keyboard focus is lost after Pin or Unpin.** The focus returns to the row (`packages/app/src/ContextMenu.tsx:53`), then the row moves to another list (`packages/app/src/Rail.tsx:72-76`), is made again, and the focus falls to the page. Fix: focus the row's button again after it moved.

## 3. Appearance

- I found no fault in popups, menus, dropdowns, side grips, pane drags, canvas drags, wires, the wheel or canvas menus. Rects and pointers go through `zoom.ts`, and `elementFromPoint` gets the raw window point (`Panes.tsx:57`, `CanvasView.tsx:244`).
- The bigger sizes from 1500 px are kept, with their icon rules (`packages/app/src/tokens.css:26-43`).
- "Same as Windows" changes live, and only while it is the saved choice (`packages/app/src/theme.ts:33-35`).
- The browser test runs the pointer checks at 1600 px only. At 900 px it checks only that the page fits.

## 4. "Needs you"

- **Another page or another chat:** the cue is there.
- **Blocking (B3): Changes or a file open in the chat.** `packages/app/src/Chat.tsx:376-377` then draws only that view, with no question card, no run line and no hidden status. `packages/app/src/App.tsx:710-712` still counts the chat as on screen, so the status bar words, the Inbox count and the tab's mark are gone too. Only the sidebar row is left. With the sidebar folded there is nothing, also for a screen reader.
  Fix: in `App.tsx`, count the focused chat as on screen only when `tab !== 'chat' || (changed === null && file === null)`. Use that for `onScreen` and for the status bar (`:806`), and pass it to `ChatTabs` for `asksHere` (`ChatTabs.tsx:43`).
- **Small: split panes in a small window.** Only one pane shows (`Panes.tsx:114`), but `App.tsx:712` counts all of them as on screen, so the Inbox count leaves out a hidden chat. Its sidebar row still says it. This can wait.

## 5. Lead fixes and notes not done

- All the lead fixes I could check by reading are in place. T1 point 4 has the restart gap from item 1.
- **CHANGELOG:** only the edit entry is there (`CHANGELOG.md:7`). T5 asked for a pins entry. Appearance has none either. Add one line for each.
- **The five changed pictures** `docs/plan/w50-shots/after-*.png` were still changed in the status I was given. Throw them away and do not commit them.
- **The unused `wait` horse** is still there (`packages/app/src/Horse.tsx:9`, `horse.css:26-30`).
- **Pictures:** there are none of the edit bar or the fold.
- I did not check the lines of the allow list.

## 6. Speed with long chats

- **While a reply streams:** the rows are a new array for each batch, up to once every 16 ms (`App.tsx:211`). Each time, every shown chat works out the live rows about four times: `Chat.tsx:124`, `:125`, `:127` and `:154`. The status bar does it once more (`StatusBar.tsx:26`). With no edit, each is one quick pass that returns the same array. With edits, each one filters the whole log.
  Fix: remember the result per array with a `WeakMap` inside `liveRows` (`packages/server/src/live-rows.ts:16`). This is safe only if a rows array is never added to in place, so check the server's callers first.
- **While editing:** `editFacts` runs again on every draw of the bar, so also on key presses (`packages/app/src/replaced.tsx:59`). Fix: `useMemo` on `[sess, runs, seq]`.
- **An open fold** builds its old feed again on every draw (`packages/app/src/FeedView.tsx:198-207`). This can wait.
- **Server:** fine. Saving does not read the whole log.

## 7. Tests and what to delete

**Tests that prove too little**
- No test for Edit during an upload, a send or a recording, or for Edit on an old message while editing. Add one browser test for B1 and one for B2.
- `needs-you.browser.test.ts` never opens Changes or a file. Add that check for B3.
- The pin test uses only the mouse (`sidebar.browser.test.ts:185-197`). It does not check where the focus goes.
- No test for the memory text after a restart.
- By the reports, some new tests were never seen to fail without the feature, and the full suite was never run in one go. Run it once before the merge.

**Can be deleted**
- `'wait'` in `HorseState`, `horse.css:26-30`, the `w-lift` and `w-halo` keyframes (`horse.css:51-58`), and the `halo` circle with its rule (`Horse.tsx:28`, `horse.css:6`). Take `wait` out of the pattern in `horse.browser.test.ts:96` as well.

**Not ready to merge: fix B1, B2 and B3 (all small, all in the app), then run the full suite once.**