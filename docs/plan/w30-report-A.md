# W30 A report: tasks 1, 2 and 3

Nothing was added, committed, stashed or reset. No Docker, no paid runs.

## What changed

- Task 1: `requestTokens(body)` in `packages/server/test/loop-harness.ts` (whole body as JSON, characters / 4).
- Task 2:
  - `compact.ts`: `CLEAR_WINDOW_SHARE`, `clearPoint(setting, window)`, `CLEAR_KEEP_SHARE`. The protected part is now `min(30k, floor(trigger x 0.2))` tokens, with the `ponytail:` note.
  - `engine.ts`: the trigger is `clearPoint(setting, info?.context)`.
  - `settings.ts`: comment says "the smaller of this and 75 % of the model's window".
- Task 3:
  - `fake-engine.ts`: `OpenOptions.itemOf`.
  - `finder.ts`: `Source.unload`, set on the `mcp` and `tool` rows only, and `unloadable(item)`.
  - `session.ts`: `itemOf` beside `unwrap`, passed in the open next to `known`. `reins_load`, `reins_call` (bare id too) and a call by real name give one id. A fixed or hosted tool in a `reins_call` is not an item.
  - `engine.ts`: a map from call id to the answer, asked once per call (on first need, so a resumed chat works). A throw from `itemOf` means "not an item".
  - `compact.ts`: `STALE_MESSAGES = 8`, `unloadedText`, `LoadInfo`, and `clearOldResults(..., items?)`. No tool name or id format is in this file.
    - Pass 2 (today's walk) skips loads in use and writes the unload note for stale loads it reaches.
    - If pass 2 cut nothing, the same array comes back (it used to return a copy).
    - If it cut something, pass 1 unloads every other stale load over 500 characters, at any age.

## Red checks (HEAD's behavior put back, test run, restored)

- Task 1: `requestTokens` did not exist, so its test cannot run on HEAD.
- Task 2:
  - `engine.ts` call put back to the raw setting: red were "a 100k window clears at 75k" and "a 64k window clears only a few times" (both wires, 4 tests). The 64k one went red because nothing is cleared at all then (0 breaks), not because of too many.
  - Fixed 30k keep put back in `compact.ts`: red was the pure test "protected newest results scale with the trigger".
  - The old test "a short result and a small history are left alone" had to change. At trigger 1000 the protected part is now 200 tokens, so it asserts that case.
- Task 3:
  - `engine.ts` made to pass no `items`: all 3 `loop-unload.test.ts` tests red.
  - Skills made unloadable in the test's `itemOf`: the skill test went red (S1 and S2 stayed green, as they should).
  - The pure tests in `loop-clear.test.ts` need the new `items` argument, so they cannot pass on HEAD (the S1 control inside them shows today's behavior: all 20 cleared).
- I put files back by copying saved copies. One first attempt used `git show | Set-Content` and broke `engine.ts`; I restored it from my copy and `git diff --stat` shows only my changes.

## Tests added

- `loop-clear.test.ts` (pure): clear point table, protected part at 48k and 150k, S1, S2, a load used 3 messages ago, a stale skill in the protected part, a clear where the walk cuts nothing (same array), under the trigger (same array). Engine: `requestTokens`, 100k window, 64k window.
- `session-loader.test.ts`: `itemOf` gives one id for a load, a `reins_call` and a real-name call; unloadable is true for mcp and tool items, false for skill, playbook and block; fixed tool, made-up id, plain tool and null args give none.
- New `loop-unload.test.ts`: S1, S2 and the skill case through the engine, each with a control run in the same test. The test also checks equal cache breaks and an identical `tools` array in every request. `UNLOAD_TABLE=1` prints the table below.

## Checks

- tsc: clean.
- eslint on all changed files: clean.
- Passing: `loop-clear` + `loop-unload` (37 passed, 2 skipped on the wire-specific thinking tests for openai), `session-loader` (41), `loop-agent-tools` + `loop-compact` (72).

## requestTokens per call, control vs after

Trigger 50k, each Read result is about 3.5k tokens, each schema is 2,000 characters.

S2 (late loads; 9 Reads, 20 loads, 10 rounds using t0 and t1, 4 Reads). Calls 0 to 41 are the same in both runs (2,023 up to 53,154). From the clear on:

| call | control | after |
|---|---|---|
| 42 | 28,945 | 20,501 |
| 43 | 32,498 | 24,054 |

- The difference is 8,444 tokens, over the 18 x 450 = 8,100 that the spec asks for.
- In the control the walk stops before the loads, so all 20 stay.
- Cache breaks: equal in both runs (the test asserts it).

S1 (early loads used all along; 20 loads, then 30 rounds of a Read plus a call of t0 and t1). Same until call 31 (53,063). Then:

| call | control | after |
|---|---|---|
| 32 | 29,926 | 30,902 |
| 40 | 31,242 | 32,218 |
| 46 | 53,051 | 54,027 |
| 47 | 56,685 | 33,370 |
| 48 | 32,558 | 37,004 |
| 50 | 39,828 | 44,274 |

- "After" is 976 tokens higher for a while: the 2 schemas in use are kept, and the control clears them.
- At call 47 pass 1 unloads the 18 stale loads (about 23k tokens lower than the control's 56,685 at that call).
- Then "after" runs about 4.4k above the control. I did not trace why; the likely cause is that the two runs cut different Reads at call 47 (pass 2 skips the 2 loads in use, and its walk differs).
- Cache breaks: equal in both runs.

## Things to know

- The 64k engine test passes on a fixed 30k keep too. The fake provider's usage does not include the system prompt and tools, so the refire from overhead that the spec describes does not show here. The pure test is the one that goes red. The engine test is a guard only.
- The spec's "a long run of Reads, at most 4 breaks" needed a run of 30 Reads, not 60: 60 Reads of 3k tokens at a 48k trigger is about 7 cycles by arithmetic alone.
- As the spec says, the `loaded` set is not synced, so a find may still print "(loaded)" after an unload.
- `agent-tools-pure.test.ts`, `policy-fence.test.ts`, `30-parallel.md`, `agent-tools.ts` and `policy.ts` show as modified in git status. Those are the other builder's, and I did not touch them.
