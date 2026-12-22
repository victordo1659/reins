# W59 T2 report: several windows and the two faults

Not committed.

## What changed

1. **Layout per window.** `layout.ts` has `windowStore(tab, shared, own)`. `App.tsx` makes it once at load and reads and writes the layout through it. A window opened with `w=1` starts with its one chat and never writes localStorage.
2. **"Open in new window"** is in the chat menu, before Pin, not for an archived chat (`ContextMenu.tsx`, `openChatWindow` in `api.ts`).
3. **Desktop.** `tray.mjs` has `sameOrigin` and `opensWindow`. `main.mjs` has `guard(w)` for every window; our own address with `w=1` makes a normal window, and the handler always answers `deny`. An address of our own origin is never sent to the outside browser.
4. **Alerts.** `holdFocus` and `otherFocused` in `notify.ts`. `tell` reads the notes at once and shows them only when no other window has the focus.
5. **Drafts.** `onUnsent` in `unsent.ts`; `Composer.tsx` takes the other window's text while it has no focus and no edit is on.
6. **Earlier version** is built once per set of rows (`PastRows` in `FeedView.tsx`).
7. **Small window Inbox count.** `Panes` tells `App` when it shows one pane only.
8. **Deleted archived chat** (lead fix 1): the `gone` branch asks about the open chat, not the event's id.

## Tests

Seen failing first:

| Test | Before | After |
|---|---|---|
| app/test/layout.test.ts | 3 new failed (18 passed) | 21 passed |
| app/test/notify.test.ts | 3 new failed (15 passed) | 18 passed |
| app/test/unsent.test.ts | 1 new failed (5 passed) | 6 passed |
| app/test/pastRows.test.ts (new) | 1 failed: built 2 times, not 1 | 1 passed |
| test/desktop-tray.test.ts | 2 new failed (30 passed) | 32 passed |
| server/test/split-small.browser.test.ts | failed: Inbox count not raised | 1 passed |
| server/test/windows.browser.test.ts (new) | failed: no "Open in new window" | see below |

The "no `action: 'allow'`" check is a guard and passed before.

Also run and passing: replaced 9, commandBar 16, menus 12, servedMenus 14, no-kind-branch 30; browser notify 1, unsent 1, menus 1, split-menu 1, archive 1, sidebar 2, list-menus-agents 1, park 1. `node --check` on both desktop files, both typechecks, eslint on the changed files and `npm run build` are clean.

## For the lead

- **windows.browser.test.ts fails on this branch alone, at its last wait** (the second window does not show the front door). That needs T1's `chats` event on delete. I added the DELETE line (`for (const f of pinSubs) f();`) to server.ts for one run, the whole test passed, and I took the line out again. `server.ts` has no diff. The test reloads after archiving, so it does not need the event on close. Run it after the merge.
- **no-kind-branch.allow.json:** no lines needed.

## Differences and limits

- `Panes` got `onOne` as a required prop.
- The test for 5a is in `pastRows.test.ts` (lead fix 2). `replaced.test.ts` is unchanged.
- The two new test files have LF line ends in the working tree (the others are CRLF). The repository stores LF, so the commit is the same.
- The desktop app and its smoke were never started. Two things are for the owner to try in the packaged app: the new window, and alerts with two windows.
