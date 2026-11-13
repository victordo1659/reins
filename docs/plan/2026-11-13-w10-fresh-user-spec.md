# W10 spec: fix what the fresh-user test found

Date: 2026-11-13. Branch `feat/w10-fresh-user-fixes` from main `4928bd1`.
Source: `docs/plan/w10-evidence/report.md` and its screenshots (shots are `NN-*.png` in that folder). The owner said "go".
Revised after `docs/plan/w10-spec-review.md` (APPROVE WITH CHANGES); see "Changes after review" at the end.

Rules for every builder: no hardcoded pack, provider, memory or kind names in app or server code (guards `no-kind-branch` with its CLOSED allow list, `no-style-literal`, `no-memory-name`, `no-provider-name`, `no-emdash`). Never edit a line that `packages/core/test/no-kind-branch.allow.json` lists; it holds exact line text, so editing one breaks the guard. No em dash anywhere. Use short, plain UI words. Use one shared component, not copies. No new settings. Change nothing beyond these items.

Line numbers are from `4928bd1`. Paths `mods/...` below are `packages/server/src/mods/...`.

---

## Item 1. Settings: no sign that a change was saved (shot 18)

**Cause.** Settings > Safety and Settings > Memory save a box the moment it changes. On success they only clear the error; nothing says "saved".
- `packages/app/src/RestoreSettings.tsx:80-85`: `save()` sets the value at once, PUTs it, then `setProblem('')` on success. No success sign.
- `packages/app/src/MemorySettings.tsx:91-99`: same pattern.
- The shared frame `packages/app/src/settings/Section.tsx:4-14` has no place for a status.
- Providers (`settings/providers.tsx`) and Add-ons (`settings/addons.tsx`) save through explicit buttons that already answer (the form closes and the list reloads; Add-ons shows `said`, `addons.tsx:24`). They are not autosave and are not part of this bug.

**Fix.** One sign, owned by `Section`:
- `settings/Section.tsx`: export a hook `useSaved(): [boolean, () => void]`. It is true for 3 s after `mark()`, and a new `mark()` restarts the 3 s (the same 3 s as "Added." in `PreferencesTab.tsx:45-50`). `Section` gets an optional prop `saved?: boolean`. Only when `saved !== undefined` it renders, under the title, `<p className="hint ssaved" role="status">{saved ? 'Saved.' : ''}</p>`. Safety and Memory always pass a boolean, so their element is always there and screen readers announce the change. Providers (`providers.tsx:13`) and Add-ons (`addons.tsx:20`, which has its own status at `:25`) pass nothing and get no element.
- `RestoreSettings.tsx`: `RestoreSettings` calls `useSaved()`, calls `mark()` only after the PUT resolves (inside the `try`, after `setProblem('')`), and passes `saved` through `RestoreSettingsView` (new optional prop) to `Section`.
- `MemorySettings.tsx`: same in `save()` (line 96), and passes `saved` to its `Section`. `act()` (actions) is not a setting and does not mark.
- `settings/settings.css`: `.ssaved { min-height: 1.2em; margin: 0; }`, so nothing jumps when the text comes and goes.
- Errors stay as today: a refused PUT shows the existing `role="alert"` and no "Saved.".

**Tests.**
- Unit, `packages/app/test/w5Settings.test.ts` (it already renders the settings views): `renderToStaticMarkup(<RestoreSettingsView saved ... />)` contains `role="status"` with `Saved.`. With `saved={false}` the status element is there and empty. Without the prop there is no `ssaved` element.
- Browser, `packages/server/test/settings.browser.test.ts`:
  - In Safety, untick "Run the check after a job that changed files". `getByRole('region', { name: 'Safety' }).locator('.ssaved')` reads `Saved.`.
  - Type `1.5` in "Keep points for (days)" (the server refuses it: `settings.ts:92` checks `Number.isInteger`; `0` is accepted and clamped at `:161`). The alert shows and `.ssaved` stays empty.
- Browser, `packages/server/test/memory-settings.browser.test.ts`: tick "Tidy on its own" and `getByRole('region', { name: 'Memory' }).getByRole('status').filter({ hasText: 'Saved.' })` is visible. The Memory section also holds "Added." (`PreferencesTab.tsx:82`) and the action result box (`MemorySettings.tsx:188`), so never use a bare `getByRole('status')` there.

**Break-it.** Move `mark()` above the `await put(...)`: the refused-value browser step sees `Saved.` and fails. Drop the `saved` prop from `Section`: the unit test fails.

