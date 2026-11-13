# W10 plan review

Reviewed: `docs/plan/2026-11-13-w10-fresh-user-plan.md` against the revised spec and the code at `feat/w10-fresh-user-fixes` (= `4928bd1`).

**Verdict: APPROVE WITH CHANGES**

Every spec item and every applied review finding maps to exactly one task. The cited file:line references match the code. The gate commands exist (`typecheck`, `lint`, `build`, `test:affected` in `package.json`; the five guard files are at the paths given). Findings 1 to 5 block a green gate or make a break-it proof false. Fix them before builders start.

Fact that drives finding 1: `scripts/test-affected.mjs:101` adds the hash of all app and server source to every `*.browser.*` fingerprint. So each task's gate re-runs every browser test, and any word one task changes that another task's browser test reads turns that gate red.

---

1. **major: B5's chip change breaks `live.browser.test.ts`, which B4 owns. The files are not disjoint, and B5's gate cannot go green.**
   `card_queued.tsx:14` draws `{d.kind} card`. `live.browser.test.ts:308` (`'steer card hold on · queued'`), `:454` (`'steer card use pnpm'`) and `:458` (`` `steer card ${text}` ``) read that chip. After B5 it reads `Steer hold on`, so these locators never match. The claim at plan line 162 ("no task's test reads another task's words") is false for the chip.
   Edit to the plan:
   - B4 Steps 5, add: "`live.browser.test.ts:308` `'Steer hold on · queued'`, `:454` `'Steer use pnpm'`, `:458` `` `Steer ${text}` `` (B5's chip)."
   - B4 Test commands: "Run the browser commands, the break-it (a) browser half and the gate only after rebasing onto the merged B5."
   - Merge order: `B2, B3, B5, B4, B1`.
   - Line 162: drop "no task's test reads another task's words"; say "except the card chip: B4's `live.browser.test.ts` reads B5's chip, so B4 rebases on B5".

2. **major: B5 leaves out three test lines its change breaks.**
   - `smoke.browser.test.ts:153` and `:569`: `getByText('card delivered (mid-turn)')`. In a plain chat the `engine:card_delivered` row is consumed by `feed.ts:232` (`delivery`) and not drawn. The only source of the text is `CARD_WORDS` (`card_queued.tsx:8`), which B5 changes.
   - `registry.test.ts:145` (`'steer card x · card delivered (mid-turn) · in build'`), `:146` and `:147` (`'steer card x'`): the chip changes.
   Edit B5 step 3: "`registry.test.ts:144-147`: `Steer x · delivered during the reply`, `Steer x · delivered during the reply · in build`, `Steer x`, `Steer x`." Edit B5 step 4: "`smoke.browser.test.ts:153,569`: `getByText('delivered during the reply')`." `engine.tsx:12` (`card delivered (${e.channel})`, drawn only for a delivery that matches no queued card) stays out of scope. Say so in the hand-back.

3. **major: B2 step 7 "`HEAD` to `1 message`" is wrong, and the browser test fails with it.**
   `chatHeading` (`DraftPlaybook.tsx:82-89`) counts `b.from.seqs`, every user message of the chat, not the ticked ones (`w5Settings.test.ts:85,88` pin this). With item 3, `from.seqs` is still `[m1, m2]`, so the heading still reads `2 messages`. Only the server's `preview.chat.messages` (`drafts.ts:82`, the kept count) becomes 1, and the unit test at `drafts-chat.test.ts:110` covers that.
   Edit B2 step 7: delete "`HEAD` to `1 message`;" and add "`HEAD` (`:24`) stays `2 messages` (it counts the chat's messages, not the ticked steps)."

