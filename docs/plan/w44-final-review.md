**Verdict: merge after fixes.** There are three blocking items. Two are approval holes and one is a polling cost the brief rules out. I read the code with Read and Grep only. I did not run any tests.

## BLOCKING

1. **An "Ask me" job stops asking after the first answer.** (checked in code)
   - Every `answer`, `card` and `message` calls `takeOver`, which sends `chatAuto: null` (`server.ts:2040-2042`, also `:2285`). Session code then drops any rule, `false` too (`session.ts:2989`). After that the chat reads the global setting (`session.ts:470`).
   - So a job set to `false` with global on works like this: the person answers the first card, and every later tool call in that chat is approved.
   - The same happens when the run ends: `release` (`run.ts:42`, `server.ts:2194`).
   - The test at `cron-server.test.ts:410` only checks the first card.
   - Fix: `null` should end only a `true` rule. In `session.ts:2989` use `if (p.chatAuto === null ? chatAuto === true : p.chatAuto !== undefined) chatAuto = p.chatAuto ?? undefined;` and make `ruled` (`:2988`) match. Add a test: job `false`, global on, answer the first card, and the second tool call still opens a card.

2. **The agent can still edit or resume a job that approves everything.** (checked in code)
   - A user can set `autoApprove: true` on a job the agent made. The `by` field stays `agent` (`api.ts:79` keeps `old?.by`).
   - After that the agent's PUT is allowed (`api.ts:55`), and `kept` carries `autoApprove` back in (`api.ts:75`). So the agent can rewrite the prompt of a job that approves everything.
   - `pause` and `resume` have no `by` check at all (`api.ts:107-114`). The tool only blocks `run` (`tool.ts:50`), so the agent can resume a paused job of any owner that approves everything.
   - Fix: in `save`, refuse when `by === 'agent' && old?.autoApprove === true`. In the handler, refuse `resume` when `req.by === 'agent' && old.autoApprove === true`. Do both on the HTTP side, so the tool cannot get around it. Add the two cases to `cron-api.test.ts`.

3. **`/api/running` reads the full log of every past job run's chat, every 2 s.** (checked in code)
   - The route calls the cron GET (`server.ts:1739`). The `seen` step there calls `host.chatState(sid)` for each of up to 20 runs per job (`api.ts:91`). `chatState` reads that chat's whole log (`server.ts:2180`).
   - This breaks "reads only live chats".
   - Fix: give `SchedulerHost` a cheap `hasChat(id)` that returns `sessions.has(id)`, and use it in `seen`. Or make the running route read the job book without `gone`. Then extend the `readLog` spy in `running-route.test.ts` to cover a job with an old run.

## Non-blocking

- **Take back control leaves the job's rule on.** `server.ts:1768` does not touch `chatAuto`, but the lead's fix 1 names Take back control as an action that ends the rule. Clear the rule of the hold's chat there. (checked in code)
- **Stop from Running is recorded as `done` or `failed`, not `stopped`.** See `run.ts:64`. This was lead fix 5. (checked in code)
- **A `needs-you` scheduled run gets no job tag.** `running.ts:34,52` filter on `status === 'running'` only, so a waiting job chat shows as a plain chat row. (checked in code)
- **Watch only shows on `running` runs, not `needs-you` ones.** See `SchedulePage.tsx:95`. (checked in code)
- **Parallel row is missing time and part of its cost.** It has no elapsed time, and its cost only adds up the task chats still live (`runningRows.ts:44`). Holds show no cost. (checked in code)
- **A server outage shows a toast every 2 s.** Each failed poll calls `say` (`RunningPage.tsx:17`). (checked in code)
- **The log tail can start mid-character.** It may begin in the middle of a UTF-8 character (`server.ts:1760`). (checked in code)
- **Repeated code.** The background item mapping appears twice (`server.ts:1731` and `running.ts:46-50`). The time format helpers `span` (`runningRows.ts:20`) and `took` (`SchedulePage.tsx:37`) do the same job. (checked in code)
- **Picker label is shorter than the plan.** It says "Approve all" (`SchedulePage.tsx:34`), not "Approve all, in this job's chat only". The `autoLine` sentence covers the meaning. (checked in code)

## Items that pass (checked in code)

- **Where the rule applies.** It is set right after `create` (`server.ts:2168`) and is never written to the global setting (`session.ts:2984-2991`).
- **Channels clear the rule too.** Discord and other channels go through `takeOver` (`server.ts:2285`).
- **Restarts.** On restart the session reads the newest row (`session.ts:468`), and `recover` ends a cut run, which releases the rule (`run.ts:136`).
- **Trust questions read only the global setting.** Playbook trust and provider consent both use `globalAuto` (`session.ts:478`, `:888`, `:1674`).
- **Parallel runs started from a job chat** read only the global setting (`parallel.ts:58`).
- **Agent limits.** The agent cannot create a job with `autoApprove` (`jobs.ts:59`) or run one that has it (`tool.ts:50`). A scheduled run can only list jobs (`tool.ts:47`).
- **The routes.**
  - Both sit behind the token check (`server.ts:2111`).
  - Bodies go through `hide()`.
  - `rollUp` copies only the fields the page needs, with no prompts.
  - The log path comes from the item, ids must match `b\d+`, the tail is 64 KB, and a missing log says "The log is gone."
- **"chat deleted"** comes from the server through `gone` (`api.ts:91`).
- **Schedule page.** "Started." (`SchedulePage.tsx:117`) and "Saved." (`:239`) show, and refusals show the server's words.
- **Running page.** Polling stops while the page is hidden (`RunningPage.tsx:17`), and the menus come from a table (`runningRows.ts:12`).

## Unverified

- Whether the tests pass, and whether the browser tests actually ran rather than skipped.
- Whether `allow.json` was synced, and whether any code was renamed just to get past no-kind-branch. Without `git diff` I could not compare against the base.
- Whether `tokens.css` and `app.css` use tokens only.
- Whether any screen text outside the files above has "session" or an em dash.
- Whether `compress`, `checkNow` and `restore` can run tools under the job's rule. They are not in the `takeOver` list.
- Whether `gone` is right for a chat that was closed but not deleted.