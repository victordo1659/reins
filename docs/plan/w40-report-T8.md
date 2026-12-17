# W40 T8 report: the pass's pure parts

## Changed
- `packages/server/src/learn-pass.ts` (new): `parseFlags`, `parseActions`, `checkLearnSave`, `toWriterArgs`, `lessonInput`, `nearSkill`, `pickModel`, `passRoom`.
- `packages/server/test/learn-pass.test.ts` (new).

## Tests
- 34 of 34 pass. All were red before the source file existed (module not found).
- `tsc --noEmit -p .` and eslint on both files: clean.
- vitest ran with `--pool=forks --maxWorkers=1`, as the build brief says.

## For T9 and T10
- `parseFlags` and `parseActions` return `{ bad }` with the 2.10 "expected form" words, ready for `failed(bad)`.
- `checkLearnSave(action, { flagged, similar, dayCount, dayMax })` returns `{ refused, cap? }` or nothing. `cap: true` is the day limit; `refused` is then the chat line.
- `toWriterArgs` gives `{ tool, input }`.
- `lessonInput`: `skillText` must return text for home skills only. `nearSkill` must get the finder items of home skills only.
- `pickModel` returns `{ small }`, `{ role }`, `{ chat: true }` or `{ skip }`.
- `passRoom(home, { dayPasses, dayUsd })` takes the two setting values.

## Differences and limits
- Refusal words not in the spec: "Not saved: a rule is one line of at most 300 characters.", "Not saved: a fix is at most 4000 characters.", "Not saved: a new skill is at most 8000 characters.", "Not saved: a new skill needs two or more moments with the same wish."
- One bad action among the first 3 refuses the whole answer. A patch with no `file` is refused (spec: a missing field saves nothing).
- An empty `why_seq` is refused, and a create needs two different rows.
- `lessonInput` fills flagged rows, undone quotes, memory, then skills. A very large pass leaves no room for skill texts (`ponytail:` note).
- The shared-word check needs a word of 4+ letters, which is strict for Vietnamese (`ponytail:` note).
