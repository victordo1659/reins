# W49 T7 report: a shorter prompt for every message

## Result

The "yo" request in the test went from **9,194 to 8,175 tokens** (chars/4), about 11% less. It is **not** half. The done-when ("half or fewer of 17,125 on the owner's PC") is **not met**. I did not measure the owner's PC.

The test's 9,194 is well under the owner's 17,125. Two causes I could not see here:
- Knowl's real tool descriptions are longer than the fake's.
- chars/4 undercounts real tokens for JSON and code.

## Before and after (test rig: 168 skills, AGENTS.md 8 KB, USER.md 3.6 KB, Knowl's 3 tools)

| Part | Before | After |
|---|---|---|
| system (all) | 4,914 | about 4,909 |
| &nbsp;&nbsp;AGENTS.md | 2,093 | 2,093 (the owner's own file) |
| &nbsp;&nbsp;USER.md block | 905 | 905 (the owner's own file) |
| &nbsp;&nbsp;Knowl guidance | 366 | 366 (see below) |
| &nbsp;&nbsp;other guidance | about 1,300 | about 1,300 |
| loop tools (Read, Write, Edit, Glob, Grep, TodoWrite, PowerShell) | 1,527 | 1,527 |
| reins_helpers | 321 | 290 |
| reins_skill | 350 | 286 |
| reins_memory | 232 | 206 |
| reins_find, reins_load, reins_call | 402 | 402 |
| web_search, web_fetch | 292 | 0 (loaded on first use) |
| knowl_query, knowl_store, knowl_update | 1,122 | 522 (the fake gives 400 characters each after the cut) |
| **total** | **9,194** | **8,175** |

The remaining weight is mostly the owner's AGENTS.md and USER.md (about 3,000), the loop tools (about 1,500, in `loop/tools.ts`, not T7's file) and the guidance files. Cutting those means editing the user's own files or files outside T7's table. I did not do it.

The trace time from T2 is not in this report: this run has no real provider, so there is no meaningful figure.

## What changed

- `session.ts` (pins block): the two web tools are never pinned into the tool list. They load on first use. `reins_find` finds them and the counts line says how. A user's saved pin of `tool:web_search` or `tool:web_fetch` is now ignored for the tool list, though Settings still shows it. The default pins are unchanged.
- `agent-tools.ts`: shorter descriptions for `reins_helpers`, `reins_skill` and `reins_memory`. No behaviour change.
- `mods/memory-knowl/index.ts`: Knowl's own description of each agent tool is cut to 400 characters. Reins' note on it (when to call `knowl_query`) stays whole. `mod.json` and `tools.json` are unchanged.
- `loop/engine.ts`: not changed. It already sends one tool list for the whole chat, and the cache rule at `session.ts:940` holds, because the pins are read once at open.
- `test/memory-knowl-tools.test.ts`: one line, because the test compared the description with Knowl's whole text. It now expects the 400 character cut. Nothing else owns this file.
- New `test/prompt-size.test.ts`.

## Done differently, and why

- **The budget is not half.** After step 1 the table showed that only about 1,000 of the 9,194 tokens are in T7's files. I wrote the budget as 8,300 (about 1.5% above the measured 8,175) so the test fails on any new growth. It fails today's code: the old figure is 9,194.
- **The test could not fail before the budget was written** (review item). I ran it first with 8,000, saw 9,194 fail, then set the figure after the cut.
- **`memory-knowl/guidance.md` is not changed.** I shortened it, but `memory-knowl-tools.test.ts` pins its exact words ("the exact words of the spec"). I put the old text back instead of changing a pinned spec. It still says "call knowl_query once before project work" and "the notes recalled in the message". That text no longer fits the no-recall default. Whoever owns the spec should shorten it. It is worth about 170 tokens.
- **No heuristics** about plain replies, as the lead fixes say. The cuts apply to every message.
- **`reins_skill` and `reins_helpers` stay fixed.** Their guidance files tell the agent to use them by name.

## Tests

| File | Result |
|---|---|
| `prompt-size.test.ts` (new, 2 tests) | budget test failed before the change (9,194 over 8,000); 2 of 2 pass after |
| `agent-tools.test.ts` | 22 passed |
| `agent-tools-pure.test.ts` | 39 passed |
| `loop-agent-tools.test.ts` | 14 passed |
| `session-loader.test.ts` | 43 passed |
| `session-pins.test.ts` | 5 passed |
| `tool-mods.test.ts` | 24 passed |
| `kinds-w32.test.ts` | 51 passed |
| `settings.test.ts` | 39 passed |
| `restore-routes.test.ts` | 17 passed |
| `memory-session.test.ts` | 15 passed |
| `memory-knowl-tools.test.ts` | 18 passed (after the one-line edit; 1 test failed on the 400 character cut before it) |
| `no-kind-branch`, `no-style-literal`, `no-cli`, `no-emdash`, `no-login`, `no-memory-name`, `no-provider-name` | 30, 10, 3, 1, 13, 4 and 3 passed |
| `tsc --noEmit -p .` | clean |
| eslint on the changed files | clean |

`settings.browser.test.ts` was not run, and neither was the whole server suite. No app code changed, so the app tests, `tokens.test.ts` and `tsc -p packages/app` were not run. The guard needed no allow list change.

## Files changed

- `packages/server/src/session.ts`
- `packages/server/src/agent-tools.ts`
- `packages/server/src/mods/memory-knowl/index.ts`
- `packages/server/test/memory-knowl-tools.test.ts` (one line)
- `packages/server/test/prompt-size.test.ts` (new)
- `docs/plan/w49-report-T7.md` (new)
