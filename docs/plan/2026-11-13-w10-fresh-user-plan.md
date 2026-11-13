# W10 build plan: fresh-user fixes

Spec: `docs/plan/2026-11-13-w10-fresh-user-spec.md` (revised after review). Read your item(s) there in full before starting; this plan only orders the work. Branch from `feat/w10-fresh-user-fixes`, one branch per task (`w10/b1-settings` ... `w10/b5-words`).

## Rules for every task

- Touch only the files listed for your task. If you need another file, stop and ask.
- Before editing, grep `packages/core/test/no-kind-branch.allow.json` for each of your source files. Never change an allow-listed line (exact text). If the guard flags a NEW line of yours, rewrite the line; never add to the allow list.
- No em dash anywhere (code, tests, comments, commit messages). No kind, provider or memory names in app or server code.
- Order: write or change the test, run it and see it fail, then change the code, then see it pass.
- Commands are PowerShell (the repo runs on Windows). Unit test: `npx vitest run <file>`.
- Browser tests (`*.browser.test.ts`): `npm run build` first, then `$env:CI='1'; npx vitest run <file>`. Rebuild after every source change before re-running a browser test.

## Gate (every task, before hand-back)

```
npm run typecheck            # = tsc --noEmit (core, server, tests) && tsc --noEmit -p packages/app
npm run lint
npx vitest run packages/core/test/no-kind-branch.test.ts packages/core/test/no-style-literal.test.ts packages/server/test/no-memory-name.test.ts packages/server/test/no-provider-name.test.ts packages/server/test/no-emdash.test.ts
npm run build
$env:CI='1'; npm run test:affected
```

All must be green. Hand-back report: the files changed, each test command with its pass output line, the break-it result (which test failed, with its message, and that it passed again after restoring), and anything skipped.

---

## B1. Settings "Saved." sign (spec item 1)

**Goal.** Safety and Memory settings show `Saved.` for 3 s after a successful autosave; a refused save shows the alert and no `Saved.`.

**Files.** `packages/app/src/settings/Section.tsx`, `packages/app/src/settings/settings.css`, `packages/app/src/RestoreSettings.tsx`, `packages/app/src/MemorySettings.tsx`, `packages/app/test/w5Settings.test.ts`, `packages/server/test/settings.browser.test.ts`, `packages/server/test/memory-settings.browser.test.ts`.

**Steps.**
1. `w5Settings.test.ts`: add the three render cases (`saved` gives `role="status"` with `Saved.`; `saved={false}` gives the empty element; no prop gives no `ssaved`). Run, see fail.
2. `Section.tsx`: `useSaved()` hook and the `saved?: boolean` prop, element only when `saved !== undefined`. `settings.css`: `.ssaved`.
3. `RestoreSettings.tsx`: `useSaved()`, `mark()` after the PUT inside the `try`, `saved` through `RestoreSettingsView` to `Section`. Unit test passes.
4. `MemorySettings.tsx`: same in `save()`; `act()` does not mark.
5. Browser: `settings.browser.test.ts` (untick "Run the check after a job that changed files", `.ssaved` reads `Saved.`; type `1.5` in "Keep points for (days)", alert shows, `.ssaved` empty). `memory-settings.browser.test.ts` (tick "Tidy on its own", `region('Memory').getByRole('status').filter({ hasText: 'Saved.' })` visible).

**Test commands.**
```
npx vitest run packages/app/test/w5Settings.test.ts
npm run build; $env:CI='1'; npx vitest run packages/server/test/settings.browser.test.ts packages/server/test/memory-settings.browser.test.ts
```

**Break-it.** (a) Move `mark()` in `RestoreSettings.tsx` above `await put(...)`: rebuild, `settings.browser.test.ts` refused-value step fails. (b) Stop passing `saved` into `Section` from `RestoreSettingsView`: `w5Settings.test.ts` fails. Restore both, all green.

**Done.** Tests above green, gate green, Providers and Add-ons sections render no `ssaved` element.

---

## B2. Drafts: settle the stale suggestion, first message only, file fold (spec items 2, 3, 7 playbook file row)

**Goal.** Approving a draft discards the open automatic drafts of the same chat or run; a chat draft ticks only the first message; a chat draft's file diff sits in a closed "The playbook file" fold.

