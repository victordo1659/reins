# W43 T5 report

## Files changed
- packages/server/src/mods/migrate.ts (new): `migrateMods(env)`
- packages/server/src/server.ts: import and route `POST /api/mods/migrate`
- packages/server/src/cli/mods.ts: `migrate` word and usage line
- packages/server/test/mods-migrate.test.ts (new)
- docs/plan/w43-report-T5.md

No allow.json change was needed: the guard passed as is.

## Tests run
- mods-migrate.test.ts: first run failed (module missing); now 7 passed.
- Guard: no-kind-branch (15), no-style-literal, no-cli, no-emdash, no-login, no-memory-name, no-provider-name: all pass.
- mods-loader (110), mods-api (62), cli-mods (7), mods-aliases (21): all pass.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the changed files: clean.

## Done differently
- The plan's trusted old `block` test is not here. `block` is still a live kind until T6, so nothing rewrites it. Section 5 item 11 gives that test to T6.
- Test mods of the old kinds use `protocol` and `vibe` (gone after W1). The skip cases use bad JSON, a `guidance` field, and a junction link.
- `setTrust` runs after the write `try`, so a trust failure is not reported as "nothing changed".
- The reply body has `lines` and `skipped`. The CLI exits 1 when `skipped` is above 0.
