**Verdict: not ready to build.** The plan covers all five owner items and its causes match the screenshots. Five fixes are needed first. B1 to B4 are bugs that would ship. B5 is a test gap against the brief.

I opened all three shots (shot3 is a `.webp`). They confirm causes 2, 3 and 4a to 4e. Shot 2 also shows a bug the plan misses (B1).

Every file:line I could check matches abdf506. Two small corrections: the loop file is `packages/server/src/loop/engine.ts`, and the allow list is keyed by line text, not line number (the 2380 line is at `no-kind-branch.allow.json:1201`).

**W47 and fence: not weakened.**
- On the server, the only change is the `by: 'auto'` tag on the answer row (session.ts:506).
- A question marked `q.human` still skips every automatic path (session.ts:482, 501, 505 and the engine route at 574). T1 tests that a `human` request still waits with auto-approve on.
- The feed hides only answered `y` rows that carry `by`. Open questions stay full cards, and a fence "no" stays a loud row.

**Look plan:** every token it names exists in tokens.css, and every animation goes inside the existing reduced-motion block. Nothing is copied: `answerWords` is shared, there is one WorkingLine, and icons come from a table.

## BLOCKING

**B1. A turn's time starts at the wrong row when a memory row comes first.**
- `openPlain` (feed.ts:184) only takes the start from the message when the message is the very last piece. The memory row is a loose piece that sits after it, so the turn starts at the first engine row instead.
- Shot 2 shows it: the head says "running · 6 s" while the footer says "Running · 14 s". This breaks the W49 turn-time rule and item 5's "real time".
- Fix (T2): add one helper, "the newest user message with only loose rows after it", and use it in both `openPlain:184` and `pending` (#5).
- Test: message, memory row at +2 s, engine row at +8 s, `turn_ended {stopped:true}` at +10 s → "stopped · 10 s". Also add a memory row after the message in Test A.

**B2. A person's answer goes on the wrong tool row when several calls come at once.**
- The engine logs every call in a batch first (loop/engine.ts:914) and asks afterwards (997). So "pair with the newest call" puts every answer on the last call, and the map keeps only one mark. Shot 3 shows exactly this pattern: 5 tools, then 5 answers.
- Fix: `askTool` (drive.ts:219) adds `callId: req.id` to the question, and `Question` gets `callId?: string`. T2 pairs on `tool_call.data.id === q.callId` and uses newest-call only when `callId` is missing (old logs).
- Test: two tool_calls, then two answers from a person → each call gets its own mark.

**B3. Stop shows a second "Reply" when the turn throws.**
- When `lent.turn` throws, session.ts:1441 has already logged a cost row (`turn_ended {text:''}`, no `by`) before plainTurn's catch runs.
- With T2's rule, that row closes the turn as "done". The new `stopped` row then opens "Reply 2 · stopped · <1 s".
- Fix (T1): tag the turn's own cost rows `by: 'cost'` (session.ts:1420, 1441, 1481, 1561, 1563). Feed rule for any `turn_ended` with `by`: add the cost to the open turn when `by === 'cost'`, and never open or close a turn.
- T1's throw test must make the fake reject with `paid: {cost: 0.01}`.

**B4. A review cost row can close the next turn as "done".**
- T2 #4 uses `!w.plain && typeof x.by === 'string'`. The review runs in the background and the next message does not wait for it (session.ts:1581). If its cost row lands while the next turn is open, it closes that turn as "done" and adds the review's cost to it.
- Fix: drop `!w.plain &&` (it becomes part of the B3 rule).
- Test: message, engine text, `turn_ended {by:'review'}` → the turn is still running with cost 0.

**B5. Test A checks only three of the four kinds.**
- The brief asks for four kinds with distinct classes. Test A has no Reins note, so `.sx-reins` is never checked.
- Fix: add `note {text:'The hook fmt added a line.'}` to the rows. Assert `.sx-reins` count is 1 and its colour differs from `.msg.agent`.

## NON-BLOCKING

1. **Old chats will still say "you allowed it".** Logs from before T1 have an auto yes with no `by`, so the feed reads it as a person's yes. The owner's current chat (shot 3) would show the mark on every tool row. Option: treat a `y` with no `by` and the same timestamp as its question as automatic.
2. **Grep and Glob lose their search icon.** `STATE_OF` maps them to `reading`, which is a step back from today (engine.tsx:21). Fix: look up `TOOL_ICON[tool] ?? TOOL_ICON[STATE_OF[tool]]`. It is still one table.
3. **T3's chat.css range is wrong.** It says "108-223 only", but T3 also deletes `.toolrun` (24-29) and must restyle `.tool` (16-31). Change it to "16-31 and 108-223".
4. **Two colours for "running".** The spinner uses `--accent`, but the turn head, knot dot and flow use `--run` (chat.css:129, 170, 218). Pick one.
5. **Untested:** the working line without tool details ("Trying it · git log"), and no visible "running · N s" head. Add to Test B: one Bash call in the fake turn; assert the `.sx-working` text has no command and `.sx-turn .sx-kstate` is hidden while running.
6. **Reduced motion is untested.** Add to Test B: `page.emulateMedia({reducedMotion:'reduce'})`, then `.sx-working` has animation-name `none`.
7. **Allow list.** T1's new `intent?.kind === 'stop'` check and T2's `x.kind === 'tool'` are new kind branches. Run `allow-sync.py` after both tasks, not only when a listed line changes.
8. **Discord wording changes.** With `by: 'auto'`, Discord's outbound.ts:153 says "auto" instead of "app". Add `discord-outbound.test` to T1's test list. Also, outbound.ts:219 reacts "succeeded" to a stopped `turn_ended`; it should check `stopped`.
9. **Item 1 is only unit-tested for the owner's exact case.** Test B has no memory row, so the shot 1 case is covered only by the feed unit test. Add a memory row if `browserLoop` can seed one.