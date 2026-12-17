# W41 T4b: Providers card

## Action for the lead
- **One test stays red until a T4a file changes:** `packages/server/test/firstrun.browser.test.ts:148` clicks `Export` on a provider row. `Export` is now under More.
  - `rowOf('codey').getByRole('button', { name: 'Export' }).click()`
  - -> `rowOf('codey').getByRole('button', { name: 'More for Codey' }).click().then(() => rowOf('codey').getByRole('menuitem', { name: 'Export', exact: true }).click())`
  - Same action, one step deeper. Checked in a temporary copy of the file: 3/3 passed. The copy is deleted.
- **Two files outside the T4b list were edited:** `packages/app/test/packLine.test.ts` and `importSummaryKinds.test.ts`. No task owns them. They render a row as static HTML, where a closed menu has no items.

## Changed
- `packages/app/src/Providers.tsx` (`Row`):
  - One row has the mark (`ModIcon`), name and id, meta, status, one button (`Log in`, else `Test connection`) and `More for <label>` (`Pop`).
  - A menu item closes the menu and puts focus back on More before it acts.
  - Pane mode keeps its buttons in the same order. Its first `Remove` lost `danger`.
- `packages/app/src/settings/providers.tsx`: the list has class `pcard`; `Add custom endpoint` lost `primary`. `Roles` also uses `.plist`, so the card is on `.pcard` only.
- `packages/app/src/providers.css`: tokens, card rows, status dot (green when ready, else amber), `.mrow` scoped to `.pform .mrow`, marker removed.

## Done differently, and why
- **Narrow layout:** under 600 px of card width the status goes under the meta line. Without it, `settings.browser.test.ts:128` failed at 900x760 (1964 > 732) because the name wrapped one letter at a time.
- **Logo margin:** the rail's `.logo` rule (`app.css:31`) also matches `.tile.logo` and adds a 14 px bottom margin. Reset for provider rows only. The Marketplace tiles (T5) still get it unless T1b scopes `.logo`.
- **`Log in` is ink**, as in the mockup, styled from `providers.css`. Two logged-out providers show two ink buttons.
- **The login link and code box** take their own line in the row. No test or shot covers that state.
- **Mark:** the provider's logo, else its first letter, not the mockup's plug icon.

## Test edits
- `providers.browser.test.ts`:
  - `Set key` and `Remove` buttons -> `more(row, label, item)`: same actions, one step deeper.
  - `Clear key` button wait -> open More, wait for the menu item, Escape.
  - No Disable/Enable -> also checked in the open menu.
  - `Test connection` and `Log in` did not need changes.
- `packLine.test.ts`: `buttons(render(x))` -> `buttons(acts(x))`, the pane render, which draws the same actions as buttons.
- `importSummaryKinds.test.ts`: `>Trust<` in the row -> the row has `More for Toy beep`, and the pane render has `>Trust<`.
- The pane render does not check what is in the card's menu. `providers.browser.test.ts` covers `Set key`, `Clear key` and `Remove` there.

## Tests (last run of each)
| Run | Result |
| --- | --- |
| all of `packages/app/test` (token test included) | 130 files, 1607 passed |
| `providers.browser` | 1/1 |
| `settings.browser` | 2/2 |
| `p29c.browser` | 1/1 |
| `front-door.browser` | 3/3 on rerun (one screenshot protocol error first) |
| `firstrun.browser` | 2/3, see above; 3/3 with the one-line change |
| `tsc` root and `packages/app`, eslint on changed files | clean |

All runs above are on the final source.

## Screenshots
- `spike/tmp/w41-shots/T4b/before/settings-providers-{dark,light}.png`
- `spike/tmp/w41-shots/T4b/after/settings-providers-{dark,light}.png`
- `spike/tmp/w41-shots/T4b/after/settings-providers-more-{dark,light}.png` (last row's More open)
- `spike/tmp/w41-shots/T4b/after/narrow-900.png`
- The harness file is deleted.

## Left
- The clipping check has only two rows, so it does not show a menu at the bottom of a long list. `Pop` still opens downward (T8).
- The page title, nav and Details rows in the shots still have the old look (T4a).
