# W42 T1 report: Roles shows its controls

## What changed
- `packages/server/src/mods/actions.ts`: `listMods` adds `roles: rolesOf(env.mods.registry).map(({ id, label, for })...)` to the body; `rolesOf` is imported from `../roles.js`. `default` stays on the server.
  - `env.mods.registry` is the registry `server.ts:859` passes to `rolesOf`.
  - `registry.list('roles')` holds only loaded mods. A roles mod switched off is not loaded, so it gives no roles (tested).
- `packages/app/src/settings/roles.tsx`: `useRoleData` reads `mods.roles ?? []`. `rolesFromRows` and the `ModRow` import are deleted.
- `packages/app/test/roles-settings.browser.test.ts`: `rolesFromRows` -> `RoleInfo[]` built directly, because the server serves the merged list now. The case "a later roles mod renames a role and adds one" is deleted: it tested a copy of the server's rule, and `roles-route.test.ts` tests the rule where it lives (the "mod off gives none" half is there too).
- `packages/server/test/settings.browser.test.ts`: one line, `if (label === 'Roles') await sec.getByRole('combobox', { name: /provider$/ }).first().waitFor();` beside the Mods wait. The one-screen check is unchanged.
- New `packages/server/test/roles-route.test.ts` and `packages/server/test/roles-real.browser.test.ts`.

## Tests
Red first (before the fix):
- `roles-route.test.ts`, both cases: `AssertionError: expected undefined to deeply equal [ { id: 'orchestrator', ...} ]` and `... to deeply equal []`.
- `roles-real.browser.test.ts`: `TimeoutError: locator.waitFor: Timeout 15000ms exceeded` (no provider picker).
- `settings.browser.test.ts` first case: `TimeoutError: locator.waitFor: Timeout 15000ms exceeded` (no Roles row ever appears).

After the fix, all green:
- `roles-route.test.ts`: 2 of 2.
- `roles-real.browser.test.ts`: 1 of 1 (six pickers with nothing set; model and effort appear after a provider is picked; the pick survives a reload).
- `settings.browser.test.ts`: 2 of 2. Roles fits one screen (no scroll), so no gap changes.
- `roles-settings.browser.test.ts`: 6 of 6 (was 7; one case deleted as above).
- At risk, run only: `packages/app/test/draft-roles.browser.test.ts` 5 of 5.
- All app tests (`packages/app/test`): 131 files, 1637 tests passed (this includes the token test).
- Guards (no-kind-branch, no-style-literal, no-memory-name, no-provider-name, no-emdash): 7 files, 48 tests passed.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the six changed files: clean.

## Screenshots
- `spike/tmp/w42-shots/T1/before/settings-roles-{light,dark}.png` (heading and hint, no rows).
- `spike/tmp/w42-shots/T1/after/settings-roles-{light,dark}.png` (six rows with a picker each).
- The harness file is deleted.

## Done differently
- The step role picker (`BlockPanel`) check is not in `roles-real.browser.test.ts`. Both it and Settings read the same `useRoleData`, which the real test covers; reaching a step panel would take more than 30 lines. `draft-roles.browser.test.ts` passes and is left to the lead's run.
- The Dropdown's role is `combobox` (`Dropdown.tsx:103`), so the tests use that.
- Two runs were moved to the background by the 10 minute foreground limit (the app suite, then `npx eslint` which printed only an npx notice and hung). I let the first finish and ran the rest again in the foreground, with eslint called as `node node_modules/eslint/bin/eslint.js`. Nothing was left running.
- New test files are CRLF; the existing files keep their endings.

## Left
- Nothing for T1.