**Files.** `packages/server/src/drafts.ts`, `packages/server/src/chat-draft.ts`, `packages/app/src/rows/draft.tsx`, `packages/app/src/DraftPlaybook.tsx`, `packages/server/test/drafts-chat.test.ts`, `packages/server/test/chat-draft.test.ts`, `packages/server/test/chat-draft.browser.test.ts`.

**Steps.**
1. Item 3 unit: `chat-draft.test.ts:60-62` expects `keep: ['3']`, renamed "...keep the first message only". `drafts-chat.test.ts:77,108-110,116-122` as the spec lists. Run, see fail.
2. `chat-draft.ts` `chatDefaults`: `keep: own.slice(0, 1).map(...)`, plus the `ponytail:` comment from the spec's Risks. Unit tests pass.
3. Item 2 unit, `drafts-chat.test.ts`: the auto A / user B / user B2 / other-session C case, the run `r1`/`r2` case, the discard-B case. Run, see fail.
4. `drafts.ts` `decide()`: after `next === 'approved'`, loop over `listDrafts(key, ['open'])` filtered to other ids, `by === 'auto'`, same source; `setDraftState(x, 'open', 'discarded', { decidedAt, words })` with the two whole-literal sentences. Unit tests pass.
5. `rows/draft.tsx:29`: append the stored words to `Not saved: {title}.` when present.
6. `DraftPlaybook.tsx:231-236`: for `pre.chat`, wrap the sub line and the `Changes` group in `<details><summary>The playbook file</summary>...</details>` (closed). Run drafts unchanged.
7. Browser, `chat-draft.browser.test.ts`: `HEAD` to `1 message`; rewrite test 1 and test 2 as the spec says (open "The playbook file" first); add the item 2 test (auto suggestion on, job passes, Keep, Save as playbook, Approve, Suggested group gone, `page.reload()`, A's row reads `Not saved: ... A playbook from this chat was saved.` with no Accept button).

**Test commands.**
```
npx vitest run packages/server/test/chat-draft.test.ts packages/server/test/drafts-chat.test.ts
npm run build; $env:CI='1'; npx vitest run packages/server/test/chat-draft.browser.test.ts packages/server/test/drafts.browser.test.ts
```
(`drafts.browser.test.ts` is run unchanged to prove "Changes from the run" still shows open.)

**Break-it.** (a) Remove the sibling loop: the A case in `drafts-chat.test.ts` fails. (b) Drop the `by === 'auto'` filter: the B2 case fails. (c) Match on `sessionId` only for run drafts: the `r2` case fails. (d) Restore `own.map(...)`: `chat-draft.test.ts` fails. Restore all, all green.

**Done.** Tests above green, gate green, no bare `'run'` literal added.

---

## B3. Memory view without lines, tool words fallback, memory row titles (spec items 4b, 7 tool words, 7 memory rows)

**Goal.** The Memory page asks for `/api/memory` with `lines=0` and the server then skips `settingsLines`; built-in loop tools get plain words through one fallback in `tool-words.ts`; memory rows carry hover titles. Timings reported.

**Files.** `packages/server/src/memory.ts`, `packages/server/src/server.ts`, `packages/server/src/tool-words.ts`, `packages/server/src/loop/tools.ts`, `packages/app/src/MemoryPage.tsx`, `packages/server/test/memory-service.test.ts`, `packages/server/test/memory-page.browser.test.ts`, `packages/server/test/w3-shots.real.test.ts`, `packages/server/test/tool-words.test.ts`, `packages/server/test/drive-plain.test.ts`, `packages/server/test/session-points.test.ts`, `packages/server/test/plain-words.browser.test.ts`.

**Steps.**
1. Measure BEFORE: time `GET /api/memory?cwd=...` (first call after server start, then a poll call) with the real memory mod, where `memory-knowl-real.test.ts` runs (for example `Measure-Command { Invoke-WebRequest ... }` against a started server). Write the numbers down.
2. `memory-service.test.ts`: fake with `hang: new Set(['settingsLines'])`; `view(cwd, { lines: false })` answers under 200 ms with `lines: []` and no `settingsLines` in `calls`; `view(cwd)` still calls it. Run, see fail.
3. `memory.ts`: `view(cwd, o?: { lines?: boolean })` and its type (`:75`). `server.ts:887`: pass `{ lines: url.searchParams.get('lines') !== '0' }`. Unit test passes.
4. `memory-page.browser.test.ts`: assert the page's `GET /api/memory` carries `lines=0` (`page.waitForRequest`); assert the first option's kind cell has `title="Kind of note"`. Run, see fail.
5. `MemoryPage.tsx`: add `&lines=0` at `:97`; `title="Kind of note"` at `:278`, `title="Written by Reins"` at `:280`. Browser test passes.
6. Measure AFTER (same two calls, `lines=0`). If the first call is still over 1 s: report the split (`health`, `answerOf`, the rest), add the waiting seconds to `:233` and `:343` exactly as the spec says, change `memory-page.browser.test.ts:211,222` to `{ exact: false }` and `w3-shots.real.test.ts:156` to a prefix, then stop. If not: skip the seconds and leave those three lines alone.
7. `tool-words.test.ts`: provider table with `Bash`, `loopWords` for `Read` and `Bash`; `Read` with `file_path` gives `Read the file <path>`, `Bash` gives the provider text. Run, see fail (also a type error until step 8).
8. `tool-words.ts`: `loopWords(tool)` in `WordSources`; `:42` becomes `src.protocolWords(provider)?.[tool] ?? src.loopWords(tool)`. `loop/tools.ts`: a `words` field on the tool type and the seven templates from the spec. `server.ts`: `loopWords: (tool) => loopTools.find((x) => x.name === tool)?.words` next to `loopText`. `drive-plain.test.ts:52`, `session-points.test.ts:448`: add `loopWords: () => undefined`. Unit tests pass.
9. `plain-words.browser.test.ts:106,112`: `Read the file ...` instead of `Reads a text file ...`.

**Test commands.**
```
npx vitest run packages/server/test/memory-service.test.ts packages/server/test/tool-words.test.ts packages/server/test/drive-plain.test.ts packages/server/test/session-points.test.ts
npm run build; $env:CI='1'; npx vitest run packages/server/test/memory-page.browser.test.ts packages/server/test/plain-words.browser.test.ts packages/server/test/memory-settings.browser.test.ts
```
(`memory-settings.browser.test.ts` is run unchanged to prove Settings > Memory still gets its lines; it belongs to B1, do not edit it.)

**Break-it.** (a) Ignore `o.lines` in `view()`: the hanging unit case times out. (b) Drop `&lines=0` in `MemoryPage.tsx`, rebuild: the request check fails. (c) Remove `?? src.loopWords(tool)`: the `Read` unit case fails. Restore all, all green.

**Done.** Tests above green, gate green, before/after timings in the report, and whether the waiting seconds were added (with the numbers that decided it).

---

## B4. Restore status, cost while busy, chat size, price hint (spec items 5, 6, 7 chat size and price rows)

**Goal.** "Putting files back..." shows while a restore runs; the cost reads `Cost shows after this reply` or `$X + this reply` while busy; chat size reads as a percentage; the Model picker title explains the price unit.

**Files.** `packages/app/src/RestorePreview.tsx`, `packages/app/src/shell.ts`, `packages/app/src/usage.ts`, `packages/app/src/Chat.tsx`, `packages/app/test/points.test.ts`, `packages/app/test/shell.test.ts`, `packages/app/test/usage.test.ts`, `packages/server/test/job-card.browser.test.ts`, `packages/server/test/live.browser.test.ts`.

**Steps.**
1. `points.test.ts`: `view(p, { applying: true })` holds `role="status"` and `Putting files back...`; without it, not. Fail, then add the line in `RestoreView`. Pass.
2. `shell.test.ts`: `:23` expects `$0.3100 + this reply`; add the four new cases. Fail, then change `statusItems` body only (not the allow-listed signature, interface or model line). Pass.
3. `usage.test.ts`: new `contextWords` texts and titles (`:55-87,149`, no-usage `Chat size after the first reply`), `PRICE_HINT` assertion. Fail, then change `contextWords` and export `PRICE_HINT`. Pass.
4. `Chat.tsx:88`: title joins `In use: ...` and `PRICE_HINT`. Do not touch `:89`.
5. Browser: `job-card.browser.test.ts` routes the restore POST with an 800 ms wait, sees the status, then "Restored". `live.browser.test.ts`: `:129` `Chat 3% full`, `:703` `Chat at least 1% full`, wait for `.statusbar [data-status="idle"]` before `:669`, and the Model combobox `title` holds `per million tokens`.

**Test commands.**
```
npx vitest run packages/app/test/points.test.ts packages/app/test/shell.test.ts packages/app/test/usage.test.ts
npm run build; $env:CI='1'; npx vitest run packages/server/test/job-card.browser.test.ts packages/server/test/live.browser.test.ts
```

**Break-it.** (a) Delete the status line in `RestoreView`: `points.test.ts` and `job-card.browser.test.ts` fail. (b) Add the suffix when idle: the idle case in `shell.test.ts` fails. (c) Drop `waiting` from `busy`: the waiting case fails. (d) `PRICE_HINT = ''`: `usage.test.ts` fails. Restore all, all green.

**Done.** Tests above green, gate green, `no-kind-branch` green with `shell.ts` and `Chat.tsx` allow-listed lines byte-identical.

---

## B5. Feed and page words (spec item 7, remaining rows)

**Goal.** `Reply N` instead of `Turn N`; reasoning summary without the token count (count in the title); card chip shows the capitalised kind and the new delivery words; Agents page hint line.

**Files.** `packages/app/src/feed.ts`, `packages/app/src/rows/engine.tsx`, `packages/app/src/rows/card_queued.tsx`, `packages/app/src/AgentBoard.tsx`, `packages/app/test/feed.test.ts`, `packages/app/test/elapsed.test.ts`, `packages/app/test/plainWords.test.ts`, `packages/app/test/registry.test.ts`, `packages/app/test/subagentRows.test.ts`, `packages/server/test/smoke.browser.test.ts`, `packages/server/test/agents.browser.test.ts`.

**Steps.**
1. `feed.test.ts:38,46,55,283`, `elapsed.test.ts:8`: `Reply`. Fail, then `feed.ts:146`. Pass.
2. `plainWords.test.ts:117`, `registry.test.ts:99`, `subagentRows.test.ts:48`: summary `How the AI reasoned` with the count in `title`. Fail, then `engine.tsx:38`. Pass.
3. `registry.test.ts:144`: `Steer x · delivered during the reply`; new stop-kind case gives chip `Stop`. Fail, then `card_queued.tsx:8` words and `:14` chip (`d.kind` with first letter upper-cased, no ` card`; no kind literal). Pass.
4. `agents.browser.test.ts`: the hint line is visible. `smoke.browser.test.ts:119`: `/^Reply 1 · done/`. Then `AgentBoard.tsx`: the hint under the header (do not touch allow-listed lines there).

**Test commands.**
```
npx vitest run packages/app/test/feed.test.ts packages/app/test/elapsed.test.ts packages/app/test/plainWords.test.ts packages/app/test/registry.test.ts packages/app/test/subagentRows.test.ts
npm run build; $env:CI='1'; npx vitest run packages/server/test/smoke.browser.test.ts packages/server/test/agents.browser.test.ts
```

**Break-it.** (a) Keep ` card` in the chip: the stop case in `registry.test.ts` fails. (b) Put the token count back in the summary: `plainWords.test.ts` fails. Restore both, all green.

**Done.** Tests above green, gate green.

---

## Parallelism and merge order

- All five tasks run at once: their source and test files are disjoint, and no task's test reads another task's words (checked: `Turn N` is read only by B5's tests, `Chat size` and `Session cost` only by B4's, `Reads a text file` only by B3's, the `Changes` group only by B2's).
- Merge into `feat/w10-fresh-user-fixes` in this order: B2, B3, B4, B1, B5 (server changes first, so later merges rebuild on them). Each merge is a fast review plus the gate on the merged branch.
- After the last merge: `npm run build; $env:CI='1'; npm run test:affected -- --all`, plus the gate. Report any failure with its output; do not fix across tasks without saying so.
