**Verdict: build after fixes.** Most of the plan's code facts are right: the scheduler files, the five routes, the background store, holds, recover, the App and SchedulePage lines, `useRowMenu` and `say`. But the job's approval rule as planned leaks beyond its own chat in two ways, and the waves break the house rule on shared files.

## BLOCKING

1. **The job's rule stays on after a person takes over the chat.** Checked in code.
   - T1 reads `chatAuto` once and keeps it for the whole life of the chat.
   - Watch and steering send ordinary user messages into that same chat. A Discord channel can message it too (`server.ts:2217-2249`).
   - `watch` ends the run when the chat goes idle (`run.ts:62-66`), but `chatAuto` stays. So every later turn a person sends gets approved without asking, even with the global setting off.
   - Take back control calls `ctx.stopChat()` (`computer/index.ts:76`). The person's next message then runs with "approve all".
   - **Fix:** the rule applies only to the scheduler's own first message. Any message, card or answer from HTTP or a channel clears it by logging `settings { chatAuto: null }`. Ending the run clears it too.
   - **Test:** job `true`, global off. Watch, send a message, and the next tool call opens a card. Rebuild the server on the same store and it stays cleared.

2. **"Approve all" answers trust questions, and a yes there is saved for every chat.** Checked in code.
   - `autoAnswer` answers `trust` with `y` whenever `autoOn()` is true (`session.ts:472-474`).
   - A playbook trust yes is saved by `store.trust(cwd, file, hash)` (`session.ts:1670-1679`). That counts for every chat in the folder.
   - A provider consent question is also a `trust` question (`session.ts:883-897`). Its yes is saved by `grant()`, which "shows in Settings" (`:470`).
   - `cron-server.test.ts:387` confirms scheduled runs answer trust under auto-approve.
   - So a job set to `true` would widen approvals well outside its chat.
   - **Fix:** split the check in two. `autoOn()` (the chat's own rule) covers tool, shell, switch and resume. The trust branch at `:472-474` keeps reading only `readSetting(store, 'autoApprove')`.
   - **Test:** job `true`, global off, a playbook job with commands. The trust card opens, the run becomes `needs-you`, and `store.isTrusted` stays false. Add the same test for provider consent.

3. **`no-kind-branch.allow.json` is one shared file, edited in parallel in waves 1 and 2.** Checked in code.
   - It has text-keyed entries for `scheduler/jobs.ts` and `api.ts` (`:1097-1106`), plus `session.ts` and `server.ts` (T1).
   - It also has entries for `recover.ts` (`:915`, `:1017`), `background.ts` (`:949`, `:1588`) and `holds.ts` (`:1597`) (T2).
   - And for `SchedulePage.tsx` (`:761`, `:1114`, `:1311`) and `App.tsx` (`:1637`) (T4, alongside T3's `server.ts`).
   - `jobs.ts:78` (`const job = ...`) must also change to carry `autoApprove`, which is one more allow-list entry.
   - **Fix:** builders do not commit `allow.json`. The lead runs `allow-sync.py` once after each wave merges, and the plan says so in each file table.

4. **"chat deleted" is decided from the app's chat list, which is late and only grows.** Checked in code.
   - T4 builds the `chats` set from `st.sessions` (App.tsx). The app's list only adds chats (`App.tsx:292`).
   - Just after Run now, the new chat may not be in the list yet, so a live run would say `chat deleted`.
   - A chat deleted in another window stays in the list as if it were there.
   - **Fix:** the server decides. `GET /api/cron` (`api.ts:90`) adds `gone: true` to a run when `host.chatState(sessionId)` is undefined. Drop the `chats` prop.

## Non-blocking

- **Queue reasons** (checked in code): a full set of slots is a `break` at `job-queue.ts:52`, not a `continue`. The later entries never get a why. Set the slot why on every remaining entry, and clear all whys at the start of each `once()`.
- **Restored history** (checked in code): putting old items into the `items` map changes what the agent's background list shows (`background.ts:162`). Ids can also repeat across old restarts (`recover.ts:36`), so the map would overwrite them. Keep a separate `past: BgItem[]` that only `/api/running` reads.
- **Stop on a scheduled run** (checked in code): an idle chat becomes `done` (`run.ts:62-63`). A Stop from Running then shows "done" in Runs. Record it as `stopped`, or accept that and say so.
- **Hold row words** (checked in code): `Using the computer` writes a mod name into the app. Show the hold's own `words` instead (`holds.ts:3`; the computer mod sends "controlling the computer").
- **Roll-up route:**
  - Login checks: the new route gets the Host, Origin and token checks every `/api/` route gets (`server.ts:2063-2076`). Checked in code.
  - Not a mod: the plan's reason holds. Only the scheduler is routed (`server.ts:1659-1671`), and no mod host is given the queue, the background store or the parallel runs (`types.ts:317-384`). Checked in code.
  - Secrets: copy only the needed fields from the `listParallel()` runs and the cron jobs. Today `/api/parallel` is not passed through `hide()` (`:1817`), and the runs carry task prompts. Checked in code.
  - Polling cost is fine with the `readLog` spy test.
- **Log route:** logs are deleted after 14 days. A missing file should say "The log is gone.", not show an error page. From reading only.
- **"Ask me" with global on:** parallel runs started from the job's chat still follow the global setting (`server.ts:570`, `:601`). Say so in the README, or block it. Checked in code.
- **Agent Run now:** the agent can `run` a user's job that approves everything (`tool.ts:56`; the run route at `api.ts:101` has no `by` check). Refuse it, or test that the agent's tool call is still asked. Checked in code.
- **Fact fix:** `tokens.test.ts` checks every `.css` file (`:107-111`, `:176`), not only `app.css`. `schedule-page.css` is checked too, which is fine.
- **Tests a builder will trip on** (checked in code):
  - `commandBar.test.ts:33` pins the exact Views list, so add it to T5.
  - `schedule-page.test.ts:50-53` pins the old `autoLine` words, so add it to T4.
  - T1 test 6 already passes today (`server.ts:293` picks fields), so it can never be seen failing first. Say so in the plan.
- **Plain words** (checked in code): `plain-words.browser.test.ts` only checks tool words (`:21`). The T4 and T5 browser tests should check that the page text has no "session" and no em dash.
- **"Saved."** (checked in code): SchedulePage has none today (`:197`). List it in T4's file table, not only in its test.
- **Brief gaps** (from reading only): queued rows have no elapsed time even though T2 adds `since`, and a background helper's cost (`background.ts:25`) is not shown. The brief asks for time and cost on every live row.
- **Transcript** (from reading only): check that the chat view ignores a `settings` row that holds only `chatAuto`.