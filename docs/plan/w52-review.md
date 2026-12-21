**Verdict: approve once the 5 blocking fixes below are made. All are small.** The design holds up:

- **Prompt cache:** the names block is built once, when the chat opens, into the same slot as the counts line (session.ts:988). The block on each message stays in that message's history, so the start of the prompt never changes between turns.
- **Disk reads:** one item list is taken at open, so a message reads no file.
- **Tokens:** cost is estimated, then measured by T3 and by the lead after merge.
- **Playbook format:** matches the parser.

Every file:line fact I checked is correct except one, noted at the end. That covers finder.ts, session.ts, server.ts, settings.ts, agent-tools.ts, review.ts, core turn.ts and run.ts, the cited tests, and the Hermes files `prompt_builder.py` 1295-1356 and `skill-retrieval` (SKILL.md "Limitations" at 156-158, `score > 0` at bm25_retriever.py:331).

## BLOCKING

**B1. The wave 1 gate fails if T1 changes the note's words.** T1 step 4 rewrites `hintOf` (new words, new `installed` argument). But session.ts:1380 still calls `hintOf(hits)`, and two tests outside T1's files pin the old words: session-loader.test.ts:595, 601 and tool-mods.test.ts:227.
- **Fix:** in T1, make `installed?: ReadonlySet<string>` optional and keep the old first sentence. Move the new note words, and the edits to those 3 test lines and finder.test.ts:296, into T3.

**B2. T3's test list misses tests that break when `playbookFor` goes.**
- session-loader.test.ts:516-559 (four tests) read the saved-file paths from the deleted note in `w.sent[0]`. **Fix:** take the paths from `call(w, 'reins_load', { id: 'playbook:add-endpoint' })` instead. The test at 516 then only checks the load.
- :627 says `opens[0].skills` does not contain `zq-report`, but the names block now holds it. **Fix:** check `guidance` only.
- :630-639 ("an item is suggested once") goes against the new "suggested again" rule. **Fix:** flip it as T3 already says for 592, and name these lines.

**B3. Brief item 4 (bodies only through load) has no test that fails today.** The plan only deletes tests.
- **Fix:** replace session-loader.test.ts:503-514 with this: same playbook, same message. `w.sent[0]` holds `- playbook:add-endpoint:` and does not hold `1. Route in src/app.js.`, and there is no `Saved playbook ... fits` note. This fails today.

**B4. No test checks the prompt is stable from one message to the next.** In discovery.test, "request 1 and request 2" are both inside the first turn (request 2 is the `reins_find` tool round).
- **Fix:** send a second user message in the same chat. Assert that its first request has the same system text and tool list as request 1.

**B5. The stem rule is not exact, and it changes `find`, `suggest` and both other callers of `suggest`.**
- With "strip a final `s`", `this` becomes `thi`, `is` becomes `i`, `does` becomes `doe` and `thanks` becomes `thank`.
- T1 step 2 does not say whether STOP is checked before or after stemming. Checked after, `thank` and `thi` score in `fits`, which breaks section 0.2's claim that "thanks, looks good" gives nothing.
- **Fix:** stem only words of 5 or more letters, and keep a stem of at least 3 letters. Check STOP on the raw word. Add this test: `fits('thanks, looks good', [...filler(40), one('skill:ty', 'Write thank-you notes')])` is `[]`.

## NON-BLOCKING

1. **The proof is not the brief's.** The brief wants a top-6 that includes writing-plans and test-driven-development. The plan delivers both names on the milestone's `Uses skills:` line, and section 0.2 argues well why. List it in section 6 as a change from the brief that the lead accepts.
2. **The `Uses skills:` list could be cut off.** The milestone's description is about 170 characters and `lineOf` cuts at 100. T1 step 4 should say the list goes after that cut.
3. **Almost every message will get a block.** STOP holds only words of 4+ letters, so `the`, `and`, `a`, `to` and `x` score above 0. Hermes does the same, so this matches the brief. But section 3's "about 170 tokens on a message that matches" really means nearly every message. Also, the finder.test.ts:247 case (words deep inside a long MCP text) is not carried over to `fits`. Either say both plainly, or let words under 3 letters score nothing.
4. **Default on: other exact `sent` checks may now get a note.** These are session-mcp.test.ts, wave-fix.test.ts and session-loader.test.ts:588 (`['go']`). Add them to T3's "run also". The stem also changes `suggest` for learn-pass.ts:176 and session.ts:2536, so add the learn-pass tests to T1's "run also".
5. **CLI and Discord.** The CLI check covers only `<installed>`. Also assert `[Reins note` for a fitting `reins ask` message. Discord relies on reading the code (server.ts:2309 goes to the `message` action). That holds, but say so.
6. **T4's comment says "one log read per tool result", but it reads more.** Once the turn holds a `reins_load` or `reins_call`, `reviewDue` → `hardIn` → `skillItem` → `resolve(findCtx())` also runs `workflows(cwd)`, which reads every playbook file. Fix the comment, or point `skillItem` at the T3 item list.
7. **A mid-turn review can patch a skill the running turn has loaded** (via `reins_skill`). "Never touches the running turn" holds for the turn's messages, not for files. Say so.
8. **The one wrong fact: the "before" numbers.** w49-plan.md:7-13 holds the numbers from before W49 (17,125 tokens, 23.7 s), not 15,376 tokens and 2.0-2.5 s. The lead should measure "yo" tokens and first-reply time on 45c4108 before merging, and run prompt-size.test.ts there to confirm 8,175. Otherwise the W50 changes blur the difference.
9. **Small:** `countsLine` and `namesBlock` each walk the rows. Both could read the one list taken at open.

Plan mode is on and the tools to write a plan file or exit plan mode aren't available in this session, so the review is printed only. Nothing was edited.