# W29 C2: mid-turn clearing triggers on the real context size

## What changed
- `loop/compact.ts`: `clearOldResults(msgs, trigger, seen?)`. `seen` is `{ real, est }`: the prompt size the provider reported for the last call (input + cache read + cache write) and the chars/4 estimate of the history that call was sent.
- Size used for the trigger: `max(estimate now, seen.real + (estimate now - seen.est))`. So it is the reported size plus an estimate of what was added since (new assistant reply and tool results). It is never under the plain estimate.
- No `seen` (first call of a turn, provider gave no usage, usage flagged unknown): the old estimate path, unchanged.
- Cut target: still 55% of the trigger. The amount to cut is divided by `ratio = max(1, seen.real / seen.est)`, so the estimated tokens removed match real tokens and the cut lands near the target.
- Unchanged from C: newest 30k kept, only tool result bodies, cleared prefix kept in `history`, setting `clearResultsAt`.
- `loop/engine.ts`: a per-turn `seen`, set after each finished call (not set when usage is unknown), passed to `clearOldResults`. Reset when the overflow compaction runs, because the history changes shape then.

## Notes
- A new turn starts with no `seen`, so its first call uses the estimate. From the second call on it uses the real size.
- The fake provider's default usage is 10 tokens, far under the estimate. Because the size is never under the estimate, those old tests behave as before.

## Tests (`loop-clear.test.ts`, 16 tests now)
- pure: a history estimated under the trigger, with a reported size over it, is cleared; the result lands near the target in real tokens; a small reported size changes nothing.
- engine, both wires: usage reported at 7,000 tokens per round (about 2.3x the estimate), trigger 100k. The estimate alone never reaches 100k, yet clearing starts at call 11 to 16 (when the reported size passes 100k). Red without the fix (2 failures, engine pass of `seen` removed), green with it.
- no usage path: the existing 13 tests (default tiny usage, so the estimate rules) stay green.

## Checks
- `tsc --noEmit` clean.
- eslint clean on compact.ts, engine.ts, loop-clear.test.ts.
- 33 loop, compaction and settings test files: 1062 passed, 5 skipped (`--maxWorkers=2`).
- Not run against a real provider. No docs or UI change.
