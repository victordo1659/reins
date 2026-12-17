# W40 T2 report: change log and Undo

## Changed
- `packages/server/src/learn-log.ts` (new): the types, the log readers and writers, and `undoChange` with the 2.9 words.
- `packages/server/test/learn-log.test.ts` (new).

## Tests
- `learn-log.test.ts`: 11 of 11 pass. All were red before the source file existed (module not found).
- eslint on both files: clean.
- `tsc --noEmit -p .`: errors only in `test/review-lessons.test.ts` (T4, still in progress). `packages/server` has no tsconfig, so it ran from the root.
- vitest ran with `--pool=forks --maxWorkers=1`, as the build brief says.

## For T5, T6, T7
- `undo` for memory is the `Change` from `applyBatch`; a project rule also needs `cwd` on the line.
- `deps.applyBatch(cwd, ops)` has the shape of `deps.memoryFiles.apply`. `markChat(session, seq, words)` may be async.
- `listChanges` gives `undone` as the time of the undo (for "Undone <when>"), absent when not undone.

## Differences and limits
- Words not in the spec: "Reins cannot undo this one here. Use the Memory page." (knowl, mod) and "There is no such change." (unknown id). For `/learned <code>`, T6 uses the 2.10 words.
- If another rule contains the saved rule's text inside a longer one, `applyBatch` refuses with its own "2 entries" words, not the 2.9 words. Nothing is changed.
- If writing the chat line fails, the undo still counts.
- `codeOf(id, ids)` takes the list of ids. `findByCode` gives nothing for a code that fits two changes.
- `appendLine` starts a new line first when the last one is torn, so the next change is not lost with it.
