# W42 T0 report: seams, token test gaps, harness

## One thing for the lead (guard red)
`packages/core/test/no-kind-branch.test.ts` ("every other hit of a plain word is an exact line of the list") fails, in `core` and `core-copy`. The cause is the plan's own move, not a slip:
- The word `run` is on the guard's list, line by line, per file. The six `run:` lines of `commands()` were listed for `App.tsx`. Moving them to `commandBar.ts` makes six lines **stale** (App.tsx) and six **bad** (commandBar.ts, plus the `Say.action.run` line in `appEvents.ts`).
- I may not edit `no-kind-branch.allow.json`, and the plan wants the body moved unchanged, so I stopped there.
- Fix for the lead: in `no-kind-branch.allow.json`, under `run`, move the six `App.tsx` entries to `packages/app/src/commandBar.ts` with the new text, and add one `packages/app/src/appEvents.ts` entry. The exact lines are in the failure output of `vitest run packages/core/test/no-kind-branch.test.ts --project core`.
- Every other guard passes (no-style-literal, no-memory-name, no-provider-name, no-emdash).

## Files changed
- `packages/app/src/shortcuts.ts` (new): `SHORTCUTS` (`new-other`, `bar`), `matchShortcut`, `hintOf`, `useShortcut`.
- `packages/app/src/appEvents.ts` (new): `say`, `SAY`, `Say`, `EDIT_MESSAGE`, `CHAT_GONE`.
- `packages/app/src/commandBar.ts`: `appCommands(ctx)` and `AppCtx`, the body of `commands()` unchanged.
- `packages/app/src/App.tsx`: `flash` is `say`; toast state and two effects (`SAY` listener; 4 s timer, 8 s with an action, waits while hovered or focused); toast draws `.toast` (`role="alert"`) or `.toast.calm` (`role="status"`) plus an action button; two `useShortcut` calls replace the keydown effect (the `NEW_CHAT` listener stays); `commands()` is one `appCommands` call; unused imports gone.
- Tests: `app/test/shortcuts.test.ts` (new), `commandBar.test.ts`, `tokens.test.ts`.
- Harness (outside the repo, edited in the worktree): saved at `spike/tmp/w42-shots/zz-shots.browser.test.ts.txt`. The lead copies it to `E:/bench/w42-shots/zz-shots.browser.test.ts`. Not in the worktree any more.

## Tests, red first
- `shortcuts.test.ts` red: `Cannot find module '../src/shortcuts.js'`. Now 11 pass.
- `commandBar.test.ts` red: `TypeError: (0 , appCommands) is not a function` (2 tests). Now 6 pass.
- `tokens.test.ts`: the planted `navy` and `teal` cases and the new contrast case were not run against the old code (the old list has no `navy`, `teal`). They pass now (51 pass).
  - The new rule flagged `circle` and `radial-gradient(` in `playbook.css:.sx-grip` on first runs. Those are CSS keywords of `background`, so I added the gradient keywords to the list; no sheet changed. No real named colour exists in any sheet.
  - The two new contrast pairs pass in both themes (`--t1`, `--t2` on `--bg`; `--t1` on `--pop`). `tokens.css` is untouched.
- Final runs:
  - `tokens`, `commandBar`, `shortcuts`: 68 pass.
  - All app tests: 131 files, 1638 pass.
  - Guards: 5 files; `no-kind-branch` fails as above, others pass.
  - Browser (after `npm run build`): smoke 3 pass, canvas 2 pass, agents 1 pass, palette 1 pass. `live` timed out once on a click (`locator.click`, 15 s, a slow machine: 66 s that run); alone it passed (1 pass, 141 s).
- `tsc --noEmit` for `-p .` and `-p packages/app`: clean. eslint on all changed files: clean.

## Test edits
- `commandBar.test.ts`: added one `describe('appCommands')` with two cases. No old case changed.
- `tokens.test.ts`: `wrong` also calls the new `named`; new `catches`/`allows` rows; one new contrast case. No old case changed.

## Screenshots
- `spike/tmp/w42-shots/T0/before/` and `.../after/`: 21 screens x 2 themes = 42 each (13 W41 screens, 8 new: `sending`, `failed`, `menu-chat`, `tabs`, `side-hidden`, `mods-groups`, `settings-roles`, `archived`).
- Before and after are byte-equal for all 42 (checked by hash). `tabs` was unstable at first (three different hashes); I made it wait for the selected row, then three runs matched. Both folders hold that stable pair.

## Done differently
- Toast timer restarts in full after hover or focus ends; it does not resume the leftover time. Simpler, and it only ever lasts longer.
- `sending` and `failed` use a second server of their own, so the W41 screens keep the same chat list.
- `archived` runs last in the list, because it closes chat B on the shared server.
- `side-hidden` is the same as `chat` until T4. `mods-groups` clicks "Marketplace" or "Mods", so it works before and after T12.
- Nothing was added for a toast test in a browser: `say` is tested as an event in node; the toast drawing is covered only by the browser tests that still pass.
