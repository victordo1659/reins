# W55 T3 report: prices for models the mod does not list, and the cache read price

## What changed

- `packages/server/src/model-fill.ts` (new): `withCatalog`. A model the mod does not list gets a row from the catalog (label, window, longest answer, price). No price for a tiered price, or when the provider has a default price of its own. A listed model and a model in neither place give the same object back.
- `engines.ts`: `makeEngineFrom` takes the catalog as a 5th argument and fills the manifest the loop gets. The generation is still that of the installed manifest. `checkEnvFrom` takes it as a 3rd argument; `priced` now goes through `priceOf` on the filled manifest.
- `catalog.ts`: `refresh(maxAge)` (0 skips the age and the 5 minute back-off) and `writtenAt()`.
- `serve.ts`, `cli/serve.ts`: the catalog is made before the server starts and handed to the engine factory.
- Cache read price (lead addition): Opus 5.5 0.4 to 0.2, Sonnet 5.5 0.2 to 0.1, in `src/mods/claude-sub/mod.json` and in the second mod with the same wrong figures, `catalog/anthropic/mod.json`.
- `test/server.test.ts`: its made-up catalog gained `writtenAt`, or the typecheck fails.

`usage-types.ts` was not changed.

## Past costs shown too high

Figures are from the plan's section 0.1 (the lead's count of 2026-12-22; I did not read the owner's data).

- Opus 5.5: 57.36 M cache read tokens charged at $0.40 in place of $0.20 per million: about **$11.47** too high.
- Sonnet 5.5: the same mistake ($0.20 in place of $0.10): about **$0.07** too high.
- Together about $11.54 of the $55.59 shown (about 21%). The right figure is about $44.05.

Why: `mod.json` listed twice the price on the provider's price page, and each call's cost was saved as it was worked out. Old calls are not priced again, so those chats keep the higher figure. New calls use the right price.

A copy of the `anthropic` catalog mod that is already installed is the user's own folder, so it likely keeps the old figures until it is installed again. I did not test this.

## Tests

One file at a time.

| File | Result |
|---|---|
| `model-fill.test.ts` (new) | 9 passed |
| `catalog.test.ts` | 15 passed |
| `claude-sub-mod.test.ts` | 3 passed |
| `p-pins.test.ts` | 2 passed |
| `mods-keys.test.ts` | 96 passed, 1 skipped (Windows file modes) |
| `provider-switch.test.ts` | 28 passed (with longer timeouts; the first try timed out in setup) |
| `catalog-mods.test.ts` | 12 passed |
| `run-start-checks.test.ts` | 55 passed, **1 failed** (below) |
| `server.test.ts` | see below |

Seen failing first:
- `claude-sub-mod.test.ts`: the 2 price tests.
- `catalog.test.ts`: the 3 new tests.
- `model-fill.test.ts`: the whole file, because `model-fill.ts` did not exist. So its tests were not seen failing one by one. "A model in neither place" and "a listed model is not changed" are guards: they describe what was already true.

**The one failure** in `run-start-checks`: "a subagent on a provider whose key was removed pauses its step with the missing-key words". It fails the same way with my `priced` line put back to the old one (I did not run a clean checkout). The likely cause, read from the code: `checkEnvFrom` keeps the key state until the next `setImmediate`, and the test sets the key again and starts a run without waiting. I did not change it.

**`server.test.ts`**: the first full run gave 36 passed and 1 timeout ("a second answer to the same question is 409"). The second full run ended with a Vitest worker error (`ERR_IPC_CHANNEL_CLOSED`) and no result. That test and the catalog test then passed on their own (2 passed). So there is no clean full run of this file; the machine was slow at the time.

Both typechecks and eslint on the changed files pass.

## Done differently or not done

- Not wired yet, T7's job: `server.ts` (`checkEnvFrom` and `deps.priced`) and `cli/run.ts`. Until then a catalog-only model is priced by the loop in `reins serve`, but the server's limit checks still call it unpriced, and `reins run` does not use the catalog.
- `catalog/anthropic/mod.json` lists Haiku 5.5 with no price. A listed model is left as it is, so its cost stays unknown on that provider.
- The two new files have LF line ends (the Write tool writes LF). Git stores LF for the other files too.
- Not committed.
