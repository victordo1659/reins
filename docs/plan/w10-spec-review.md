# W10 spec review

Reviewed: `docs/plan/2026-11-13-w10-fresh-user-spec.md` against `4928bd1` and `docs/plan/w10-evidence/`.

**Verdict: APPROVE WITH CHANGES**

The causes hold: 4a (not lost), 2, 3, 4b, 5 and 6 match the code. Every cited file:line was opened and matches, apart from the path slip in finding 13. Findings 1 to 4 must be fixed before builders start. The rest are smaller.

---

1. **major: Item 7 tool words. The break-it proof is not real, and the merge is in the wrong place.**
   The spec merges `{ ...loopWords, ...providerTable }` inside `server.ts:309-312` and leaves `tool-words.ts` unchanged. The new unit case in `tool-words.test.ts` builds its own `WordSources`, so it never runs the `server.ts` merge. Dropping the merge would leave that test green, and only `plain-words.browser` would fail. The merge also changes what `protocolWords` means ("the provider's table").
   Change: put the fallback in `tool-words.ts:42`, where every caller goes through. Add `loopWords(tool): string | undefined` to `WordSources` (`tool-words.ts:3-7`) and use `const table = src.protocolWords(provider)?.[tool] ?? src.loopWords(tool);`. In `server.ts` add `loopWords: (tool) => loopTools.find((x) => x.name === tool)?.words`. Keep `protocolWords` as it is. Unit case: a fake source with a provider table that has `Bash`, plus loop words for `Read` and `Bash`. `Read` gives `Read the file <path>` and `Bash` gives the provider's text. Removing the `?? src.loopWords(tool)` then fails the unit case. Add `tool-words.ts` to B3's file list.

2. **major: Item 2 also discards drafts the user made by hand (behaviour beyond the item).**
   The sibling loop discards *every* open draft of the same chat or run. Case: the user presses "Save as playbook" after job 1 (draft B) and again after job 3 (draft C, different `upTo`). Approving C silently discards B, with its name, ticks and hand text, and B cannot be reopened. The bug that was reported is the stale *suggestion* (`by: 'auto'`, `drafts.ts:179`, shot 11/22).
   Change: in `decide()` settle only siblings with `x.by === 'auto'`. Add a unit case: a user draft B2 of `s1` stays `open` when B is approved. Break-it: drop the `by === 'auto'` filter and the B2 case fails.

3. **major: Item 3 and the chat-draft browser file. The tests that change are under-listed, and the B2/B5 split is not disjoint.**
   - `drafts-chat.test.ts:109` (`every((x) => x.kept)`) and `:110` (`chat: { messages: 2 ... }`) also break, not only 77 and 107-119. Expected values: `[true, false]` and `messages: 1`.
   - `chat-draft.browser.test.ts` test 1 (`:86-126`) checks both messages in the diff and the file (`:99`, `:111`, `:113` `## ` count 2). Test 2 (`:128-152`) is titled "both messages start ticked", expects `[true, true]` (`:136`) and unticks the second (`:139-149`). Both tests need rewriting, not just "the step tick checks".
   - B5's lines 97 and 137 sit inside the two tests that B2 rewrites, so the "separate hunks" claim is false. The diff is also inside B5's new `<details>`, so B2's browser test only passes once B5's fold has landed.
   Change: move the `DraftPlaybook.tsx` row of item 7 from B5 to B2. B2 then owns all of `chat-draft.browser.test.ts`, including opening "The playbook file", and no test file is shared.

4. **major: Item 7, Memory rows. The titles are not given to any builder.**
   `title="Kind of note"` and `title="Written by Reins"` go in `MemoryPage.tsx:278,280`. B5's "7 rest" files leave out `MemoryPage.tsx`, and B3 owns that file but not this row. No test is listed.
   Change: give it to B3 (B3 already owns `MemoryPage.tsx`). Test: `memory-page.browser.test.ts`, the first option's kind cell has `title="Kind of note"`.

5. **minor: Item 1. `Section` "always renders" the status in every section.**
   `Section` is also used by Providers (`settings/providers.tsx:13`) and Add-ons (`settings/addons.tsx:20`). Add-ons already has a `role="status"` (`addons.tsx:25`), so an always-there empty status adds a second status and a `min-height` gap to sections that are out of scope.
   Change: render the `<p className="hint ssaved" role="status">` only when `saved !== undefined`. Safety and Memory pass a boolean, so their element is always there and screen readers still hear the change.

6. **minor: Item 1 tests.**
   - "Type `0` in Keep points for (days) if the server refuses it": the server does not refuse 0. `settings.ts:92` only checks `Number.isInteger`, and 0 is clamped later (`:161`). Use `1.5`, which is refused.
   - The Memory section also holds `PreferencesTab`'s `role="status"` "Added." (`PreferencesTab.tsx:82`) and the action result box (`MemorySettings.tsx:188`). Use `region('Memory').getByRole('status').filter({ hasText: 'Saved.' })`, or check the `.ssaved` element, so the locator never matches two elements.
   - "Use tokens only" conflicts with `min-height: 1.2em; margin: 0`. That is fine (`no-style-literal` checks colours only), so drop the phrase.

