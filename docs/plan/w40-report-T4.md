# W40 T4 report: prompts, settings, words

## Changed
- `packages/server/src/review.ts:85-122`: `CLASSIFY`, `LESSONS` (word for word from the plan, heading line included), `LearnItem`, `LessonPromptInput`, `classifyPrompt`, `lessonPrompt`. W31 code untouched.
- `packages/server/src/settings.ts:52-56`: `learn.on`, `learn.dayMax`, `learn.dayPasses`, `learn.dayUsd`.
- `packages/server/src/learn-words.ts` (new): the server's words of spec 2.10.

## Tests (10 pass; tsc -p . and eslint clean)
- `review-lessons.test.ts` (5): red before the change: the two builders, the prompt texts, the settings. The guard passed before and after.
- `learn-words.test.ts` (5): red before the change (no module).

## Left or different
- **Gap for the lead (T6 or T7):** the app can only write settings through `PUT /api/memory/settings`, which goes to `memory.putSetting`. From reading, `memoryRefusal` (`settings.ts`) refuses any non-memory key, so the four `learn.*` keys need a route. No task names this.
- **T9:** the two prompt builders do not redact. The caller must (spec 2.6).
- A quoted rule that ends its own sentence gets no second period in `learned()` and `undone()`, as in the plan's test 1.
- Not in `learn-words.ts`: the app page strings (T7), the `mod.json` line (T6), the 2.9 refusals (T2).
- No Claude classifier text from the lead was handed over, so `CLASSIFY` is the plan's.
- The CLASSIFY and LESSONS texts say "he" for the owner. Kept word for word.
