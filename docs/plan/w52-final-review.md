**Verdict: approve after one small fix (B1).** The rest of W52 does what the owner asked:

- **Names list and rule:** every name plus the "Before you reply, scan the installed names below…" rule is in the system prompt, built once at open (`session.ts:966`, `session.ts:992`, `finder.ts:396-403`).
- **Per-message top matches:** `fits()` returns the best 6, on by default, ranked over the list taken at open (`session.ts:1370-1379`). Nothing is read from disk on a message.
- **Bodies only on `reins_load`:** `playbookFor` is gone, and the note carries one line per item.
- **Cache-stable:** the prompt slot is fixed at open, and the note goes in the user message. The B4 test checks a second user message.
- **"yo":** it gets no note. T3 measured +730 tokens on prompt-size.test.ts (8,175 to 8,905), which is the names block plus the rule.
- **Two built-in playbooks:** the real format, with `skills:` lines. Loading one shows its steps plus "Skills its steps use".

I could only read files in this session, so I did not run `git diff` or any test. The test results come from the T1-T4 reports.

**Today's run (e0d9178dc6ee), first problem: fixed.**
- `20-playbook.md` no longer tells the agent to search with kind playbook.
- A kind search that has hits now ends with `Other kinds that match: …` (`finder.ts:313-316`).
- The skill is in the names list either way.
- One leftover with the old advice, harmless now: `agent-tools.ts:34` still says "Find one with reins_find, kind playbook".

**Second problem (patch refused on an imported Hermes skill): smallest fix.** Change only the words at `skill-save.ts:140`:
```ts
if (s.source !== 'home') return refuse(`The skill ${name} is not in the Reins skills folder: it comes from ${s.source}, which Reins only reads. Do not change its files. If it is wrong, tell the user what to fix.`);
```
- It keeps the phrase that `skill-save.test.ts:225` checks.
- Project skills lose nothing: `40-save.md` already says they are files to edit with the file tools.

## BLOCKING

**B1. A mid-turn review writes a `turn_ended` row inside the running turn, and crash recovery takes it for the turn's end.**
- `session.ts:2374` logs `turn_ended {by:'review'}`. Before W52 that row always came after the turn had ended. With `onLive` → `reviewSoon(true)` (`session.ts:578`), it now lands in the middle of a turn.
- `recover.ts:64` only checks whether any `turn_ended` comes after the last message, so after a restart mid-turn it adds no `turn_failed 'server restarted'`.
- The feed only closes a turn on a `turn_ended` without `by`, or on a `turn_failed` (`feed.ts:233-236`, `feed.ts:239-242`). The interrupted turn then stays open after the restart and gets no failure row.
- **Fix:** at `recover.ts:64`, don't count a review's or a learn pass's row:
  `rows.slice(m + 1).some((r) => (r.type === 'turn_ended' && data(r).by !== 'review' && data(r).by !== 'learn') || r.type === 'turn_failed')`
- **Test:** add one case to the recover test: a message, then a `turn_ended {by:'review'}`, then a restart should add `turn_failed`.

## NON-BLOCKING

1. **Lead fix 9 was not done, so the open now does more file reads.** `session.ts:964` (`countsLine(findCtx())`), `:966` (`items(findCtx())`) and `:971` (the pins) each list the playbooks again, and each listing reads every playbook and template file (T3's spy counted 72 reads per open). This is not on the message path, but it adds to "yo". **Fix:** build `catalog` first, then pass the per-row counts from it: `countsLine(ctx, { ...Object.fromEntries(SOURCES.map((r) => [r.kind, catalog.filter((i) => i.kind === r.kind).length])), mcp: tools.mcpLabels() })`. Because of `??`, a row with a count given is never listed again.
2. **Disk reads on each tool result in a long turn.** Once the turn has a `reins_load` or `reins_call`, `skillItem` (`session.ts:2297-2302`) runs `resolve(findCtx())` and reads every playbook file. The comment admits this. **Fix:** look the id or name up in `catalog` instead.
3. **The app may enable Compress too early.** `hasReplied` (`app/usage.ts:147`) ignores `by`, so a mid-turn review during a chat's very first turn makes it true before the first reply. This is minor, and the same `by` check fixes it.
4. **The learn pass can be skipped after a long turn.** If the mid-turn review is still running when the turn ends, `reviewSoon()` at `session.ts:1581` starts nothing, and a mid-turn review never chains `learnIfDue` (`:2315`). The learn pass waits for the next turn, which is acceptable; it is not mentioned in any report.
5. **The names block has no cap.** That was the decision, but today's +778 tokens is for 0 MCP tools. With around 250 MCP tools, as in the comment at `finder.ts:259`, "yo" grows by about 2-3k tokens.
6. **Not yet measured.** The lead still has to measure the 45c4108 baseline and the owner's PC (W52 review note 8). The 15,410 tokens and 2.4-3.8 s "before" numbers can't be checked from the code.
7. **Untested paths.** Discord is checked only by reading the code: it uses the same `message` action. Several T3 test flips were never run against the old code (T3 report, "Tests").

The plan file and ExitPlanMode weren't available in this session, so this review is printed only and nothing was edited.