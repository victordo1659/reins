# W40 T7 report: the app's list, Learning settings, chat line

## Fix before merge
- **Settings route mismatch.** The app uses `GET/PUT /api/memory/settings`, as the build brief says. T6's work in progress serves the four `learn.*` keys at `GET/PUT /api/restore/settings`, and the memory route has no GET and refuses these keys. Until one side moves, the Learning group only shows an error. App fix: `SETTINGS_ROUTE` in `packages/app/src/LearnedList.tsx`, and the route string in `learned.test.ts`.

## Changed
- `packages/app/src/LearnedList.tsx` (new): `LearnedList`, `LearningSettings`, `learnedWhen`.
- `packages/app/src/LearnLine.tsx` (new).
- `packages/app/src/MemoryPage.tsx`: both drawn under the page body, in every state of the memory program.
- `packages/app/src/SkillLine.tsx`: Undo posts to `/api/learned/<id>/undo` when the row has `learn`.
- `packages/app/src/rows/note.tsx`: LearnLine for a note with `learn`; lead `Learned: ` for a skill saved `by: learn`.
- `packages/app/test/learned.test.ts` (new).

## Tests
- 13 of 13 pass; `tsc --noEmit -p packages/app` and eslint are clean.
- All were red before (module not found). With HEAD's `MemoryPage.tsx`, `SkillLine.tsx` and `note.tsx` put back, 4 go red: the page holds both; LearnLine is drawn; the `Learned: ` lead; SkillLine's learned route.
- Guard (green both ways): SkillLine without `learn` posts to the old route.
- Other app tests were not run, and there was no browser test, so the layout has not been looked at.

## Left or different
- The list imports `why` from `server/src/learn-words.ts` by a relative path, so the Why words are written once. The date format is repeated in the app because `when` is not exported.
- For the settings GET the app expects a flat object `{ "learn.on": ..., "learn.dayMax": ..., "learn.dayPasses": ..., "learn.dayUsd": ... }`.
- For T9: a LearnLine knows it was undone from a note with `undid: <its own seq>`. If the learn line's `chat.seq` is another row (a memory row), then after a reload the chat line shows Undo again, and pressing it says "This change is undone already."
- For T9: a skill lesson that logs both the skill note and a text note with `learn` would show two lines with Undo.
