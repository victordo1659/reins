# W29 C: Reins clears old tool results mid-turn

## What changed
- `loop/compact.ts`: new `clearOldResults(msgs, trigger)`, `clearedText`, `CLEAR_KEEP_TOKENS` (30k), `CLEAR_TARGET_SHARE` (0.55). Pure; reuses `tokensOf` and `STUB_OVER`.
- `loop/engine.ts` (one line, before each model call): `history = clearOldResults(pairUp(history).msgs, trigger)`.
- `settings.ts`: new setting `clearResultsAt` (tokens, default 150000, 0 = off), next to `autoCompressAt`. Passed to the engine through `host.settings` (server.ts, cli/run.ts, the two type lines in session.ts and mods/types.ts). A host without it gets the default.

## How it works
- When the estimated history is over the trigger, the oldest tool result bodies (over 500 chars) become a stub until the estimate is at about 55% of the trigger (150k -> about 82k).
- The newest 30k tokens of tool results are never touched.
- Only tool RESULT bodies change. Ids, tool calls, user messages, assistant text, thinking and the system prompt are untouched. Media on a cleared result is dropped (it was counted as tokens).
- Stub text: "[old tool result cleared by Reins to keep the context small, was N characters; run the tool again if you need it]". So the model is told once, in the stub.
- The result is stored back in the in-memory `history`, so later calls send the same cleared prefix. The prompt cache breaks only at a cut. After a cut, the context grows about 70k (less the protected part) before the next one.

## Why these defaults
- 150k: a 200k window with room for output, and Claude Code peaks near 160k in the same task. Under 150k nothing changes, so short chats are unaffected.
- Cut to about 55%: one big step so the cache breaks rarely (about once per 20+ calls of 3k-token results), not every call.
- Keep 30k: the last few results are what the model is working with now.
- Expected effect on the jq run: context should stay between about 80k and 150k instead of growing to 487k.

## Persistence, file, resume
- The conversation file is not touched. It keeps the whole results (a test checks this).
- Resume loads the full history; the first call over the trigger clears again (a test checks this). Compaction (`compactNow`) still works on the in-memory history, whose cleared results are already short.
- Not run against a real provider.

## Wires
- The change is on the wire-neutral `Msg` list, so every wire sees plain text results. Tested on openai-chat and anthropic-messages (the harness has only those two). openai-responses (ChatGPT) was not run: it receives the same `tool_result` text blocks, so nothing wire-specific changed.

## Tests
`packages/server/test/loop-clear.test.ts` (13 tests, both wires for the engine ones):
- pure: under trigger / trigger 0 returns the same array; oldest cleared, newest 3 results whole, pairing and other blocks equal; stub words; protected stretch; default 150000 and validation.
- engine, 25 big Reads: every sent context stays under the trigger; old results are stubs, newest whole, ids in order, user text and every call present.
- cache: consecutive requests are prefixes of each other except at cuts (1 to 4 breaks in 26 calls).
- setting 0: nothing cleared.
- file keeps whole results; resume after a cut works.

Mutation checks (both red, then restored):
- Engine line removed: 6 of the engine tests fail (over trigger, no stubs, no breaks, resume over trigger).
- Result cleared per call but not kept in `history`: the cache test fails (11 breaks, more than 4).

Other checks: tsc clean; eslint clean on compact.ts, engine.ts, settings.ts and the new test; 33 loop/settings/compaction test files pass (1068 passed, 5 skipped, `--maxWorkers=2`).

## Note
- A script I used for the mutation check briefly re-saved engine.ts with a BOM and broken non-ASCII characters. I repaired it byte for byte; `git diff` on engine.ts now shows only the 3 intended lines.
- Not done: no UI or docs entry for the new setting.
