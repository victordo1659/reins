# W11 Task A report: notifications

## Files changed (mine only)
```
 M packages/app/src/App.tsx
 M packages/app/src/StatusBar.tsx
 M packages/app/src/agents.ts          (added `export` to stateOf, nothing else)
 M packages/app/src/notify.ts
 M packages/app/test/notify.test.ts
?? packages/app/src/notify.css
?? packages/server/test/notify.browser.test.ts
```
`git diff --stat` (tracked files): App.tsx 23, StatusBar.tsx 8, agents.ts 2, notify.ts 20, notify.test.ts 64; 100 insertions, 17 deletions.
Line endings: all files are CRLF in the working tree (the index is LF, autocrlf); I kept CRLF, no BOM, and checked no lone LF.
No U+2014 or U+2013 in my files. `agents.browser.test.ts` is untouched. `notify.ts:28` (`failedOf`) is byte-identical.

## What changed
- `notify.ts`: `changes()` uses `stateOf` for "needs you"; the run-ended note needs `before.phase !== 'busy'`; a plain job going `running` to `idle` says `Done`, or `Failed: <error, 120 chars>` when a `turn_failed` row follows the last `message` row; one note per session (each branch `continue`s). Added `isDesktop`. The "last message" scan is a loop, because `findLast` is not in this tsconfig's lib.
- `App.tsx`: `needs` uses `stateOf(s) === 'need'`; the initial `notifyOn` is on for stored `'1'`, or stored `null` plus desktop plus granted; `Notification` options are `{ body, tag, silent: true }`; `commit` sets `offer` once per page load, when `replayed`, stored is `null`, not desktop, `canNotify`, and a user `message` row is new in a session already known; `StatusBar` gets the `offer` prop.
- `StatusBar.tsx`: optional `offer?: { on(): void; no(): void }` shows `Get an alert when the AI needs you?` with `Turn on` and `No thanks`. `Turn on` hides the line and calls `toggleNotify`. `No thanks` stores `'0'` and hides it.
- `notify.css`: three rules for `.notify-offer`, only existing CSS variables, no palette value.

## Commands and results
- Unit, red first (before `notify.ts` was changed): `vitest run packages/app/test/notify.test.ts` gave `Tests 7 failed | 8 passed (15)`. One of the failures: `FAIL notify.test.ts > changes > a plain job after an ended run says Done, not the old run words`, got `"Done · 0 turns · 0s · $0.0000"`; another: `TypeError: (0 , isDesktop) is not a function`.
- Unit, green: `vitest run packages/app/test/notify.test.ts packages/app/test/agents.test.ts` gave `Test Files 2 passed (2)`, `Tests 38 passed (38)`.
- `npm run lint`: clean (no output after `eslint .`).
- `tsc --noEmit -p packages/app`: clean for my files. An earlier run showed the `findLast` error in `notify.ts` (mine, fixed) and two errors in `ParallelStart.tsx` (E, since gone).
- `npm run typecheck` (whole): fails with 3 errors, all in B's file, not mine: `packages/server/src/server.ts(646,26)`, `(646,39)`, `(650,48)`: `Property 'files' does not exist on type 'Body'`. Because the first `tsc` stops the chain, I ran the app project on its own (clean).
- Guard files (`no-kind-branch`, `no-style-literal`, `no-memory-name`, `no-provider-name`, `no-emdash`): all pass except `no-kind-branch`, 1 test failing in both the `core` and `core-copy` projects. Every printed hit is in B's or E's files (`packages/server/src/parallel.ts`, `parallel-run.ts`, `store.ts`, `server.ts`, `packages/app/src/parallel.ts`). I checked the printed list: there is no hit in `notify.ts`, `agents.ts`, `App.tsx` or `StatusBar.tsx`. I added no hit.

## Unit break-it proofs (each: change, run, saw the named test fail, restore, file byte-identical by SHA-256)
1. Put back `s.status === 'waiting' && was.status !== 'waiting'`: `changes > an open question on a running session is one note` fails.
2. Drop `before.phase !== 'busy'`: `changes > a plain job after an ended run says Done, not the old run words` fails.
3. Drop the `continue` after the run-ended note (the one-note dedupe): `changes > a playbook run that ends gives exactly one note` fails.
4. `stateOf(s) === 'over'` instead of `s.status === 'idle'`: `changes > a running session that becomes closed says nothing` fails.

## Browser test the orchestrator must run (I did not run it)
`packages/server/test/notify.browser.test.ts`, one `it` with three parts, one server, a fresh browser context per part:
1. Browser UA, permission `default`: after load, `requestPermission` 0 times and no offer. A user `message` row appended with `store.appendLog` plus a forced stream reconnect shows the offer (still 0 asks). `No thanks` stores `'0'`; after a reload and another new user message, no offer and 0 asks.
2. UA with `Electron/45`, permission `granted`, empty storage: the bell has `aria-pressed="true"`, 0 asks, storage still `null`.
3. The 2 s measure: storage `'1'`, granted, `document.hasFocus = () => false`, fake engine `claude-2.1.281-approval-allow-hold.jsonl`; a message typed in the UI gives exactly one note with body `Needs you`, `tag` the session id, `silent: true`, and `note.at - questionRow.ts < 2000` (`question` row from `store.readLog(id)`; `note.at` is `Date.now()` in the stub).
Browser break-it (orchestrator, plan O3): set the flush timer at `App.tsx:144` to 3000, rebuild the app, run this file: part 3 should fail. Put it back.
Also run `agents.browser.test.ts` step 13 unchanged: the stub there starts at `default` and the bell click still turns it on.

## Deviations and doubts
- Review finding 15 asked for the `agents.browser` reconnect pattern in case 1; I used it (`reconnect` helper). I did not wire the Playwright fake-engine path for cases 1 and 2.
- The offer test relies on a `message` row with `data.role === 'user'`, as the server writes it (`session.ts:1223`, `:1264`).
- The browser test is unrun, so its selectors (`getByText` for the offer line, the `contentinfo` landmark for the bar, `Message` textbox) are checked only by reading `plain-words.browser.test.ts` and `agents.browser.test.ts`.
- Not checked: Electron's real `Notification.permission` and the click bringing the window forward (spec "Not measured"; the orchestrator's O5).
