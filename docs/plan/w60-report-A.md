# W60 task A report: Knowl's words (cuts 1 and 5)

## What changed
All paths are under `packages/server`.

- `src/mods/memory-knowl/agent-words.json` (new): the words of section 4, unchanged.
- `src/mods/memory-knowl/index.ts`: exported `forAgent(tool, words)`; `hostConfig` uses it and reads the words with `dataFile`. `agentNote` is gone from the `Mod` type. The live schema is copied, never changed.
- `src/mods/memory-knowl/mod.json`: `agentNote` removed.
- `src/mods/memory-knowl/guidance.md`: the one `reins_memory` sentence removed (cut 5).
- `test/memory-knowl-tools.test.ts`: the old agentNote test rewritten, still through `hostConfig`; two new tests (every field has words and the other way round; unknown field, missing field, no entry, live tool unchanged); new guidance text.
- `test/prompt-size.test.ts`: the three fake tools replaced by `forAgent` on the recorded list; `BUDGET` 9,840, with the reason in the comment.

## Sizes (tokens = characters / 4)
- Budget test with the recorded tools and the old cut and note: **11,151** (failed against 9,840, as planned).
- After: **9,798**, 1,353 less. `knowl_query` 942 to 431, `knowl_store` 1,230 to 656, `knowl_update` 641 to 402 (these include the request's JSON wrapping). The guidance part is cut 5.

## Seen failing first
- `prompt-size`, budget test: expected 11,151 to be at most 9,840.
- `memory-knowl-tools`, 3 of 22: the wiring test (still Knowl's description), the `forAgent` test (not a function), the guidance text.
- Not seen failing: "every field of the recorded list has words". It only compares the data file with the recorded list, and it passed once the file was written. Before that the whole file failed to load because the data file was missing.

## Final runs, all passing
| File | Tests |
|---|---|
| `memory-knowl-tools` | 22 |
| `prompt-size` | 3 |
| `memory-knowl-backend` | 80 |
| `memory-knowl-contract` | 18 |
| `no-memory-name` | 4 |
| `no-emdash` | 1 |
| `guidance` (reads the Knowl guidance) | 18 |
| `packages/core/test/no-kind-branch` | 30 (15, run in two projects) |

Both typechecks pass and eslint is clean on the changed `.ts` files. The first typecheck failed on the return type of `forAgent` (`schema: unknown`); fixed, then `memory-knowl-tools`, `prompt-size`, `memory-knowl-backend`, `no-emdash` and `no-memory-name` were run again. The other three ran before that type-only fix.

## Differences and not done
- No lines needed for `no-kind-branch.allow.json`.
- `agent-words.json` is LF on disk (the Write tool made it so). The other changed files stayed CRLF. Git stores LF for all of them.
- No build and no browser test: the task names none. That the build copies the new JSON file into `dist` rests on the review's note about `copy-mods.mjs`; I did not check it by building.
- Not committed.
