# W59 T3: size script

## What changed

- `packages/server/src/loop/sizes.ts` (new): `sizeLines(parts, req)` for the first request, plus `bodyLine` and `countLine`. Sizes come from the prompt parts. A head in the names block is a line that starts with `<group>:` or `<group> (`, with the groups taken from `SOURCES`.
- `packages/server/src/loop/engine.ts`: `REINS_SIZES=1` is read once when the engine session opens. The lines go to stderr before the first call, the body line at the first send, the provider's count after the reply. Retries write nothing more. `systemPrompt`'s argument is now a named object (`parts`); what is sent did not change.
- `scripts/prompt-sizes.mjs` (new): stops unless `reins status` says Reins is not running, runs `ask yo --no-review` with `REINS_SIZES=1`, prints only the `size ` lines from stderr, exits 1 if none came. It exports `run(cli, io)` and `SIZE_LINE`.
- `packages/server/test/sizes.test.ts` (new).

## Tests

- `sizes.test.ts`: 5 passed. Seen failing first: 4 (all but "writes nothing without the variable", which passes without the feature and is a guard). With the script written and no engine change yet, the main test still failed on the sizes.
- `prompt-size.test.ts`: 3 passed, total 8860 (budget 8893). I did not run it before the change, so I have no before number from a run. The request is built by the same calls as before.
- `agent-tools.test.ts`: ten runs one after the other, all 24 passed each time. The earlier single failure did not come back, so no cause was found and nothing was changed.
- `no-kind-branch.test.ts`: 30 passed. **No allow list lines needed.**
- `loop-basic.test.ts` (extra check): 30 passed, **2 failed**: "a Read's call and result carry the call id; an interrupted stub says error", on both wires. The result now carries `stopped: true` and the test does not expect it. The line that adds it (`stubUnanswered` in engine.ts) is not part of my change. I did not run the test on a clean tree, and did not fix it: **for the lead**.
- Both typechecks and eslint on the changed files: clean.

## Differences and limits

- The output has two lines the plan did not list: `size names frame` (the rule and tags of the names block) and `size joins`, so that the parts add up to the system text.
- "of chars/4" on the provider's count means characters / 4 of the whole body as sent.
- The script only gets lines from a provider that Reins calls itself (the API loop). A CLI provider gives none, and the script says so.
- Not run: the script against the real built CLI (it costs a paid call; that is the lead's step 4). No build was made.
- The three new files have LF line ends (the Write tool); `core.autocrlf` is true, so git stores them the same as the rest. `engine.ts` is still all CRLF.