**Out of scope.** The Playbooks sidebar switch and number (`SuggestedPlaybooks.tsx`), the Providers and Add-ons sections (not autosave), and the Preferences list (it has "Added.").

---

## Item 2. Suggested playbooks stay after saving one from the same chat (shots 21, 22)

**Cause.** Two separate drafts of the same chat exist, and approving one leaves the other open.
- The W7 automatic suggestion (`auto-suggest.ts:26`, then `drafts.ts:171-197`) made draft A when job 1 passed its check. Shot 11 shows "Suggested playbook: one-of-my-tests-about-the-discount-is-fa. Accept No Always".
- "Save as playbook" after Keep (`rows/point.tsx:127`, then `api.ts:59`, `server.ts:1055`, `drafts.fromChat` with `by: 'user'`) made draft B. The user path never checks for an existing draft of the chat; only the auto path does (`drafts.ts:176-178`).
- The rail lists every `open` draft (`SuggestedPlaybooks.tsx:16`), so shot 21 shows A and B. Approving B (`drafts.ts:115-157`) changes only B. A stays `open`, so shot 22 still shows one "Accept / No" row.
- A also has the same name as B. `fromChat` only checks the name against files on disk (`drafts.ts:193`), so accepting A later fails with "A playbook named ... already exists".

**Fix.** Approving a draft settles its stale automatic siblings. In `drafts.ts` `decide()`, after `setDraftState(id, 'applying', next, ...)` with `next === 'approved'`:
- Take every other draft in the same store from `listDrafts(key, ['open'])` with `x.by === 'auto'` (`drafts.ts:179` is how the auto path marks them) and the same source:
  - a chat draft (`'chat' in from`): same `sessionId`, also from a chat;
  - a run draft: same `runId`.
- A draft the user made by hand (`by: 'user'`) is never touched: it holds their name, ticks and hand text, and a discarded draft cannot be reopened.
- Set each one `open` to `discarded` with `{ decidedAt, words }`. The words are two whole literals, `'A playbook from this chat was saved.'` and `'A playbook from this run was saved.'`. Never build them from a bare `'run'` literal: `run` is a pack kind and fails `no-kind-branch`.
- The compare-and-set `setDraftState(x, 'open', 'discarded', ...)` already skips a draft that someone else is deciding.
- This also covers the Always path, because `offer()` calls `decide()`.

In `rows/draft.tsx:29` the chat line of a discarded draft adds the stored words when there are any: `Not saved: {title}. {words}`. The words come from the server.

**Tests.**
- Unit, `packages/server/test/drafts-chat.test.ts`:
  - Session `s1` gets an auto draft A (`by: 'auto'`), a user draft B and a second user draft B2, all from a chat. An auto chat draft C of another session `s2` in the same store is open too. Approve B: A is `discarded` with the chat words, B2 stays `open`, C stays `open`.
  - Run drafts: two auto drafts of run `r1` (approve one) and one auto draft of run `r2` in the same session. The other `r1` draft is discarded with the run words, the `r2` draft stays open.
  - Discard B (not approve): A stays open.
- Browser, `packages/server/test/chat-draft.browser.test.ts`: with the auto suggestion on, run one job that passes its check (draft A appears). Keep it, "Save as playbook", Approve. The rail's "Suggested" group is gone. Then `page.reload()` (`DraftLine` reads the draft once on mount, `rows/draft.tsx:42-47`, so a mounted row keeps stale buttons) and A's chat row reads "Not saved: ... A playbook from this chat was saved." with no Accept button.

**Break-it.** Remove the sibling loop: the unit test (A still open) fails. Drop the `by === 'auto'` filter: the B2 case fails. Match on `sessionId` alone: the `r2` case fails.

**Out of scope.** Reusing an open draft when "Save as playbook" is pressed again; the 20-draft cap; the user's own open draft showing in "Suggested" while it is open in the main pane (that is the design: an open draft waits for a decision).

---

## Item 3. A chat playbook copies follow-up chat words as steps (shot 21)

**Cause.** `chatDefaults` ticks every message of the user as a step: `packages/server/src/chat-draft.ts:31-35`, `keep: own.map((m) => String(m.seq))`. `chatDraftText` (`chat-draft.ts:25-26`) writes each ticked message as a step, word for word. A later message is usually a follow-up that only makes sense in that chat ("Please apply that discount fix again and run the tests."). The task is already only the first message's first line (`chat-draft.ts:33`).

