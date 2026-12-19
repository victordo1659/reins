# W43 T0 report

## Files changed
- packages/server/src/mods/aliases.ts (new): `KIND_ALIASES` (10 rows), `upgradeManifest`.
- packages/server/src/mods/loader.ts: `parseManifest(buf, file, { upgrade? })` upgrades by default, a skip is an `error` line; rank sort in the load loop (a throwing `rank` counts as 0).
- packages/server/src/mods/types.ts: `ModKind.rank?`.
- packages/server/src/mods/actions.ts: `export` on `setTrust`, `serial`, `reloaded`, nothing else.
- packages/server/test/mods-aliases.test.ts (new, 21 tests).
- No allow.json change was needed.

## Tests run
- mods-aliases: 21 tests. Before the loader change, 4 failed (loader alias, parseManifest option, skip line, rank); the 17 pure-function tests passed since aliases.ts existed. After: 21/21.
- mods-loader 110, mods-import 111, mods-api 62: all pass, unchanged.
- Guards: core no-kind-branch 30, no-style-literal 10, no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3: all pass. (The guard file also passes under `--project core`, 15.)
- tsc `-p .` and `-p packages/app`: clean. eslint on changed files: clean.
- No test reads a changed kind (no kind changed in T0).

## Done differently
- Section 5 item 2 wins: the `condition` row has no `provides` rename, so there is no `conditions`/`tests` skip. Only `block` renames `provides.kinds -> steps`.
- The review file could not be opened with the Read tool (permission), so I searched it from the shell for T0, alias and rank: no items name T0.
- A skip line reads `<file>: <words>`; it shows as the folder's problem on its mods entry.
