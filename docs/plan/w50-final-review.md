## W50 final review: `feat/w50-chat-look` against `abdf506`

**Verdict: not ready to merge.** There are 4 blocking items. Three of them are your (a), (b) and (c). The fourth is new: the background review's own rows still show up in the chat, including its "Nothing to save." text. Your (d) holds: the rule cannot hide a real running turn.

What I checked: I read the code and the plan, its lead-fixes section and the T3 report, and I opened all five `after-*.png` shots. I did not run any tests or `git diff`, because this session can only read files. The owner screenshots still show the old app, so I only used them for comparison.

### BLOCKING

**B1. The review's own rows are drawn in the chat, "Nothing to save." included (owner asks: no rubbish lines, no "nothing to save").**
- The review runs as a subagent and logs its reasoning, tool calls and answer as chat rows marked `step: 'review'` (`session.ts:1158`, `KEPT` at :294). Its prompt tells it to answer exactly "Nothing to save." (`review.ts:79`).
- Nothing in the app hides these rows. T3's rule (`feed.ts:324`) stops them from opening a turn, so they now land as loose rows under the reply, and the answer is styled like a real `.msg.agent` reply.
- If the person sends the next message before the review finishes, these rows join that new turn instead.
- None of the tests cover it: Test B stops its turn, so no review runs, and Test A has no review rows.
- **Fix:** in `feed.ts` `place`, before line 324, add `if (!s && data(row).step === 'review') return;`. The rows stay in the log for the Inspector. Add one feed test: a message, a reply, then review rows → no loose rows and no new turn. Add the new line to the allow list.

**B2. (a) confirmed: the composer is 196 px tall at a 520 px window.** The cause is `chat.css:74`, `.cchip.pick input { width: min(16em, 40vw) }`.
- `40vw` is measured against the window (208 px), not the column. The column is only about 210 px wide because the sidebar stays open, so the model picker fills a whole row on its own.
- It is not quite every chip on its own line: the "+" sits next to the model picker, and Auto-approve shares a line with the mic. That still makes 4 rows.
- **Fix:** `.cchip.pick input { width: auto; field-sizing: content; min-width: 6ch; max-width: 16em; }`.
- Then lower Test B's limit: assert `.composer` height ≤ 140 px at 520 px. Today it only checks each chip's height (≤ 32 px), which can never catch this.

**B3. (b) confirmed: a "Stop" chip stays in the feed after Stop.** You can see it in `after-stopped.png` and also at the end of `after-feed.png`.
- The cause: the `card_queued` rule in `feed.ts:274-280` returns false for `kind: 'stop'`, so `rows/card_queued.tsx:16` draws a "Stop" chip with empty text.
- **Fix:** at `feed.ts:279`, `return x.kind === 'stop';`. The turn's own "stopped" line already says it. Add an allow-list entry.
- Add to Test A and Test B: the feed text has no "Stop" chip (`.sx-feed .chip` with the text "Stop" count is 0).

**B4. (c) confirmed: the tool call that Stop cut shows a red "✗ failed · 2.3 s"** (`after-stopped.png`).
- The cause: an aborted call reaches `settle` with an error flag, and the engine logs it as `error: true` (`loop/engine.ts:987`). Then `state.ts:133` turns that into `failed`. Nothing records that a Stop caused it.
- **Fix, three places, all truthful:**
  1. `engine.ts:987`: add `stopped: true` when the turn's abort signal has fired. The signal's name inside `settle` is unverified, so check it.
  2. `state.ts:133`: `x.stopped === true ? { stopped: true } : x.error === true ? { failed: true } : {}`, and add `stopped?: true` to `Call`.
  3. `rows/engine.tsx:40,48`: add a state `stopped` that reads "stopped · 2.3 s" in `--t3` with no red bar.
- Add to Test B: the cut row has `data-state="stopped"` and the feed has no "failed".
- I don't recommend the app-only shortcut (mark the newest call of a stopped turn as stopped). It would mislabel a call that really failed.

### (d) T3's rule that review rows never open a turn: confirmed safe
- Rows from the main turn never carry `step` (`session.ts:576`). Only subagent rows do (:1158), and those come after the parent's own `tool_call` row, which has already opened the turn.
- Until the first engine row arrives, the working line is driven by `pending`. That uses `sentMessage`, which skips loose rows, so a subagent row cannot switch it off.
- There is one limit: a turn made only of subagent rows, with no row from the main engine, would show as loose rows under the working line. That does not happen today.
- The rule's real problem is B1: it hides the phantom turn but leaves the review's rows drawn.

### NON-BLOCKING
1. **Broken comments in `feed.ts`.** A PowerShell write turned backticks into control characters: line 232 has a backspace ("a row with y is"), line 250 too ("has no y"), and line 253 has a tab ("logs ool_call"). Line 125 of `chat.css` has a mis-encoded "Â· ". Retype the four comments.
2. **`state.ts:107` clears the open-call queue on every `turn_ended`,** including the review's and learn pass's cost rows (`by: 'review'` / `by: 'learn'`). If a review cost row lands while the next turn has a tool open, that call never gets its result and its row stays "running" or open. This was already true on main. Fix: `if (x.by === undefined) n.queue = [];`.
3. **Discord (`mods/discord/outbound.ts:219, 248`) reacts "succeeded" to cost rows,** and on line 248 those rows also reset the reply-text flag. Fix: skip `turn_ended` rows that have `d.by`.
4. **`session.ts:2385` has a dead branch** (`nothing || canSave ? 'nothing to save.'`); line 2384 already returns in that case. Delete it so the words are gone from the code too.
5. **When Stop has no turn to stop, nothing says so.** `session.ts:1534` drops the Stop when no plain turn is open, and once B3 is fixed the feed will draw nothing either. Consider a note row ("Nothing was running.") to keep the "nothing fails silently" rule.
6. **At about 230 px, a person's answer loses to the tool name.** The Edit row reads "Edi… you allowe…" because `.sx-asked` shrinks first (`chat.css:24`, `flex: 0 100`). Letting the line shrink first (`.sx-plain` gets the high shrink) would keep the person's answer readable. It is only cosmetic.
7. **Test B stops sampling when Stop is clicked,** so nothing tests the working line from Stop to the real end. It also has no memory-row case. Test A and the unit tests cover that case, as T3 said.
8. **Allow list for the lead:** T3's new branches (`feed.ts:324` step, `FeedView.tsx:43` `check_started`), plus the ones from B1 and B3 above.

### Owner asks, after the fixes above
| Ask | Status |
|---|---|
| Working animation from Send to the real end | OK (`after-running.png`). The Stop-to-end stretch is untested (N7). |
| Composer not tall or ugly | Fails at 520 px (B2). OK at 900 px. |
| No "you allowed it" under auto-approve | OK (`session.ts:506`, `feed.ts:251`). W47 "ask" rules still ask a person (`q.human` at :482, 501, 505; drive.ts passes `human`). |
| Four kinds plainly different, colour, light motion | OK (`chat.css:175-196`; motion only inside the reduced-motion block). |
| No rubbish lines | Fails: B1, B3. |
| Stop shows "stopped" with the real time | Turn head OK ("stopped · 2 s"). The cut tool reads "failed" (B4). |
| No em dashes | None found in `src`. |
| A table, not a switch | Yes: `TOOL_ICON`, `ROLE`, `PIECES`. |