**Measured alternatives.**
- "The first message of the first job that changed files" picks the wrong message in the existing fixture. In `drafts-chat.test.ts:48-58`, the only point with files belongs to the job of m2 ("Now add a header row"), while m1 ("Add CSV export") is the goal. Rejected.
- Taking the job's own summary: the summary is the AI's past-tense report ("I added a test to cart.test.js..."), not an instruction. Rejected.
- A model call that rewrites the steps: not needed (below). It would also add the first paid call to a path that is free today. `auto-suggest.ts:7` says: "never makes a model call". Not measured, because it is not used.

**Fix (no model call).** Tick only the first message of the user by default: `keep: own.slice(0, 1).map((m) => String(m.seq))`.
- The first message started the chat with no earlier context, so it is the one most likely to stand alone.
- Every later message stays listed in Steps, unticked (`drafts.ts:79-81` already lists all `from.seqs`), so the user can tick one with one click.
- The task stays the first message's first line.

In shot 21 the draft becomes one step: "One of my tests about the discount is failing. Can you find out why and fix it?"

**Tests.**
- Unit, `packages/server/test/chat-draft.test.ts:60-62`: the expected `keep` becomes `['3']` (from `['3', '7']`). The test name changes to "...keep the first message only". `:65-67` (slash case, `['3']`) is unchanged.
- Unit, `drafts-chat.test.ts`:
  - `:77`: `b.keep` is `[String(m1)]`.
  - `:108` and `:119`: compare the step ids with `b.from.seqs` (as strings) instead of `keep`.
  - `:109`: `p.steps.map((x) => x.kept)` is `[true, false]`.
  - `:110`: `p.chat` is `{ messages: 1, files: ['a.js'], checks: [CHECK] }`.
  - `:116-122`, the untick case: tick `m2` and untick `m1` with `keep: [String(m2)]` instead of reading `keep[1]`; the rest of the assertions hold.
- Browser, `chat-draft.browser.test.ts` (both tests are rewritten, and this file also takes the item 7 fold, so one builder owns all of it):
  - `HEAD` (`:24`) says `1 message`.
  - Test 1 (`:86-126`), retitled "...Approve writes the file with the first message...": open "The playbook file" before reading the `Changes` group (`:97`); the diff holds `> fix the discount` and not `> tweak it` (`:98-99`); the file holds `> fix the discount`, not `> tweak it` (`:110-111`), and one `## ` heading (`:113`).
  - Test 2 (`:128-152`), retitled "only the first message starts ticked; ticking the second adds it to the text and Approve writes both": ticks start `[true, false]` (`:136`); open "The playbook file" (`:137`); `check()` the second step, wait for the PUT (200), the diff gains `tweak it`; Approve; the file holds both messages and two `## ` headings.

**Break-it.** Restore `own.map(...)`: `chat-draft.test.ts` fails on `keep`.

**Out of scope.** Rewording the user's words, generic extra steps, and run drafts (`run-draft.ts`, untouched).

---

## Item 4. Memory "missed the first job" and the slow Memory page (shots 06, 11, 12, 14, 15)

### 4a. The first job's note was NOT lost. Not a bug; dropped.

**Evidence.**
- Shot 11 shows "Noted in memory" under job 1's card. `rows/point.tsx:98-102` prints that only when an `auto_job` row for that point exists, and `auto-jobs.ts:60-64` logs that row only after `memory.remember` returned an id.
- Shot 12 ("Memory started a store ... for this project" at Turn 2) does not mean the store was missing for job 1. Job 1's note created the store, and the notice is shown on the next recall (`memory.ts:462-463`).
- The user then pressed "Put files back" for job 1 (shots 10, 11). A restore logs `point_choice` but does not start a pass, because `idle` fires only when a task ends (`session.ts:1206`). The pass after job 2 hides the note of the restored job: `auto-jobs.ts:67-83` logs `auto_job` with `hid: true`, and the card then reads "Note hidden: the job was restored" (`point.tsx:102`).
- The Memory page lists hidden notes only with "Hidden too" (`MemoryPage.tsx:262`). So shot 15 lists jobs 2 and 3 only.
- Shot 15's "Last tidy 15:38: looked at 1 note" fits this: at 15:38 the only note was job 1's.
- "No memory for this reply: Memory is starting" (shot 06) is recall only. `memory.ts:468-470` (and `:532`) skip recall for that reply. Writing the job note is a separate path (`auto-jobs.ts:60`, then `memory.ts:724-737`) that waits for the start through `ensure()`.

