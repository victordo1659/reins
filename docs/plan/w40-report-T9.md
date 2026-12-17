# W40 T9 report: the learn pass, run on demand

## Changed
- `packages/server/src/session.ts`: `learnModel`, `learnQuiet`, `runLearn`, `lesson`, `applyLesson`; `learnNow(fromSeq = 0)` on the session; close and stop abort a running pass and wait for it. `callSkill` and `callMemory` take a `lesson` (`why`, `saved`), so the pass logs `by: learn` with the signal and quote. New dep `learnPrices`.
- One chat row per lesson: the skill note itself carries `Learned ...` and `learn`; a rule gets one note after its memory row. The log line's `chat.seq` is that row, so Undo survives a reload.
- Owner words and replies are redacted before `collect` cuts them.
- Model order (lead's extra): `bgreview` role, `small`, cheapest catalog model of the provider, free chat model, skip with the new words.

## Files outside the task
- `learn-pass.ts`: `pickModel` has the new order. `learn-words.ts`: `PRICED` is now `NO_CHEAP` with the new words. Their two tests were updated.
- `server.ts`: sets `deps.learnPrices` from the catalog the picker reads (no new fetch).
- `catalog.ts`: `noText` on a model whose answer is not text (the "text output" rule needs it).

## Tests
- `session-learn.test.ts` (new) 20, `learn-pass.test.ts` 37, `learn-words.test.ts` 5: 62 pass. `tsc --noEmit -p .` and eslint on the changed files: clean.
- Red before the source change: 21 (the 19 first pass tests, `learnNow` missing; 2 `pickModel`). The closed-chat and `noText` tests were added after the code and were not seen red.
- No other test files were run (build brief). Worth running before merge: `session-learn-log`, `session-review`, `learned-routes`, the catalog and server tests.

## Different from the plan
- No `maxUsd` for a model with no price in the provider's table (role, catalog or chat model): Reins' own loop would refuse the call. A `small` model always has it.
- The catalog rung also skips ids with embed, rerank, moderation or guard in the name.
- When the chat model's price is unknown, the cheapest catalog model is taken with nothing to compare it to.
- `passRoom` and `learn.on` are already checked inside the pass. T10 still owns the trigger, the mark, the timer and the review-create duplicate guard.
- Spec 2.10's "not in your Reins skills" fallback line is not wired: only home skill text is sent, so the model has nothing of another skill to patch.

## Not checked
- `server.ts` `learnPrices` has no test of its own (T11's end check runs through it).
- Both calls open with read-only, `instructions: false` and `maxUsd`. Whether the CLI engines honour the last two was not checked (no paid runs).
