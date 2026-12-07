# W29 C: Reins keeps a long turn's context small (clear old tool results mid-turn)

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-C.md` (plain words, short bullets, no em dashes).

## The problem (measured, ProgramBench jq, one headless `reins ask --auto` turn, Sonnet 5.5)

| | Reins | Claude Code |
|---|---|---|
| model calls | 164 | 32 |
| context per call: avg / max | 297k / 487k tokens | 105k / 162k |
| cost | $14.73 | $2.28 |
| score | 96 | 86 |

Reins' context grew every call and was never cut. Why: compaction (packages/server/src/loop/compact.ts, session.ts `turnWithAutoCompress`, setting `autoCompressAt` 0.9 of the window) only runs BEFORE a user message, and `chooseCut` needs a plain user message to cut at, so one long turn (one user message, 164 calls) can never be compacted. Claude Code trims its context during a turn.

## Build (smallest change in the engine loop; reuse compact.ts helpers like `tokensOf`, `stubOldResults`/`stubText`)

Before each model call inside a turn: if the estimated context (history the engine is about to send) is over a threshold, replace the content of OLD tool results (not the newest ones) with the existing stub text, keeping ids and call/result pairing, until it is under a lower target. Cut in big steps (for example: over 150k, cut down to about 80k; keep at least the newest ~30k of tool results untouched) so the prompt cache breaks only once per cut, not every call. Never touch the user's messages, the system prompt, the agent's own text, or tool CALLS; only tool RESULT bodies. Pick the numbers, make the trigger a setting next to `autoCompressAt` (one setting, tokens, 0 = off), and say why the defaults. Tell the model once, in the stub text, that an old result was cleared and it can re-run the tool if it needs it again.

Find where the engine builds the messages for each call (packages/server/src/loop/engine.ts) and whether the history is stored per call or rebuilt; the clearing must persist for the rest of the turn (so later calls reuse the same cleared prefix and stay cached) and must not corrupt the saved conversation file or resume. Check the ChatGPT wire (openai-responses) works too.

## Tests (vitest: `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run <file>`)

- A fake-provider turn with many large tool results: the context sent stays under the threshold, old results become stubs, the newest stay whole, pairing intact, user and assistant text untouched.
- Cache friendliness: between two cuts, consecutive calls share the same prefix (the sent messages of call n are a prefix of call n+1).
- Setting 0 = off: nothing cleared.
- Resume after a cut works.
- Each test red without its fix (mutation check; say which). tsc `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .`, eslint on changed files, and the existing loop tests that touch engine/compact/store (run with `--maxWorkers=2`; the machine is busy).

No Docker, no benchmark, no paid model runs.
