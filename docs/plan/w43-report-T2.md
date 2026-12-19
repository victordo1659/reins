# W43 T2 report: provider carries its wire

## Files changed

Server source
- `packages/server/src/mod-kinds/provider.ts`: one kind `provider`. New exported `isWire(manifest)`. `rank` puts wires first. `after` and the `protocol` kind are gone. A provider with its own `main` and no `protocol` is registered naming itself. A user provider may not take the id of a built-in wire, and a user wire may not take the id of a built-in provider (same words as before: "is the id of a built-in protocol; pick another id.").
- `packages/server/src/mods/types.ts`: `ProtocolManifest.kind` is `'provider'`.
- `packages/server/src/engines.ts`: `manifestOf` skips wires (so `providerViews`, key names and the rest never see one); the wire's `accepts` is read from `get('provider', ...)`.
- `packages/server/src/server.ts`: `resultAccepts` skips wires and reads the wire from `provider`. MCP finder rows (`paths`) get no pool status (section 5 item 8).
- `packages/server/src/cli/login.ts`, `packages/server/src/doctor.ts`: skip wires.
- `packages/server/src/mods/{anthropic-messages,openai-chat,openai-responses}/mod.json`: `kind: "provider"`, nothing else.

App
- `packages/app/src/providersStatus.ts`: `isWire(row)` and `isProvider(row)`, used at statusOf, canEdit, usedBy, nextDefault, apiProtocols. The "other mods" second line says `wire` for a wire.
- `packages/app/src/store.ts` (`pillOf`), `Providers.tsx` (:181), `settings/providers.tsx` (:26), `ModStore.tsx` (welcome pool): use them.

Tests
- New: `packages/server/test/w43-provider.test.ts`.
- Updated: `wire-anthropic`, `wire-openai`, `wire-responses`, `mods-api` (:159, :467, :470, :571), `mods-loader` (:222 and the other `protocol` registry reads, :221 and the known-kinds list at :595, :1077), `kinds-media`, `kinds-w33`, `mods-import`, `toy-provider`, `agent-style` (`m.models ?? []`, a wire has no models), `mods-kind-files` (T1's file: `provider` file holds one kind, 24 ids), app `providersStatus.test.ts` (plus a new isWire test).

## Tests run (all foreground, `--pool=forks --maxWorkers=1`)

All pass after the change: w43-provider 12, mods-loader 110, mods-api 62, wire-anthropic 78, wire-openai 77, wire-responses 39, mods-keys 96 (+1 skipped), p29b-config 32, toy-provider 7, engines-host 2, mods-import 111, p29c-import 17, kinds-media 26, kinds-w33 14, kinds-w32 51, mods-kind-files 3, mods-aliases 21, kind-groups 2, agent-style 8, guidance 18, toy-block 61, toy-block-import 32, pack-customize 25, pack-loader 34, pack-mods 114, m3-fix-c-guide-examples 23, kinds-route 19, runner-kind 7, tool-mods 24, templates 15, server no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3, core no-kind-branch 30 (15 per project), no-style-literal 10, app providersStatus 25, app store 14.
`tsc --noEmit -p .` and `-p packages/app`: clean. eslint on every changed file: clean.

Failed after the code change and before the test fix (fixed in the tests above): mods-loader (27 then 2), mods-api (1 after the rename), toy-provider (7), kinds-media (1), kinds-w33 (1), mods-import (1), mods-kind-files (2), agent-style (1), app providersStatus (3), app store (1, fixed by the `main` rule, test file unchanged).

Not run: browser tests (p29c.browser, settings.browser) and `npm run build`.

## Done differently, and why

1. **I could not read `E:/bench/w43-review-out/final.txt`.** The read was denied twice, so I did not get the review's T2 items. I worked from the plan text and section 5 only. Please check the review's T2 items against this diff.
2. **Tests were written after the code, not before.** I did not see the new test fail first. The old behaviour is visible in the old tests that failed (list above).
3. **Kind files:** `kinds/` is `mod-kinds/` (section 5 item 1). `isWire` lives in `mod-kinds/provider.ts`, not `engines.ts`, so the kind and engines share it with no new file (T1's test pins the file list).
4. **`isWire` rule on the server is "no `models`, no `baseUrl`, no `protocol`"** (not "has `main`"). Old data-only `protocol` mods with no `main` (several tests make them) must still load with no problem, and a provider that has an address but forgot `models` still gets "`models` must be a list". The app rule is the same plus `main`, so rows with a bare manifest in app tests are not taken for wires.
5. **`protocol` stays `string` in `ProviderManifest`.** Making it optional broke 13 readers. The kind's `activate` registers a models-provider with its own `main` and no `protocol` as naming itself.
6. **The wire check reads `registry.ids('provider')`** and counts an id with no entry as a wire, so a removed built-in wire still counts for the catalog "Add" check (mods-api test).
7. **Added the id-clash rule** in `provider.ts` (point 1 above): without it a user provider named `openai-chat` would now replace the wire, since both are one kind.
8. **No `actions.ts` change.** T3 owns it. A wire row is sent with its `manifest` (the app needs `main` to tell it apart), so mods-api:159 now checks a non-provider row instead of a protocol row.
9. **allow.json:** the guard passed without a sync, so the file is not changed.
10. **Own-wire providers with `models`** (no bundled one exists) are covered by one test only.
11. Left alone: `ModRow` rows for wires still appear under kind `provider` in `/api/mods`; actions.ts:848 and :995 (edit and test-provider by kind) rely on later checks. Not changed because T3 owns actions.ts.