4. **major: B2 step 3's run-draft case cannot approve as written, and the match field is unspecified.**
   Approving a run draft runs `printed()` then `preview()` (`drafts.ts:120-123, 88, 99`). With no stored run and no `body.text`, the diagnostics hold `GONE`, so `decide` answers 400 and nothing is settled. The test's `hand()` helper (`drafts-chat.test.ts:147-150`) also sets no top-level `runId`; only `body.from.runId` is set, and it is fixed to `'r'`.
   Edit B2 step 3: "Run case: build the three drafts with `hand()`, overriding `body.from.runId` (`'r1'`, `'r1'`, `'r2'`) and giving each a valid `body.text` (for example the text `chatDraftText` prints, with `name:` equal to the draft's name), so approve passes without a stored run. All in session `s1`, store `'k'`."
   Edit B2 step 4 to exact code, placed after `drafts.ts:155` inside `if (next === 'approved')`:
   ```ts
   const mine = b.from;
   for (const x of d.store.listDrafts(r.store, ['open'])) {
     if (x.id === id || x.by !== 'auto' || x.body.what !== 'workflow') continue;
     const f = x.body.from;
     const chat = 'chat' in mine;
     const same = chat ? 'chat' in f && f.sessionId === mine.sessionId : !('chat' in f) && f.runId === mine.runId;
     if (same) d.store.setDraftState(x.id, 'open', 'discarded', { decidedAt: clock(), words: chat ? 'A playbook from this chat was saved.' : 'A playbook from this run was saved.' });
   }
   ```
   `key` does not exist in `decide()`: use `r.store`. Match on `body.from`, because `hand()` sets no top-level `runId`.

5. **major: B1's refused-value browser step is timing-blind, so break-it (a) is not a real proof.**
   A successful save lights `Saved.` for 3 s. In `settings.browser.test.ts` the Safety numbers and the skip box (`:203-218`) save right before any new step, so `.ssaved` still reads `Saved.` when `1.5` is typed. If the builder waits for `''` (`vi.waitFor`, or `expect.poll` with a timeout over 3 s), the step also passes with `mark()` moved above `await put(...)`. Also, the alert is not inside the Safety region: `RestoreSettings.tsx:89` renders it as a sibling of the `<section>`.
   Edit B1 step 5: "After `:218`, wait until `safety.locator('.ssaved')` reads `''` (`expect.poll(..., { timeout: 5000 })`). Then fill `1.5` in 'Keep points for (days)', blur, and wait for `settingsMain(page).getByRole('alert').getByText('restore.keepDays does not take that value.')`. Then read `.ssaved` ONCE: `expect(await safety.locator('.ssaved').innerText()).toBe('')`. No poll on this read: a poll would pass after 3 s with the bug in place. The 400 console error is already filtered at `:294`."

6. **minor: B2's item 2 browser test races the automatic suggestion.**
   `auto-suggest.ts` makes A asynchronously after job 1 goes idle. `drafts.ts:178` makes no A at all once any draft of the chat exists, and its `jobTask` check skips job 1's point once a later task is logged. If the test presses "Save as playbook" before A exists, A is never made and the test checks nothing.
   Edit B2 step 7: "In the new test, after `world('c')`, wait for A's row `page.locator('.row', { hasText: /^Suggested playbook: .*\.\s+Accept\s+No\s+Always$/ })` with a 40 s timeout (the `LANE` pattern of `auto-memory.browser.test.ts:128-137`), and only then press Save as playbook. `memory.draftRuns` is on by default and the world's check passes, so nothing needs turning on."

7. **minor: B1, hook order.**
   `MemorySettings.tsx:89` and `RestoreSettings.tsx:86` return early before render. A `useSaved()` placed next to `save()` (after `:89`) breaks the rules of hooks. No lint rule catches it: `eslint.config.mjs` has no hooks plugin.
   Edit B1 steps 3 and 4: "Call `useSaved()` with the other `useState` calls, before the `if (!values)` / `if (!view)` return."

