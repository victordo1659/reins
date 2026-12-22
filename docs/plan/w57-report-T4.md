# W57 T4: edit a message, app side

Done, except one thing for the lead: the guard fails until the allow list line below is swapped. Both typechecks and eslint on the changed files are clean. Nothing is committed.

## What changed

- **Edit** on a message with `mark` puts its text, files, skills and tags in the box. The box's text, chips, files and template chip are set aside and come back after Send or Cancel. Send posts `replaces`. A refusal keeps the text and stays in edit mode. A message without `mark` does what Edit did before, and its tooltip says so.
- New `replaced.tsx` and `replaced.css`: the bar over the box and the fold line. The bar has the file line with **Put files back...**, the background work that stops, and a parallel run that was started after the message and still runs.
- The fold draws the old rows only when open, without Edit, Resend or Retry. Ranges that touch make one fold. A search hit inside one opens it.
- `runView` and `usageOf` read live rows only, and so do the feed and Retry.
- While editing: the unsent text is not written over, unsent cards are not put back in the box, and **Now** is hidden.

## For the lead: `no-kind-branch.allow.json`

Swap this line of `packages/app/src/Composer.tsx` (entry `now`). Old:

    {busy && text.trim() && <button className="cchip" disabled={sending} onClick={() => void card('now')}>Now</button>}

New:

    {busy && !editing && text.trim() && <button className="cchip" disabled={sending} onClick={() => void card('now')}>Now</button>}

With the list as it is, the guard has 28 passing and 2 failing (the same case in two projects), and this line is all it names.

## Tests

Seen failing before the code:

- `packages/app/test/replaced.test.ts` (new, 9 tests): the file could not load, `replaced.js` did not exist, so no single test was seen failing on its own.
- `paneReady.test.ts`: the changed Edit event test (1 of 3).
- `chat-actions.browser.test.ts`: the two new Edit cases with a bar (2 of 9).

Not seen failing: "no Edit while the chat works" (old behavior), and the two steps added to the first Edit case after the code was written (the edit goes on after a visit to the Playbook tab; a search hit opens the fold).

All passing, run one file at a time:

| File | Passed |
|---|---|
| replaced | 9 |
| paneReady | 3 |
| chat-actions.browser | 9 |
| composer-look.browser | 1 |
| chat-look.browser | 1 |
| needs-you.browser | 2 |
| live.browser | 1 |
| chat-search.browser | 1 |
| usage | 31 |
| runState | 48 |
| runLine | 13 |
| feed | 50 |
| feed-groups | 16 |
| growthRows | 12 |
| shortcuts | 16 |
| state | 29 |
| unsent | 5 |
| run-strip | 4 |
| plainWords | 15 |
| rowClass | 4 |
| row-keys | 2 |
| registry | 21 |
| m3-task-Z-rows | 3 |
| stepStatus | 28 |
| elapsed | 3 |
| chatEffort | 15 |
| find | 3 |
| palette | 18 |

`composer-look`, `chat-look`, `needs-you`, `live` and `chat-search` were run before the last change to `chat-actions.browser.test.ts`; no app code changed after them. The full suite was not run. No pictures were taken of the bar or the fold.

## Done differently, or worth knowing

- An edit stays when the box goes away (another tab or chat), in memory only. A reload gives the person's own unsent text back.
- The bar gives no file count when a restore point is missing or cut short. A job that left no point row is only guessed: the newest point before the message failed and tools ran after it. With restore points off there are no rows, so there is no file line.
- The file line goes away once the files are put back, and comes back after Undo restore.
- The fold counts the person's messages and the AI's text replies.
- No new CHANGELOG line: T1's entry covers editing.
- Running `live.browser.test.ts` rewrote five pictures in `docs/plan/w50-shots/`. I left them; do not commit them.
- The new files have LF line ends (`core.autocrlf` is true). Edited files keep CRLF.
