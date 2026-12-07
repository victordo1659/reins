# W29 T: drop old thinking blocks in a long turn

## Probe (real API, claude-sonnet-5-5, OAuth like claude-sub, about $0.10 in total)
- Script: `docs/plan/probe/thinking-probe.mjs` (gitignored). Token read in code from the credentials file, never printed or written.
- Setup: one user turn, a fake `lookup` tool, 4 assistant steps. Same headers, system line and `thinking: adaptive` as Reins sends. A puzzle prompt was needed: with an easy prompt the model skipped thinking, so that run proved nothing and was discarded.
- Real run: 4 assistant messages, thinking blocks in 0,1,1,1 of them (signed, real).
- Results, each replayed as the 5th request after the 4th tool result:
  1. all thinking kept (control): 200
  2. thinking only on the LAST assistant message: 200
  3. no thinking anywhere: 200
  4. thinking of the last two assistant messages only: 200
- Earlier-turn rule (thinking of a previous user turn): kept 200, dropped 200. Confirmed.
- Repeated with `thinking: enabled, budget_tokens 1024`: same six answers, all 200.
- No error text to report: nothing was refused.
- Limit: the replays were small requests (max_tokens 300) and not run over a long loop; I checked acceptance, not answer quality.

## Built (variant 2 and 4 accepted)
- `loop/compact.ts` `clearOldResults` has a 4th argument `dropThinking` (default false). At a cut, in the walk over the old rounds (oldest first, same target as the results), thinking blocks of assistant messages are removed and counted (text plus signature) toward the target. Newest 30k window untouched, so the newest rounds keep their thinking.
- A message that is only thinking is left alone (no empty message).
- `loop/engine.ts` line 728: passes `p.protocol === 'anthropic-messages'`. Other wires unchanged.
- Persisted the same way as C: the engine keeps the returned history, so the cleared prefix is reused and the cache breaks once per cut. The conversation file still has everything.
- `mods/anthropic-messages/index.ts`: the `[needs key]` flag on the earlier-turn rule is cleared (comment now says confirmed in W29 T). No behaviour change there.
- Not handled: `redacted_thinking` blocks kept in a message's `extra.unknownBlocks` are not dropped (rare, sent back unchanged, which is always valid).
- Did not touch `tools.ts` or `system.ts`.

## Tests
- `loop-clear.test.ts`: pure test (20 rounds with thinking: nothing dropped without the flag or without a cut; with it only the oldest dropped, the newest run kept in order, calls kept, input not mutated) and an engine test on the Messages wire (25 rounds with signed thinking: none dropped between cuts, 1 to 4 cuts, last request ends with `sig-24`, a contiguous newest run, calls of old rounds still there).
- Red check: with the engine flag set to false the engine test fails ("expected 0 to be greater than or equal to 1"); flag restored.
- `packages/server/test/loop*` and the clear tests: 35 files, 1240 passed, 6 skipped (`--maxWorkers=2`).
- `tsc --noEmit` (repo root) clean. eslint clean on compact.ts, engine.ts, anthropic-messages/index.ts, loop-clear.test.ts.