8. **minor: B3 step 5, `&lines=0` at `MemoryPage.tsx:97` breaks the URL with no folder.**
   `:97` is `` `/api/memory${cwd ? `?${query}` : ''}` ``. Appending `&lines=0` gives `/api/memory&lines=0` when `cwd === ''`.
   Edit: "`:97` becomes `` get<MemoryView>(`/api/memory?${cwd ? `${query}&` : ''}lines=0`) ``." Also: "set up `page.waitForRequest` before the action that loads the page."

9. **minor: B3 measurement is under-specified.**
   Step 1 gives no way to start a server with the real mod or to get its token. The real Knowl may also be missing; `memory-knowl-real.test.ts` "skips cleanly when the package is not installed".
   Edit B3 step 1: "Measure from a scratch script outside the repo (or an uncommitted `*.real.test.ts`, deleted before commit). Build the service with `knowlWorld` (`test/knowl-env.ts`) and `memoryHost`/`knowlBackend`, as `memory-knowl-real.test.ts` does, and time `view(cwd)` against `view(cwd, { lines: false })`: the first call, then a second one. If Knowl is not installed, say so in the report and skip the waiting seconds."

10. **minor: B3 unit steps.**
    - `tool-words.test.ts:10`: the `sources()` default needs `loopWords: () => undefined`, or every existing case fails the type check.
    - `memory-service.test.ts`: with `hang` holding `settingsLines`, `view(cwd)` takes the full 10 s `ROUTE_MS`. Run the "still calls it" case on a fresh fake, or `hang.delete('settingsLines')` first. Assert the elapsed time (`< 200`), not a test timeout, so break-it (a) fails on the number.

11. **minor: B4 step 5, where to read the Model title.**
    The title is `block ?? ...`, so it only holds the hint while idle and not asking. `live.browser.test.ts:683` must keep `'Answer the switch question first.'`.
    Edit: "Read `model.getAttribute('title')` right after `:653` (idle) and expect it to contain `per million tokens`."

12. **minor: B5 step 4, the hint placement.**
    Edit: "In `AgentBoard.tsx`, insert `<p className="hint">Your chats and the helpers they started: what each is doing, and which need you.</p>` between `</header>` (`:110`) and `<div className="agsplit">`. `agents.browser.test.ts`: `page.getByRole('main', { name: 'Agents' }).getByText('Your chats and the helpers they started', { exact: false })` is visible."

13. **minor: gate command chaining.**
    `npm run build; $env:CI='1'; npx vitest run ...` runs the tests against a stale build when the build fails. Edit every one-line chain (plan lines 12, 44, 71, 101, 127, 151, 164) to `npm run build; if ($?) { $env:CI='1'; npx vitest run ... }`.

14. **note, hidden traps checked, no change needed.**
    - `no-kind-branch.allow.json` pins exact trimmed text, not line numbers (`no-kind-branch.test.ts:114-128`), so lines that only shift are safe. The task lines that are allow-listed: `shell.ts` interface, signature and model item; `Chat.tsx:89`; `feed.ts` `closePlain(w, row.ts, 'done');` and the `card_queued` steer/now line; `AgentBoard.tsx` `<div className="now">` and the Stop lines; `drafts.ts` `const finished`; `loop/tools.ts` shell `run:` line. None is on a line the plan edits. The code in finding 4 has no quoted kind word.
    - `plain-words.browser.test.ts:106,112`: Edit keeps `Change the file` from `claude-code-cli/tool-words.json`. Read has no table entry, so it falls to `loopWords`. The new expectations hold.
    - Shot tests (`w3-shots`, `w9-shots`, all `*.real`) are never run by `test:affected` and compare no pixels. Only `w3-shots.real.test.ts:156` pins a changed word, and it is listed.
    - Words shared by server and app: only B2's two discard sentences (server-made, shown verbatim by `rows/draft.tsx`). No app copy exists.
    - `memory-settings.browser.test.ts:126` (`mem.getByRole('status')`) is chained with `getByText('All good.')`, so B1's extra status element does not break it.
