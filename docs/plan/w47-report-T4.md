# W47 T4 report: the rules mod and its routes

## Files changed
- `packages/server/src/mods/rules/mod.json`: `required: true` (cannot be removed or turned off, so `DELETE /api/mods/rules` gives 409), `provides.hooks: [PreToolUse, SessionStart]`.
- `packages/server/src/mods/rules/index.ts`: the PreToolUse and SessionStart hooks, the fixed check, and the `/api/rules` routes (list, add, edit, delete, `try`, `suggest`).
- `packages/server/src/mods/README.md`: a "Rules" section under Tool mods.
- `packages/server/test/rules-mod.test.ts` (new), `packages/server/test/rules-e2e.test.ts` (new).
- `rules.ts` (T2's) was not changed. No allow.json change was needed.

## Tests run
- `rules-mod.test.ts`: 9 passed (routes, bad pattern, key 400, try, suggest, `tool: ".*"`, broken file, required mod, fixed check at hook level).
- `rules-e2e.test.ts`: 5 passed, 1 skipped (the card case, see below). One run had a timeout on the "turned off" case while the machine was busy; it passed on the rerun.
- `toy-provider.test.ts`: 7 passed. `no-kind-branch` (core and core-copy): 30 passed. `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3: all passed.
- tsc root and `-p packages/app`: clean. eslint on the three changed code files: clean.
- Not run: app tests and `tokens.test.ts` (no app code changed).
- Failed before my change: both new files, because the placeholder mod had no routes or hooks. I wrote `index.ts` before the tests, so I did not watch them fail first.

## Done differently, and why
- **Card test needs T3.** This branch has no T3, so the engine ignores a hook's `ask`. The case "auto-approve on, `reins mods remove rules` gets a card, the mod stays on" is `it.skipIf(!engine.includes('human: true'))`. It will run once T3 is merged, and the lead should check that it passes then. The fixed check itself is tested here at hook level: `reins mods ...`, `reins.cmd mods`, `reins.exe mods` and `/api/mods` or `/api/rules` give the ask, and `reins run`, `git status` and `echo modsx` do not.
- **`reins_call` test uses a user mod tool (`holder`), not an MCP tool.** `innerOf` unwraps both the same way, and a mod tool needs no MCP server. A rule on `tool: "holder"` blocks the `reins_call`.
- **Writes on a broken `rules.json` give 409.** A save would overwrite the broken file and lose it. The error text on GET and on tool calls is `rules.json cannot be read: <why> Fix it on the Rules page.`
- **A 101st rule is refused** (400), because `readRules` rejects a file with more than 100 and would then lock every tool.
- **A block rule beats the fixed ask.** The fixed ask is checked after the owner's block and before the owner's ask.
- **The e2e uses a fake `vitest.cmd` on PATH (plain `vitest run`), no `npx`**, as lead fix 5 says. The fake writes a marker file, and the tests also run it from a `vitest` sh script on non-Windows.
- The subagent e2e case uses a one-step playbook. With auto-approve on, its trust question is answered by itself.