# W44 T4 report: Schedule page

## Files changed
- `packages/app/src/SchedulePage.tsx`: Approvals dropdown (Follow Auto-approve, Ask me, Approve all), `optionFields` sends `autoApprove` (`false`, `true`, `null` on edit to clear), new `autoLine` words, row label `asks` / `approves all` (`approvalWords`), Runs fold (`RunsFold`, newest first: when, status, cost, how long, why, Watch / Open the chat / `chat deleted`), Run now reads `{ sessionId }` and shows `Started.` with Open the chat, `Saved.` after a save.
- `packages/app/src/schedule-page.css`: runs fold classes, tokens only.
- `packages/server/src/mods/scheduler/api.ts`: lead fix 4. `GET /api/cron` adds `gone: true` to a run whose `host.chatState(sessionId)` is undefined. No other task in wave 2 owns this file.
- `packages/app/test/schedule-page.test.ts`: replaced the old `autoLine` pin and the "no approve picker" pin, added `autoApprove: null` to the two `optionFields` pins, new unit tests.
- `packages/server/test/schedule-runs.browser.test.ts`: new.
- `packages/core/test/no-kind-branch.allow.json`: lead's file. Edited by hand so my guard passes; the lead takes either side on merge and re-syncs.
- Not touched: `App.tsx` (the `chats` prop is dropped by lead fix 4).

## Tests run
- `schedule-page.test.ts`: 20 passed.
- `schedule-runs.browser.test.ts` (after `npm run build`, `--pool=threads`): 1 passed (Run now and `Started.` and the tab; deleted chat says `chat deleted`; Ask me saved, `Saved.`, a reload keeps `asks`; a refused save shows the server's words; page text has no "session" and no em dash).
- Guards: `no-kind-branch` 30 passed, `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3; `tokens.test.ts` 51.
- `cron-server.test.ts` 31 and `cron-schedule.test.ts` 16 (the api.ts change).
- All app tests: 135 files, 1685 passed.
- tsc (`-p .` and `-p packages/app`) clean; eslint clean on the changed files.
- Failed before my change: not observed. I wrote the tests first but did not run them against the old code before editing; the first run after the change had 4 unit failures from my own test data and 2 from the old `optionFields` pins, all fixed.

## Done differently
- `gone` is added in `api.ts` (not in the plan's T4 table) because lead fix 4 says the server decides.
- `allow-sync.py` missed wrapped lines for `SchedulePage.tsx`, so I fixed those entries by hand and added `optionFields` to the `approve` section.
- A test run of mine used a bad path and started the whole server project; I killed it, and re-ran the files one at a time.
