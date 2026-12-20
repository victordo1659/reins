# W47 T5 report: the Rules page

## Files changed
New: `packages/app/src/settings/rules.tsx`, `packages/server/test/rules.browser.test.ts`.
Edited (plan): `packages/app/src/settings/index.ts` (Rules after Safety), `packages/app/src/settings/settings.css` (token-only rules), `packages/app/src/rows/engine.tsx` (a reason that starts with `Blocked by` is shown as it is).
Edited (not in the plan; no other wave 3 task owns them):
- `packages/server/src/drive.ts`: for a `human` ask the card's plain line now starts with the rule's reason (`Rule: <words>. Run a command: ...`). Before, a card with plain words hid the reason, so the owner never saw `Rule: ...`.
- Section lists that now hold Rules: `packages/app/test/settingsRegistry.test.ts`, `packages/server/test/settings.browser.test.ts`, `memory-settings.browser.test.ts`, `front-door.browser.test.ts`. (`commandBar.test.ts` uses its own list; left alone.)

## Tests run
- `rules.browser.test.ts`: 3 passed. Before the change it could not pass (no page). The chat test failed on the Ask card until the `drive.ts` fix (the card read only `Run a command: vitest run`).
- `settingsRegistry` 2 passed (failed first with the new order), `commandBar` 15, `tokens` 51: all pass.
- `settings.browser` 2, `memory-settings.browser` 1, `front-door.browser` 3: pass (each failed once on the old section list, then fixed).
- `session-rule-ask` 12 passed (covers `drive.ts`).
- Guards `packages/core/test/no-*.test.ts` and `packages/server/test/no-*.test.ts`: kind-branch 30, style-literal 10, cli 3, emdash 1, login 13, memory-name 4, provider-name 3, all pass; no allow-list change was needed.
- `tsc --noEmit` for `.` and `packages/app`: clean. eslint on the changed files: clean.
- Not done: the whole `packages/app/test` folder in one run. It did not finish inside 10 minutes here (twice), so I ran the app tests this change touches one by one.

## Done differently
- Mods off: the plan's test needs a mod turned off, but the bundled Rules mod stays loaded when `disabled-mods.json` names it. The test makes the page see a 404 on `/api/rules` instead, which is what the page reacts to.
- Delete asks with `window.confirm`, as other pages do. Errors of 400 show by the field (or under Words); other errors go through `say`.
- The page also offers Edit, and a `Try in folder` choice when more than one folder is known.
