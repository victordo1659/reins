**Verdict: fix two things, then build.** The design is sound: the cuts are worth making, no tool leaves the list, and no two tasks share a file. I ran nothing, so the measured sizes are not re-measured, but the plan's sums add up.

## BLOCKING

1. **`packages/server/test/agent-tools.test.ts:143` breaks and no task owns it.**
   - It expects the chat's guidance to contain "Do not ask the user in the chat", which cut 2 removes. Task B lists only `guidance.test.ts:159` and `:165`, and `agent-tools` is not in B's done check, so B would report green.
   - **Fix:** add the file to B. Make line 143 check words that stay, like "before you change any file", and add `agent-tools` to B's done list.

2. **`docs/plan/w60-plan.md:275`: the quality runs reach the owner's real Knowl home, and the plan gives no login.**
   - "Use a temp home" is not enough. Knowl's home comes from `KNOWL_HOME`, else `~/.knowl` (`mods/memory-knowl/index.ts:242`, `:301`), and `REINS_HOME` does not change it.
   - A plain agent query can also bring in the owner's global notes (`client.ts:83-84`). That spoils the before/after result and sends those notes to the provider.
   - A temp Reins home has no saved login, and "the tool calls are in the chat" does not say how to read them without opening the app.
   - **Fix:** say "headless `serve` and the HTTP log, as in `bench/harness/reins.mjs`, with the env of `bench/lib/setup.mjs:103-104`". That sets `REINS_HOME`, `KNOWL_HOME`, `CLAUDE_CONFIG_DIR` and the token. Keep one home and project for the linked deploy tasks, and use fresh ones for each repeat and build.

## NON-BLOCKING

**Wrong claims and lost words**
- **Plan:167 (cut 4):** "the tool says all three" is wrong. `reins_skill` (`agent-tools.ts:93`) never says "plain Markdown". The comment at `agent-tools.ts:358` records three refused saves over playbook syntax, and text that starts with `---` is still read as a whole playbook file (`:362`). Keep "steps in plain Markdown" in the guidance or add it to the tool, then adjust the 44 saved.
- **Plan:13:** the guidance cuts add up to 230, not 220 (102 + 54 + 44 + 30). The totals already use 230.

**Tests**
- **Plan:219 (task A):** removing `agentNote` makes `memory-knowl-tools.test.ts:105-113` fail, because it reads the note and expects the live schema unchanged. A owns the file, but the plan should say to rewrite that test. Keep it going through `hostConfig`, so the wiring is tested and not only `forAgent`.
- **Plan:230:** the budget test cannot show 11,151 "with the old code" through `forAgent`, which does not exist yet. It would fail on the missing function. First put the recorded tools in with today's cut and note, see it go over budget, then switch to `forAgent`.

**Brief items done halfway**
- **Item 2** asks for a quote and a size for what goes. Cut 1 quotes only examples, and cuts 3 to 5 give one total each. A size per quoted phrase in cuts 3 and 4 is enough.
- **Item 4** asks how often one more call is needed. The plan gives break-even points and says real use was not measured. That is fair, since no tool moves.

**Size run**
- **Plan:274:** this uses the owner's real home and leaves a "yo" chat per run. The brief forbids that home, so the owner's yes must cover both facts.

**Can be left out**
- **Task C, step 2** (`memory tool 1`, the third argument, the `engine.ts` edit): plain `tool 1` to `tool 3` already hides the names, and the order identifies them when nothing is pinned. Without it, C is `sizes.ts`, the script and the test.
- **Bench N4** has the same prompt as the last row of the table. K1 to K3 always run first, so they need no listing.

**Checked and fine**
- The code places named at `index.ts:638`, `shared.ts:154`, `session.ts:2952` and `memory-knowl-tools.test.ts:230` are right.
- Every field of the three recorded Knowl tools has words in cut 1, and no entry is extra.
- `copy-mods.mjs` copies the new JSON file into the build.
- `SIZE_LINE` does need `_`.
- The builder tasks open no window and do not move the mouse.