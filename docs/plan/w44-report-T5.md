# W44 T5 report: the Running page

## Files changed
New:
- `packages/app/src/runningRows.ts`: pure rows from the `/api/running` body; the menu by row kind is a table (`MENU`, `LABEL`).
- `packages/app/src/RunningPage.tsx`: Now and Finished lists, 2 s poll only while mounted and visible, `useRowMenu` (right-click, plus an "Actions" button), log panel, Start now / Wait, Take back control, Stop (chat via `sendCard`, background via `stopBackground`, parallel via `stopAll` with confirm), `say` on every failure, `That chat was deleted.` from `known`.
- `packages/app/test/running-rows.test.ts` (12 tests).
- `packages/server/test/running.browser.test.ts` (1 test, several steps).

Edited:
- `packages/app/src/api.ts` (`runningState`, `backgroundLog`, `takeBack`; `backgroundItems` untouched).
- `Activity.tsx` (`running` side, label `Running`, icon `cycle`), `viewHash.ts` (`SIDES`), `commandBar.ts` (Views list).
- `App.tsx`: import plus the `side === 'running'` branch only.
- `app.css`: three `.runp-*` rules, tokens only.
- `packages/app/test/commandBar.test.ts:33`: Views list now has Running (expected edit from the review).
- `packages/core/test/no-kind-branch.allow.json` (lead's file, see below).

## Tests run
- `running-rows.test.ts`: 12 passed.
- `running.browser.test.ts`: 1 passed (after `npm run build`, `--pool=threads`). It covers: running chat and live background job with elapsed time and cost; the `computer` hold (fixture tool mod, shows `Using the computer`) and Take back control removing it; Open log; Open as tab; Stop on the background row moving it to Finished; Stop on the running chat; no `session` and no em dash in the page text; zero `/api/running` requests for 5 s while the page is hidden, and polling resumes when visible.
- `no-kind-branch.test.ts`: 30 passed (core and core-copy) after the allow list edit. Other `no-*` guards in core and server: all pass (`no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3).
- `tokens.test.ts`: 51 passed. `commandBar.test.ts`: 12 passed.
- All app tests (`packages/app/test`): 136 files, 1697 tests passed.
- Browser: `plain-words`, `command-bar`, `palette`, `schedule-runs`: each 1 passed.
- `tsc --noEmit` for `.` and `packages/app`: clean. eslint on the changed files: clean.

Which failed before my change: `commandBar.test.ts` would have failed on the new Views entry. For the two new test files I wrote the rows module first and then its test, so the unit test was never seen failing. The browser test failed once on a wrong assertion style (`toContainText` is Playwright's, not vitest's), not on the feature. I say so rather than claim fail-first.

## Done differently, and why
- **allow.json:** the helper added only one line (the guard output wraps, so it missed the rest), so I added the other entries by hand under their words (`now`, `stop`, `playbook`). The helper also rewrote some T3 lines from `<` to `<` in the same file. That is noise for the lead: take either side on merge and re-run `allow-sync.py`.
- **"needs you" has no question text:** `/api/running` gives a chat's status, not its open question, so the row says `needs you` and not `needs you: <first line>`. Showing it needs a server field.
- **Playbook name:** the body has only `playbook: true`, so the row says `playbook, working 2m` with no name.
- **Parallel row:** no elapsed time (the body has no start for a run). It shows `n of m tasks running`, its task names and the summed cost of its live task chats.
- **Hold row:** per lead fix 5 the title is the hold's own `words` (the fixture sends `Using the computer`), and the chat title is the second line.
- **Unknown cost:** a chat whose cost is unknown and zero shows `cost unknown`.
- **Actions button:** each row with a menu also has an "Actions" button, since a right-click-only page is out of reach by touch. The right-click menu is tested too.
- **viewHash:** added `running` only; `schedule` is still missing from `SIDES` (not mine; a reload on Schedule goes to Chats, as before).
- Nothing was committed or pushed. No file outside the plan's T5 list was changed except `commandBar.test.ts` (expected) and `allow.json`.
