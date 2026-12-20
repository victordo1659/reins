# W47 T1 report: in-process hooks

## Files changed

- `packages/server/src/hooks.ts`: `Hook.command` optional, new `Hook.check`, `HookVerdict`, `HookAnswer.ask`; `runHooks` runs a `check` (awaited, raced with Stop); new `hookListOf(mods, home, host)` (in-process hooks first, then command hooks).
- `packages/server/src/mods/types.ts`: `ModApi.registerHook`, `HookFactory`, `RegisteredHook`, `Provides.hooks`.
- `packages/server/src/mods/loader.ts`: `registerHook` next to `registerRoute` (tool mods only; `PreToolUse` and `SessionStart` only; same `has('hooks', ...)` rule; registry kind `hook-impl`).
- `packages/server/src/mod-kinds/shared.ts`, `tool.ts`: `provides.hooks` allowed on a tool mod (a mod may list hooks and no tools), events checked in the manifest, trust line `It checks tool calls before they run.`
- `packages/server/src/server.ts`: `hookList` is now `hookListOf(mods, o.dir, routeHost)` (the old inline builder is removed).
- `packages/server/src/cli/run.ts`: `reins run` passes `preTool` to both `makeEngine` and `subagentEngine`.
- `packages/server/src/mods/README.md`: new "Hooks in code" section, with the note that `reins run` now runs PreToolUse hooks, command hooks included.
- `packages/server/test/hooks.test.ts` (edit), `packages/server/test/hook-impl.test.ts` (new).
- `packages/core/test/no-kind-branch.allow.json`: the one changed line (`settings, preTool, ...cb`) and the one new line in `cli/run.ts` (`runHooks(...)`, under "run"). `allow-sync.py` printed "removed 0, added 0" here and missed both, so I edited them by hand (it was run first).

## Tests

Seen failing before the change: 12 of the 13 `hook-impl.test.ts` tests (the 13th, the `reins run` control, passes today by design). I wrote the 12 new check-hook tests in `hooks.test.ts` first too, but did not run them before the code, so I did not see them fail.

Run after (all in the foreground, one file at a time):

| File | Result |
|---|---|
| `server/test/hook-impl.test.ts` (new) | 13 passed |
| `server/test/hooks.test.ts` | 40 passed (12 new) |
| `server/test/loop-hooks.test.ts` | 10 passed |
| `server/test/toy-provider.test.ts` | 7 passed |
| `server/test/mod-routes.test.ts` | 14 passed |
| `server/test/mods-api.test.ts` | 62 passed |
| `server/test/mcp-routes.test.ts` | 7 passed |
| `server/test/cli-mods.test.ts` | 7 passed |
| `server/test/memory-hooks.test.ts`, `files-mod.test.ts` | 2, 18 passed |
| `server/test/mcp-hooks-real.test.ts` | skipped (real, opt-in) |
| guards: `core/no-kind-branch` 15, `core/no-style-literal` 5, `server/no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3 | all passed (`no-kind-branch` failed first, fixed above) |
| `app/test/tokens.test.ts` | 51 passed (no app code changed; the other app tests were not run) |

`tsc --noEmit -p .` and `-p packages/app`: clean. eslint on every changed file: clean.

## Done differently, and why

- **`EngineHost.preTool` type not widened.** The plan's shape says `Promise<string | { ask: string } | undefined>`. Changing it breaks `loop/engine.ts` and `session.ts`, which T3 owns. T1 leaves it as `string | undefined`. T3 widens it. Until then a session's `hookMembers` reads only `.block`, so an `ask` verdict is ignored in a chat (no rule exists yet).
- **The CLI test uses a `Write` call, not a shell call.** `reins run --yes` does not answer tool cards, so a shell call would wait for a person. A `Write` inside the folder needs no card and shows the same thing: the file is made without the hook (control) and not made with it.
- **The CLI hook uses the outer tool name.** `innerOf` (the `reins_call` unwrap) lives inside `session.ts`, and `reins run` has no `reins_call`. In the CLI an `ask` verdict is a block with words (`A person must say yes to this, and reins run cannot ask: ...`), as the plan says. T3 turns it into a question.
- **`hookListOf` is in `hooks.ts`, not `server.ts`.** The CLI imports it from there, so it does not pull in the whole server. The CLI host is `{ dir, chat: () => undefined, findText: () => [], redact, has }` as the review asked.
- **Each `registerHook` call is its own registry entry** (`<mod>:<event>:<n>`), so one mod may hook both events. The list is sorted by the mod's `order`.
- **A factory that throws becomes a check that throws**, so PreToolUse blocks (fail closed) rather than the list failing.
- **Not touched:** `session.ts` (T3 owns the `jobDirty` rule, so command-less hooks still set `jobDirty` today; with no in-process hook mod installed nothing changes).
- A slow regex inside a `check` cannot be stopped by Stop (a sync call). T1 races only an awaiting check. The review's total-time budget belongs to T2's matcher.
