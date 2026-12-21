# W49 T2 report

## What changed

* **No lookup before a message by default.** `memory.turnTokens` now defaults to 0 (settings.ts). With 0, `beforeTurn` (memory.ts) makes no recall and writes no recall row for a plain message. The standing tier (`memory.alwaysTokens`) still goes with the first message of a chat: with 0 it is cut by `alwaysTokens` alone, since the old `min(always, turn)` would have been 0. With turnTokens above 0 nothing changed. No chatter list, no early-recall refactor (lead fix 1).
* **The memory tool says when to use it.** New `agentNote` for `knowl_query` in `mods/memory-knowl/mod.json` (past decisions, facts about this project, what the person prefers; skip for small talk).
* **A turn never waits on a starting Knowl** (`mods/memory-knowl/index.ts`). `hostConfig('reins')` answers at once with the last list it gave for that folder, or none, and starts the slot in the background. When ready it answers as before and remembers the list.
* **A model change warms the engine** (`session.ts`): `applySwitch` calls `warm()` after `dropEngine()`. `warm()` skips a busy chat, a fenced chat and a provider that needs consent.
* **No note before the first message.** `applySwitch` logs the `settings` row always, the note only if the chat has talked (a user message row or an `engineSessionId`, so a chat that only ran a playbook still gets it) or the switch has its own words (a fallback).
* **Trace.** New `packages/server/src/trace.ts`; `REINS_TRACE=1` writes `trace <phase> +<ms>ms` to stderr. Phases: `message`, `engine open`, `memory`, `prep`, `host tools`, `host tools done`, `request sent`, `first byte` (the last two in `loop/engine.ts`). No backend name in the text.

## Files changed

Source: `packages/server/src/session.ts`, `memory.ts`, `settings.ts`, `trace.ts` (new), `loop/engine.ts`, `mods/memory-knowl/index.ts`, `mods/memory-knowl/mod.json`. Also `packages/core/test/no-kind-branch.allow.json` (3 lines, from the sync helper: the word `phase` in `trace.ts`; the lead owns this file and re-runs the helper at merge).

Tests: `packages/server/test/session-first-reply.test.ts` (new, 7), `memory-knowl-tools.test.ts` (new "never waits" test, `knowl_query` note), and old tests that held the old defaults, changed: `memory-service.test.ts`, `memory-session.test.ts` (set `memory.turnTokens` to 2000 in setup, they test per-message recall), `memory-settings.test.ts`, `memory-routes.test.ts`, `memory-settings.browser.test.ts` (default 0), `memory-hooks.test.ts` (waits for the start first), `session.test.ts` (3 tests: no note on a fresh chat).

Not touched: `memory-chatter.json` (not built), `docs/plan/*` (the two modified plan files were already modified before I started).

## Tests run

| Test | Result | Failed before my change |
|---|---|---|
| session-first-reply (7) | 7 pass | yes, 2 of 7 with the old default (checked by putting 2000 back); the note, warm and trace tests were written after the code and not seen failing |
| memory-knowl-tools (18) | 18 pass | the new "never waits" test was written after the code |
| memory-service (38), memory-session (15), memory-settings (20), memory-routes (22), memory-hooks (2), memory-folder (8), memory-files-session (12) | pass | |
| session (145), session-auto (31), session-mcp (21), session-loader (43), session-w17 (7), loop-system (26), chat-export (11), discord-outbound (27), discord-server (13) | pass | session: 3 tests encoded the old note and were updated |
| no-kind-branch (30, two projects), no-style-literal, no-cli, no-emdash, no-login, no-memory-name, no-provider-name | pass | no-kind-branch failed on `trace.ts` until the sync helper added the entry |
| memory-settings.browser (1), live.browser (1), after `npm run build` | pass | live.browser failed once on the old note rule for a chat that had only run a playbook; fixed by counting `engineSessionId` |
| tsc (`-p .` and `-p packages/app`), eslint on changed files | clean | |

Some suites hit the default 10 s hook limit on this slow PC (transform time) and passed with `--hookTimeout=120000 --testTimeout=120000`. App tests and tokens.test.ts not run: no app code changed. packages/server/test/no-*.test.ts: only the ones listed above exist as run.

## Done differently, and what is not done

* **Owner-PC traces are not in this report.** The builder runs in a worktree and must not touch the owner's server, so the before/after `REINS_TRACE` traces for "yo" (warm engine under 1 s, after a model switch under 3 s) still need to be run by the lead on the owner's PC.
* **Standing tier on a cold Knowl.** The first message of a chat still waits for a starting Knowl up to 15 s (`FIRST_MS`) to fetch the standing tier. Warm-up at server start and, now, after a switch, is what keeps that short. A cold folder can still delay a first message.
* **"Knowl is warmed at server start"** (lead fix 2): the server already warms the 2 newest folders at start (server.ts:672); I did not change server.ts since T1 owns it.
* **`request sent`** is marked just before the provider send starts and **`first byte`** when the send resolves (response headers), the closest points available inside the engine.
* `memory.ts` has no trace marks of its own; the memory phase is marked in `session.ts` where the wait ends.
* A first `hostConfig` call on a cold slot now returns no tools for that turn (the memory tools appear from the next turn). That is the cost of never waiting.
* Mistake: one verification command ran the whole server suite by accident (PowerShell read `$f.test.ts` as a property). I stopped it; no other effect.
