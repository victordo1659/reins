# W57 F1 report: fixes after the final review

All twelve points are done. One test fails in a file next to the change, and it is not from this task (see below). Nothing is committed.

## The review's points

I checked each in the code. All hold, with one detail on B2: the draft was lost only for Edit on a message that cannot be replaced (no `mark`: old, command or template). Edit on a second replaceable message already kept it.

## What changed

1. B1: `Composer.tsx` refuses Edit while a file uploads, a message is on its way, or voice input records or is written out: "Wait until the file, the recording or the message is done, then edit."
2. B2: Edit on a message that cannot be replaced ends the edit first, so files, skills and template come back.
3. B3: `App.tsx` counts the focused chat as off screen while Changes or a file is over it (status bar words, Inbox count, tab mark).
4. `session.ts` `editRefusal`: "Answer the open question first, then edit."
5. `session.ts`: `recut` starts true when the newest message is an edit with no `engine` row after it. An edit whose turn already ran does not send the memory text again.
6. `session.ts`: the learn pass reads skills in use from live rows.
7. `Composer.tsx`: an edit that is sent while the box is away leaves the draft for the next box, or ends the edit in the box that is back. Files and template come with it.
8. `Rail.tsx`: a row that had the focus gives it to its new copy.
9. `live-rows.ts`: result kept per array in a `WeakMap`, checked against the array length. The only in-place push is in `reduceAll` (`state.ts`), on a fresh copy before it is handed out. Server callers get new arrays from `readLog`. `editFacts` is in a `useMemo`.
10. The `wait` horse is gone: state, CSS, keyframes, halo, and its word in the horse test.
11. CHANGELOG: one line for pins, one for Appearance.
12. Pictures in `docs/plan/w57-shots/`: `edit-bar.png`, `earlier-closed.png`, `earlier-open.png` (1600x900, dark). Two things were crowded and are fixed in `replaced.css`: the two buttons of the edit bar nearly touched, and the rows of an open fold had no space between turns.

## Tests

Seen failing first, then passing:

| Point | Test | File |
|---|---|---|
| B1 | upload, send, recording (3 tests) | `chat-actions.browser.test.ts` |
| B2 | old message while editing | `chat-actions.browser.test.ts` |
| 7 | leave while an edit is sent (the test also comes back before the send ends; that half was not seen failing on its own, since the first half failed first) | `chat-actions.browser.test.ts` |
| B3 | Changes and a file open | `needs-you.browser.test.ts` |
| 4 | open question refuses | `message-edit.test.ts` |
| 5 | memory text after a restart | `message-edit.test.ts` |
| 6 | skill loaded only in a replaced part | `learn-e2e.test.ts` |
| 8 | focus after Pin and Unpin | `sidebar.browser.test.ts` |

Last counts:
- `chat-actions` 14, `needs-you` 3, `sidebar` 2, `horse` 1, `tabs` 1, `live` 1, `palette` 1, `composer-look` 1, `roles-settings` 6: all pass.
- `message-edit` 21, `learn-e2e` 2, `learn-signals` 17, `session` 145, `session-learn-when` 17, `session-learn-log` 11, `session-question` 6, `no-kind-branch` 30: all pass.
- App: `warmAllow` 3, `schedule-page` 26, `seams` 11, `replaced` 9, `plainWords` 15, `points` 23, `parallel-rail` 4, `paneReady` 3: all pass.
- **`session-learn` 20 pass, 1 fails**: "opens both calls with no tools... logs their cost as its own rows". The rows carry `by: 'learn'` (added in W50 T1), and the test, last edited in W40, does not expect it. This task does not touch that code. I left it.

Both typechecks and eslint on the changed files pass. The full suite was not run.

## Done differently, or left for the lead

- One existing test is rewritten. "drops a result that waits to wake the chat" edited while a switch question was open, which point 4 now refuses. It now checks on a bare session that the edit calls `dropWakes` for the hidden job. That is narrower than before: it no longer shows that no wake arrives.
- Point 4 includes the model switch question. A plain message would close that card by itself, but an edit is refused until it is answered.
- `docs/plan/w50-shots/after-running.png`, `after-start.png` and `after-stopped.png` show as changed: a browser test run here rewrote them. **Do not commit them.** I did not restore them (no `git checkout` on files I did not make).
- `docs/` is in `.gitignore`: the three new pictures and this report need `git add -f`.
- `live-rows.ts` has LF endings in the working tree after the rewrite. `core.autocrlf` is true, so the commit is the same either way.
- `no-kind-branch.allow.json`: no lines to add. The guard passes.
- Left out as told: the open fold's redraw, and split panes in a small window.