**Out of scope, noted for later.**
- A real but unseen loss path exists. If `remember` answers `skipped` or a non-closed `error` (for example a start that takes longer than `ROUTE_MS` = 10 s, `memory.ts:93`, `:728`), `auto-jobs.ts:61-65` drops it and `:48` still moves the watermark, so that note is never retried. It did not happen in this test (shot 11), so it is not changed in W10.
- The note left visible reads "Job finished: Please apply that discount fix again and run the tests." (shot 15). `jobTask` (`auto-jobs.ts:22-26`) takes the last user message before the point, which is the message that started that job, so the note is right about which job it is; it only reads poorly alone. It does not share item 3's cause or code (`chatDefaults` in `chat-draft.ts`): the note is built in `auto-jobs.ts` and `extract.ts` `jobNote`, and taking the chat's first message instead would mislabel a chat whose later job is a new task. Not a few lines in item 3's builder, so not in W10.

### 4b. The page shows "Loading memory..." for about 10 s (shot 14). A real bug.

**Cause.** The page waits for the whole `GET /api/memory` (`MemoryPage.tsx:97`, gate at `:233`). That route (`server.ts:885-887`, then `memory.ts:580-596`) also builds `lines`, the Settings fine print, through `backend.settingsLines` (`memory.ts:594`, time limit `ROUTE_MS` = 10 s).
- For the bundled memory mod, `settingsLines` (`mods/memory-knowl/index.ts:575-586`) runs a shell command `<program> --version` on every call (`onPath`, `:211-214`, never cached). On its first call it also runs two CLI processes (`hooksOffered`, `:195-205`).
- The Memory page never reads `lines`; only Settings > Memory does (`MemorySettings.tsx:181`).
- While the backend is `starting`, the page polls every second (`MemoryPage.tsx:100`), and each poll runs the shell command again.
- Shot 14's 10 s equals the `ROUTE_MS` cap.

**Measured here** (this machine, warm, Node `exec` like the mod):

| Call | Time |
|---|---|
| `--version` shell command | 286 to 363 ms |
| First call from PowerShell | 1389 ms |
| The two help probes, in parallel | 324 ms |

The tester's 10 s did not reproduce here. This box is warm, and the tester's first run was cold. The builder must measure before and after (below).

**Fix.**
- Server: `memory.view(cwd, o?: { lines?: boolean })`. With `lines: false` it skips `settingsLines` and returns `lines: []`. The type at `memory.ts:75` changes too. `server.ts:887` passes `{ lines: url.searchParams.get('lines') !== '0' }`. The default is unchanged, so Settings > Memory still gets its lines.
- App, `MemoryPage.tsx:97`: request `/api/memory?...&lines=0`.
- App, waiting seconds, ONLY if the measurement below shows the first call with `lines=0` still over 1 s (YAGNI otherwise; skip this bullet and its test changes): the existing `Loading memory...` (`:233`) and `Starting memory...` (`:343`) gain the seconds since the first request for the current `cwd`, once at least 1 s has passed (for example `Starting memory... 4 s`). Count from the first request, not each poll (the page asks again every second, `:97-100`); reset it where `polls.current = 0` (`:93`). Use `useTick` (`timeChips.ts`) and `duration` (`elapsed.ts`); no new timer code. Keep the head and `PAGE_LINE` drawn as today, so what is ready shows at once.

