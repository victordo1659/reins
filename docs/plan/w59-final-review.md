I read the branch's code and tests but ran nothing. I had no git in this session, so I worked from the plan, the reports and the files as they are now, not from a real diff against `origin/main`.

## 1. BLOCKING

**1a. Ending an edit in one window can overwrite text typed in the other.** `packages/app/src/Composer.tsx:139`, `:71`, `:133`
- Window A has the draft "abc" and Edit is open on an older message. In window B, on the same chat, you type "abc and more". A ignores that change because an edit is on.
- When the edit in A is cancelled or sent, A puts back its old "abc" and saves it. B has no focus, so it takes "abc" and "and more" is lost.
- If B had sent "abc" instead, it comes back in both boxes and can be sent twice.
- **Fix:** in `endEdit`, use `setText(readUnsent(id))` and the same text for `setCaret`. In `editSent`, line 71, store `{ ...e.editing.keep, text: readUnsent(id) }`. This is safe because `startEdit` flushes the draft first and nothing is saved during an edit.

**1b. Text typed just before switching windows can be lost.** `packages/app/src/unsent.ts:21`, `:41`, `:59`, `Composer.tsx:133`
- A draft is saved only after 300 ms with no typing. If you type in A and click into B at once, the save arrives when B already has focus, so B ignores it.
- The next key in B saves B's older text, and A takes that. What you typed in A is gone.
- For the same reason, a text sent from A can stay in B if you switch while it is being sent.
- **Fix:**
  - Flush on `blur` as well as `pagehide` (`unsent.ts:59`).
  - Pass `e.oldValue ?? ''` as a second argument to `f` (`:41`).
  - In Composer, take the text when no edit is on and `now.current.text === old || !document.hasFocus()`.

**Checked, nothing blocking:**

| Area | Result |
|---|---|
| Token | It leaves the address at load by `replaceState`, so Back cannot reach it. It is not sent to the server in the address. The desktop app never passes its own address to the outside browser, and the new window's load error does not print it. |
| Desktop window | Only our own origin with `w=1` opens one, and Electron's own child window is always denied. A link in a chat could open an empty Reins window, but with no valid token. Moving to another site is blocked in every window. |
| Layout | A reload reads the window's own copy. The first load after the update falls back to the old saved copy, so no tabs are lost. |
| Limits | No default changed: fix rounds is still 3, the rest are none. |

**Not blocking, but fix in the same pass:**
- **"None" shows as "null" on the board.** `packages/app/src/parallel.ts:53` prints "fixing (try 1 of null)" when Fix rounds is emptied, and "redirected (1 of null)" when directions have no limit. **Fix:** leave out "of N" when the limit is null, and allow null in the type at `:27`.
- **0 in Fix rounds means no limit, but the hint suggests a real 0.** `packages/app/src/settings/limits.tsx:17`. **Fix:** "3 unless you change it. Takes 1 to 10. Empty or 0 is no limit."
- **The mouse wheel may set a limit by accident.** `limits.tsx:46`: browsers can change a focused number box on scroll, and leaving the box saves it. I did not try this. **Fix:** `onWheel={(e) => e.currentTarget.blur()}`.
- **The browser's own history list may keep the token address.** `packages/app/src/api.ts:34`. I did not check this. The address `reins` opens today has the same risk, so I would accept it.
- **The main desktop window can still print the token if its load fails.** `desktop/main.mjs:210`: nothing catches that error, and its text holds the address. It looks older than this branch. **Fix:** the same `.catch` as line 133.

## 2. Alerts with two windows

The main path is right: no alert while another window has focus, and the same tag in both windows when none has. Three gaps:
- **None when nobody looks.** `packages/app/src/App.tsx:140`, `:148`: each window reads the on/off choice only at load. Turn alerts on in A, close A, and B stays silent until a reload. Turned off in A, B still alerts. **Fix:** read `NOTIFY_KEY` inside `tell`, with the same desktop default.
- **Two in one browser.** `packages/app/src/notify.ts:42`, `App.tsx:154`: a failed task with no chat gets an empty tag, so nothing merges the two alerts. **Fix:** `tag: n.sessionId || n.title + n.body`.
- **A failed lock check drops the alert.** `notify.ts:68`. **Fix:** treat an error as "no other window has focus".

## 3. The size script

- **Can text come out?** Not from the engine lines. They hold only numbers, fixed tool names and fixed group names. The test puts marker words in the folder, files, memory, skill, server, tool and message.
- **One loose spot:** `scripts/prompt-sizes.mjs:8` lets through any stderr line that starts with "size " and has plain characters. **Fix:** `/^size [a-z0-9 ()-]+: (\d+ (chars|bytes|tokens)[a-z0-9 .,\/]*|unknown)$/i`.
- **When off:** one environment read per chat and a few true/false checks per call. No sizes are worked out and nothing is written (`packages/server/src/loop/engine.ts:271`, `:382`, `:855`).

## 4. Lead fixes that are not done

- All numbered T1, T2 and T3 fixes are in the code or the reports. The only open part is the older main window case for T2 point 7 (`main.mjs:210`, above).
- **The changelog step is missing.** `CHANGELOG.md:5` has no W59 entry. Add the Limits page, open in new window, the two faults, and archive and delete reaching every window.
- **Two texts still point to the old place of the daily learning limits:** `CHANGELOG.md:14` and `packages/server/src/mods/README.md:704`. Change both to Settings > Limits.

## 5. Tests

**Prove too little:**
- `packages/server/test/windows.browser.test.ts:103-110`: the second window's box is always empty and unused. Add 1a (edit open in A, type in B, cancel in A) and 1b (type in A, switch at once, type in B).
- `packages/app/test/unsent.test.ts:47` checks only which chat the event is for, not when the box takes the text.
- `packages/app/test/parallel-fix.test.ts:32-35` has no case with a null limit.
- `packages/app/test/limits.test.ts` has no case for 0 in Fix rounds.
- `test/desktop-tray.test.ts:205-224` tests the address rule and reads the text of `main.mjs`. Nobody has seen the real second window yet, so the owner should try it in the packaged app.

**Can be deleted:** nothing worth a change.

**Not ready to merge: fix the two ways typed text can be lost (1a and 1b) and add the changelog entry first.**