7. **minor: Item 4b. The waiting words are under-specified, and the browser tests must change.**
   - `Starting memory...` already exists (`MemoryPage.tsx:343`), so it is not new text. Say that the seconds count goes into `:233` and `:343`.
   - "Seconds since the page asked": the page asks again on every poll (`:97-100`), so a count from each request resets every second. Count from the first request for the current `cwd` (reset where `polls.current = 0`, `:93`).
   - `memory-page.browser.test.ts:211,222` use `{ exact: true }` under `page.clock`, so they *will* change. List them as changed, not "only if". `w3-shots.real.test.ts:156` also expects `Starting memory...`. Add it.
   - The fake backend is `packages/server/test/memory-fake.ts:90`. Name it, and add it to B3's files if the hanging `settingsLines` needs an edit there.
   - Optional (YAGNI): with `lines=0` the counter only matters if the first call is still slow. Consider adding it only if B3's measurement shows over 1 s.

8. **minor: Item 2, the browser step "A's chat row reads Not saved..."**
   `DraftLine` reads the draft once on mount (`rows/draft.tsx:42-47`). If the chat view stays mounted, A's row keeps its Accept/No/Always buttons, and Accept answers 409 "This draft was already decided." Say how the test reaches the row (switch to the Chat tab, which remounts it, or reload). Otherwise the step is flaky. Also tell the builder to write the two sentences as whole literals. A bare `'run'` literal fails `no-kind-branch` (`run` is a pack kind).

9. **minor: Item 7 wording.**
   - `contextWords` with no usage yet (`usage.ts:41`, shot 06 "Chat size 0 of 1M tokens" during the first reply) has no new text in the table. Define it: `Chat size after the first reply` (the title stays `Measured after the first reply.`). Update `usage.test.ts:62,75,87`.
   - After `Turn` becomes `Reply`, `card_queued.tsx:8` still says `card delivered (mid-turn)` and `delivered with the next turn` in the same chip line. Change them to `delivered during the reply` and `delivered with the next reply`. Neither line is allow-listed.
   - Item 6: `Cost after this reply` reads like a label with its number missing. Use `Cost shows after this reply`.
   - The rest are accurate and plain, with no em dash and no kind, provider or memory name (checked against the three guards' matchers). The tool templates are data on each loop tool, not a switch in app code.

10. **minor: Item 5 test file.**
    `packages/app/test/points.test.ts` already renders `RestoreView`, so add the cases there. Drop the new `restorePreview.test.ts` and put `points.test.ts` in B4's list.

11. **minor: PRICE_HINT has no test.**
    Add one unit assertion: the `usage.ts` export, and `Chat.tsx:88`'s title holds it. The cheapest place is `usage.test.ts` for the constant. Break-it: an empty hint fails.

12. **minor: Item 4a. The conclusion is proven; add one piece of evidence and name one dropped effect.**
    Proven: `auto_job` is logged only after `remember` returns an id (`auto-jobs.ts:60-64`), and shot 11 shows "Noted in memory" under job 1. A restore logs `point_choice` but does not trigger a pass, because `idle` fires only at a task end (`session.ts:1206`). So the hide runs in the pass after job 2 (`auto-jobs.ts:67-83`), and shot 15 lists only the visible notes (`MemoryPage.tsx:262`).
    - Add shot 12 ("Memory started a store ... for this project" at Turn 2). Without it a reader may think the store did not exist for job 1. The notice comes from the store job 1's note created, and is shown on the next recall (`memory.ts:462-463`).
    - Dropped: the note left visible reads "Job finished: Please apply that discount fix again and run the tests." (shot 15). It is the same follow-up-message problem as item 3: `jobTask` takes the last user message (`auto-jobs.ts:22-26`). Fix it or list it under 4a "out of scope, noted for later".

13. **minor: Wrong paths.**
    `mods/memory-knowl/index.ts` and `mods/claude-code-cli/...` are under `packages/server/src/mods/...`.

14. **minor: Report lines dropped silently (neither fixed nor listed as out of scope).**
    "Memory keeps notes in a new folder ...\.knowl. Git ignores it.", "Files git ignores (like node_modules) are not in restore points", the memory row tag "this project", and the status-bar "None running" on the Agents page (the hint covers the page, not the bar). Add them to item 7's out-of-scope line.

15. **minor: Item 6 browser test.**
    `live.browser.test.ts:668` already polls until `costOf() > c0`. While busy, `Number(...)` is `NaN`, so the poll just waits for idle. Parsing the first `$` figure is harmless but not required. Keep the change small: wait for `Idle` before `:669` only.