**Measure (required in the builder's report).** Time `GET /api/memory?cwd=...` (first call after server start, and a poll call) with `lines=0` and without, using the real mod where `memory-knowl-real.test.ts` runs. Give the numbers. If the first call with `lines=0` is still over 1 s, report the split (`health`, `answerOf`, the rest), add the waiting seconds above, and stop. Do not add more fixes.

**Tests.**
- Unit, `packages/server/test/memory-service.test.ts` (it builds the fake backend from `memory-fake.ts`; the fake already hangs any call named in `hang`, `memory-fake.ts:13,52`, so it needs no edit):
  - `hang: new Set(['settingsLines'])`. `view(cwd, { lines: false })` answers in under 200 ms with `lines: []`, and `calls` holds no `settingsLines`.
  - `view(cwd)` still calls it.
- Browser, `packages/server/test/memory-page.browser.test.ts`: add a check that the `GET /api/memory` request from the page carries `lines=0` (`page.waitForRequest`). Only if the waiting seconds are added: `:211` and `:222` (`{ exact: true }` under `page.clock`) change to `{ exact: false }`, and `w3-shots.real.test.ts:156` expects the text as a prefix.

**Break-it.** Ignore the option in `view()`: the hanging-lines unit test times out. Drop `&lines=0` in the page: the browser request check fails.

**Out of scope.** Caching `onPath` in the mod, the Settings > Memory load time, and the unseen loss path in 4a.

---

## Item 5. "Put files back" greys out with no message (shots 10, 11)

**Cause.** `RestorePreview.tsx:69-75` sets `applying`. `RestoreView` uses it only to disable the button (`:52`) and draws no words until the request returns. Then the panel closes (`onClose`) and the card folds to "Restored HH:MM" from the stream.

**Fix.** In `RestoreView`, while `applying` is true render `<p role="status">Putting files back...</p>` above the buttons. One line. Nothing else changes.

**Tests.**
- Unit, `packages/app/test/points.test.ts` (it already renders `RestoreView`, `:142-152`):
  - `view(p, { applying: true })` contains `role="status"` and `Putting files back...`.
  - Without `applying` it does not.
- Browser, `packages/server/test/job-card.browser.test.ts`: before clicking "Put files back", `page.route` the restore POST so it waits 800 ms before it continues. The status text is visible while it waits, then the card reads "Restored".

**Break-it.** Delete the line: both tests fail.

**Out of scope.** Making the restore itself faster.

---

## Item 6. Cost shows "$0.0000" for over a minute while a job runs (shots 04, 06)

**Cause.**
- The tester's provider is the Claude Code CLI mod. Evidence: "Run a command" for PowerShell comes from `mods/claude-code-cli/tool-words.json:3`; the built-in loop's own words would read "Runs a PowerShell command...".
- That provider reports cost only at the end of a reply. `mods/claude-code-cli/engine.ts:229-241` reads `total_cost_usd` from the final `result` line and passes it out only in `endTurn`.
- The app adds cost only on `turn_ended` (`app/src/state.ts:94-96`), and the status bar shows that sum (`shell.ts:38`).
- So during the reply the bar shows the total before it, `$0.0000` on a first reply, and that reads as "this costs nothing".
- A running estimate would mean pricing the CLI's per-message token counts ourselves. Those can disagree with the provider's own figure (for example cache pricing). Not done.

**Fix (display only, `shell.ts` `statusItems`, no signature change).**
- Inside, `busy = sess.status === 'running' || sess.status === 'waiting'`.
- While busy and the cost is known:
  - text `Cost shows after this reply` when `sess.cost === 0`;
  - else `${money(cost)} + this reply`.
- Unknown cost keeps today's `costWords` text.
- The title while busy: `Reins adds a reply's cost when the reply ends.`
- `label: 'Session cost'` stays.
- Do not edit the lines of `shell.ts` that `no-kind-branch.allow.json` lists (the `StatusItem` interface, the `statusItems` signature, the `model` item line).

**Tests.**
- Unit, `packages/app/test/shell.test.ts`:
  - Line 23 (running, cost 0.31) expects `$0.3100 + this reply`.
  - New cases: running with cost 0 gives `Cost shows after this reply`; waiting with cost 1 gives `$1.0000 + this reply`; idle with cost 1 gives `$1.0000`; running with an unknown cost keeps the `costWords` text.
- Browser, `live.browser.test.ts`: `:668` already polls until `costOf() > c0`, and while busy `costOf` is `NaN`, so the poll waits. Only add `await page.locator('.statusbar [data-status="idle"]').waitFor();` before `:669`. `costOf` is unchanged.

**Break-it.** Add the suffix when idle: the idle unit case fails. Drop `waiting` from `busy`: the waiting case fails.

**Out of scope.** A running estimate. Also the playbook gate case: a run waiting at a gate shows "+ this reply" although no reply is open. That is a known limit, and the title text still holds.

---

## Item 7. Plain words pass (report section 4)

Each line: what the user saw, where it comes from, the decision, and why.

| Shown | Source | Decision | Reason |
|---|---|---|---|
| `Turn 1` | `app/src/feed.ts:146` | Reword to `Reply 1` | A plain turn is one AI reply to one message. "Reply" is accurate and plain. The knot type `'turn'` stays. |
| `card delivered (mid-turn)`, `delivered with the next turn` | `app/src/rows/card_queued.tsx:8` (`CARD_WORDS`) | Reword to `delivered during the reply` and `delivered with the next reply` | Same chip line as the chip below; matches `Reply`. Not allow-listed. |
| `How the AI reasoned (about 189 tokens)` | `app/src/rows/engine.tsx:38` | Summary becomes `How the AI reasoned`. The count moves to the summary's `title` (`about 189 tokens`). | The count means nothing to most people; it stays one hover away. |
| `Chat size 24k of 1M tokens` | `app/src/usage.ts:40-48` (`contextWords`) | Reword to `Chat 3% full` (`at least 3% full` when stale or compressed). Under 1% but above 0 shows `1%`. Unknown size: `Chat size not reported`. Unknown window: keep `Chat size 24k tokens`. No usage yet (`:41`, shot 06 "Chat size 0 of 1M tokens"): `Chat size after the first reply`, title stays `Measured after the first reply.`. The title starts with the exact figures (`24k of 1M tokens.`) and then today's sentence. | A percentage of the window is the same fact in plain words, and the exact numbers stay in the title. |
| `Ran 3 tools: Searches file contents with a JavaScript regular expression, line by line` | `server/src/tool-words.ts:49-51` falls back to the built-in loop tool's model-facing `description` (`loop/tools.ts:126,342,385`), because the provider's table (`claude-code-cli/tool-words.json`) has no `Read`, `Grep`, `Glob` | Add a plain `words` template to each built-in loop tool in `loop/tools.ts`: Read `Read the file {file_path}`, Write `Write the file {file_path}`, Edit `Change the file {file_path}`, Glob `List files matching {pattern}`, Grep `Search inside files for {pattern}`, Bash and PowerShell `Run a command: {command}`. In `tool-words.ts` add `loopWords(tool: string): string \| undefined` to `WordSources` (`:3-7`) and change `:42` to `const table = src.protocolWords(provider)?.[tool] ?? src.loopWords(tool);`. In `server.ts` add `loopWords: (tool) => loopTools.find((x) => x.name === tool)?.words` next to `loopText` (`:313`). `protocolWords` is unchanged, so a provider's own table still wins. | One fallback where every caller goes through, data held next to the tools. No provider name in code. |
| `stop card` tag after Stop | `app/src/rows/card_queued.tsx:14` (`{d.kind} card`) | Chip shows the served kind with its first letter in capitals and no ` card` (`Stop`). | Matches the button the user pressed. Data-driven, no kind literal. |
| `Sent as a card` | not found in `packages/*/src` (grep) | Dropped | No such text is shown today. |
| Memory rows `state` | served by the memory mod (`MemoryPage.tsx:278`, `it.kind`) | Keep. Add `title="Kind of note"` on the kind cell (`:278`) and `title="Written by Reins"` on the `Reins` tag (`:280`). | The kind word belongs to the memory program (`no-memory-name`). The app may not reword it. |
| `$0.10 / M input` | `app/src/usage.ts:74` (`modelWords`) | Keep the label. Export `PRICE_HINT = 'Prices are dollars per million tokens the AI reads (M input). A token is about 4 characters of text.'` from `usage.ts`. `Chat.tsx:88` title becomes `block ?? [usage ? \`In use: ${usage.model}\` : '', PRICE_HINT].filter(Boolean).join('. ')`. Do not touch line 89 (allow-listed). | The number stays. The hint uses the same 4-characters-per-token rule the server uses (`memory.ts`, `Math.ceil(len / 4)`). |
| `Agents` page | `app/src/AgentBoard.tsx:105-107` | Keep the name. Add one hint line under the header: `Your chats and the helpers they started: what each is doing, and which need you.` | Says what the page lists (chat rows, subagent rows, parallel tasks). |
| Playbook text raw (`reins: 1`, `phase step-1`, `budget: {...}`) | `app/src/DraftPlaybook.tsx:231-236` | For a chat draft (`pre.chat`), wrap the diff in `<details><summary>The playbook file</summary>...</details>`, closed. A run draft keeps "Changes from the run" open (that diff is its content). | The fields above already say the name, task and steps in plain words. The file is for those who want it. |

**Guards.** No line above names a kind, provider or memory. `card_queued.tsx:8,14`, `feed.ts:146`, `engine.tsx:38`, `usage.ts:40-48,74`, `AgentBoard.tsx:105-107`, `MemoryPage.tsx:278,280` and `DraftPlaybook.tsx:231-236` are not in the allow list (checked). `Chat.tsx:89` is, so leave it alone.

**Tests.**
- Unit:
  - `feed.test.ts:38,46,55,283` and `elapsed.test.ts:8` say `Reply`.
  - `plainWords.test.ts:117`, `registry.test.ts:99`, `subagentRows.test.ts:48`: the summary is `How the AI reasoned` and has the title.
  - `registry.test.ts:144`: `Steer x · delivered during the reply`. New case there: a stop-kind `card_queued` row renders the chip `Stop`.
  - `usage.test.ts:55-87,149`: the new words (the title holds the figures; `:62,75,87` read `Chat size after the first reply`). New assertion: `PRICE_HINT` holds `per million tokens` and `4 characters`.
  - New case in `server/test/tool-words.test.ts`: a fake source with a provider table that has `Bash`, plus `loopWords` for `Read` and `Bash`. `Read` with `file_path` gives `Read the file <path>`, and `Bash` gives the provider's text.
- Browser:
  - `smoke.browser.test.ts:119` (`/^Reply 1 · done/`).
  - `live.browser.test.ts:129,703` (`Chat 3% full`, `Chat at least 1% full`; computed from the figures there: 30,550 of 1M, and 5k of 1M). The Model picker's `title` holds `per million tokens`.
  - `plain-words.browser.test.ts:106,112` (`/^Ran 2 tools: Read the file .*, Change the file/`, and `Read the file ${file}`).
  - `memory-page.browser.test.ts`: the first option's kind cell has `title="Kind of note"`.
  - `chat-draft.browser.test.ts`: open "The playbook file" before reading the `Changes` group (part of the item 3 rewrite).
  - `agents.browser.test.ts`: the hint line is visible.

**Break-it.** Remove `?? src.loopWords(tool)` in `tool-words.ts`: the tool-words unit case fails. Keep ` card` in the chip: the stop render case fails. Set `PRICE_HINT` to `''`: the usage assertion fails.

**Out of scope** (quoted in the report, not in the owner's list): "Check after each job", "Restore point", "Auto-approve", "Reasoning: The usual balance", the Add-ons group names, the Safety "Details"/"More", the Playbooks sidebar switch words, "Hidden too", "Tidy now", "Memory keeps notes in a new folder ...\.knowl. Git ignores it.", "Files git ignores (like node_modules) are not in restore points", the memory row tag "this project", and the status bar's "None running" on the Agents page (the hint covers the page, not the bar). Also not in scope: the AI's "Turn 2" wording about the restore (the model's text, not the app's) and the "Model set to Opus 5.5" note (from the tester's script).

---

## Task split (parallel Sonnet builders, disjoint files)

| Builder | Items | Source files (only these) | Test files |
|---|---|---|---|
| B1 Settings sign | 1 | `app/src/settings/Section.tsx`, `app/src/settings/settings.css`, `app/src/RestoreSettings.tsx`, `app/src/MemorySettings.tsx` | `app/test/w5Settings.test.ts`, `server/test/settings.browser.test.ts`, `server/test/memory-settings.browser.test.ts` |
| B2 Drafts | 2, 3, 7 playbook file fold | `server/src/drafts.ts`, `server/src/chat-draft.ts`, `app/src/rows/draft.tsx`, `app/src/DraftPlaybook.tsx` | `server/test/drafts-chat.test.ts`, `server/test/chat-draft.test.ts`, `server/test/chat-draft.browser.test.ts` (all of it) |
| B3 Server words and memory view | 4b, 7 tool words, 7 memory row titles | `server/src/memory.ts`, `server/src/server.ts`, `server/src/tool-words.ts`, `server/src/loop/tools.ts`, `app/src/MemoryPage.tsx` | `server/test/memory-service.test.ts`, `server/test/memory-page.browser.test.ts`, `server/test/w3-shots.real.test.ts`, `server/test/tool-words.test.ts`, `server/test/drive-plain.test.ts`, `server/test/session-points.test.ts`, `server/test/plain-words.browser.test.ts` |
| B4 Status bar and restore | 5, 6, 7 chat size and price hint | `app/src/RestorePreview.tsx`, `app/src/shell.ts`, `app/src/usage.ts`, `app/src/Chat.tsx` | `app/test/points.test.ts`, `app/test/shell.test.ts`, `app/test/usage.test.ts`, `server/test/job-card.browser.test.ts`, `server/test/live.browser.test.ts` |
| B5 Feed and pages words | 7 rest | `app/src/feed.ts`, `app/src/rows/engine.tsx`, `app/src/rows/card_queued.tsx`, `app/src/AgentBoard.tsx` | `app/test/feed.test.ts`, `app/test/elapsed.test.ts`, `app/test/plainWords.test.ts`, `app/test/registry.test.ts`, `app/test/subagentRows.test.ts`, `server/test/smoke.browser.test.ts`, `server/test/agents.browser.test.ts` |

Every source file and every test file belongs to exactly one builder. `drive-plain.test.ts:52` and `session-points.test.ts:448` build a `WordSources` literal, so B3 adds `loopWords: () => undefined` there. Each builder runs `npm run typecheck`, `npm run lint`, `npm run test:affected`, and the five guard tests (`no-kind-branch`, `no-style-literal`, `no-memory-name`, `no-provider-name`, `no-emdash`) before handing back. B3 also gives the item 4 timings.

## Existing tests that change

- `server/test/chat-draft.test.ts:60-62` (keep first only).
- `server/test/drafts-chat.test.ts:77,108-110,116-122` (keep `[m1]`; steps against `from.seqs`; kept `[true, false]`; `messages: 1`; untick case ticks `m2`).
- `server/test/chat-draft.browser.test.ts:24` (`1 message`), test 1 `:86-126` and test 2 `:128-152` rewritten (first message only, the file fold opened).
- `app/test/shell.test.ts:23`.
- `server/test/live.browser.test.ts:129,669` (wait for idle), `:703`.
- `app/test/usage.test.ts:55-87,149`.
- `app/test/points.test.ts` (new `applying` cases).
- `app/test/feed.test.ts:38,46,55,283` and `app/test/elapsed.test.ts:8`.
- `app/test/plainWords.test.ts:117`, `app/test/registry.test.ts:99,144`, `app/test/subagentRows.test.ts:48`.
- `server/test/smoke.browser.test.ts:119`.
- `server/test/plain-words.browser.test.ts:106,112`.
- `server/test/drive-plain.test.ts:52`, `server/test/session-points.test.ts:448` (`loopWords` in the literal).
- `server/test/memory-page.browser.test.ts:211,222` and `server/test/w3-shots.real.test.ts:156`, only when the waiting seconds are added (item 4b).
- `app/test/w5Settings.test.ts:85` is NOT affected (it builds its own heading input).

## Risks

- **Closed allow list.** Editing an allow-listed line, even to reformat it, fails `no-kind-branch`. Each builder greps `no-kind-branch.allow.json` for its files first. The lines found are listed under items 6 and 7. A new line that the guard flags is rewritten, never added to the list.
- **Item 2, the wrong draft discarded.** The match is strict (an automatic draft, and a chat with the same session or a run with the same run id). The user's own drafts are never touched. The compare-and-set skips a draft being decided at the same time. A draft already `applying` is left alone.
- **Item 3, a user whose first message is not the goal** ("hi", then the task). They tick the right step by hand. The default is a heuristic. `ponytail:` comment in `chatDefaults`: "first message only; pick by job if users untick it often".
- **Item 4b may not explain all of the 10 s.** The measurement step decides. The fix removes a known per-call process spawn from the page and its polls either way.
- **Item 6 parsing.** Any test or tool that reads the status cost as a bare number must cope with the suffix while busy. Only `live.browser.test.ts` does (grep `Session cost`).
- **Item 7 tool words.** A provider whose own tool happens to be named `Read`/`Grep`/... with other input fields would show a template with an empty field. Today the provider table wins when it has the tool, and the only tables are the CLI's (same field names).
- **Browser timing (item 5).** The 800 ms route delay keeps the status visible long enough to read on slow CI.

## Changes after review

1. Tool words fallback moved into `tool-words.ts:42` (`?? src.loopWords(tool)`), `loopWords` added to `WordSources` and `server.ts`; `protocolWords` unchanged; break-it now removes the fallback. B3 also owns `tool-words.ts` and the two test files with a `WordSources` literal.
2. Item 2 settles only `by: 'auto'` siblings; new B2 unit case and break-it.
3. Item 3 test changes listed in full (`drafts-chat.test.ts:108-110,116-122`, both `chat-draft.browser.test.ts` tests rewritten); `DraftPlaybook.tsx` moved from B5 to B2, so no test file is shared.
4. Memory row titles (`MemoryPage.tsx:278,280`) given to B3 with a browser check.
5. `Section` renders the status only when `saved !== undefined`.
6. Item 1 tests: refused value `1.5`, not `0`; Memory status found by `.ssaved` or `filter({ hasText: 'Saved.' })`; "use tokens only" dropped.
7. Item 4b: seconds go into the existing `:233` and `:343` texts, counted from the first request for the `cwd`, and are added only if the measured first call with `lines=0` is still over 1 s; the fake is `memory-fake.ts` (no edit needed); `memory-page.browser.test.ts:211,222` and `w3-shots.real.test.ts:156` listed.
8. Item 2 browser step reloads before reading A's row; the words are two whole literals.
9. New words for `contextWords` with no usage, `card_queued.tsx:8` chip words, and `Cost shows after this reply`.
10. Item 5 unit cases go in `points.test.ts`; no new test file.
11. `PRICE_HINT` gets a unit assertion, a browser title check and a break-it.
12. 4a evidence adds shot 12 and `session.ts:1206`; the job-note wording (`auto-jobs.ts:22-26`) is listed out of scope with the reason (different cause and code than item 3).
13. Mod paths are under `packages/server/src/mods/`.
14. Four report lines added to item 7's out of scope.
15. Item 6 browser change reduced to waiting for idle before `live.browser.test.ts:669`.
