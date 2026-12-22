# W53 T1a report: sizes and parts

## For the lead, before the merge

1. **Add to `packages/core/test/no-kind-branch.allow.json`.** The guard is red until then (both projects, `core` and `core-copy`). Both lines are the prop names fixed in plan section 1.
   - word `run`, file `packages/app/src/parts.tsx`:
     `onOpen?: () => void; onMenu?: (e: MouseEvent<HTMLElement>) => void; tone?: 'need' | 'bad' | 'run'; id?: string; children?: ReactNode;`
   - word `end`, file `packages/app/src/parts.tsx`:
     `label: string; line?: ReactNode; lead?: ReactNode; end?: ReactNode; actions?: ReactNode;`
2. **Do not commit `docs/plan/w50-shots/*.png`** (5 files). Running `chat-look.browser.test.ts` rewrites them. I left them, since restoring needs `git checkout`.
3. **`--w-side` and `--w-bar` are not changed.** Do them in T1b (see below).

## What changed

- `tokens.css`: text, control and corner sizes of section 2; `--fs-page` 38 / 46 (lead fix); new `--w-col` 880, `--w-wide` 1200, `--w-list` 240.
- `playbook.css`: one new rule on `.canvaswrap` keeps the five old type pairs and re-reads `--fs-ui` / `--lh-ui` for inherited text.
- `app.css`: sidebar text that used `--t3` uses `--t2` (folder header, `+`, age, dim rows, parallel preview names, the Ctrl K hint). `parts.css` is imported in `main.tsx`.
- New `parts.tsx` and `parts.css`: `Page`, `PageHeader`, `PageSection`, `Card`, `ListRow`, `Facts`, `Empty`.
- `settings/index.ts`: `SettingsSection` has `group`, `line`, `words`, filled in for the six rows.
- New `look-shots.browser.test.ts`. It runs only with `SHOTS=<folder name>` and writes to `docs/plan/w53-shots/<name>`.
- The "before" set is in `docs/plan/w53-shots/before`: 72 PNGs, 6.2 MB.

## For the builders who use the parts

- `ListRow` draws an `<li>`, so it goes inside `<Card list>`.
- `Page wide` is 1200 px, not unlimited (lead fix).
- `PageHeader` tabs have one tab stop; arrows, Home and End pick.

## Tests

Seen failing first:

| File | Result now | Failed first |
|---|---|---|
| `app/test/parts.test.ts` (new) | 11 pass | the whole file (no `parts.js`) |
| `app/test/tokens.test.ts` | 54 pass | the 3 new ones: sizes, canvas pairs, sidebar `--t3` |
| `app/test/settingsRegistry.test.ts` | 3 pass | 1: group, line, words |

The plan's "`t2` on `--bg` is at least 4.5" was already in `tokens.test.ts` and already passed.

Other unit files, all passing: `panels` 8, `roles-settings.browser` (in `app/test`) 6, `plainWords` 15, `shell` 10. `core/test/no-kind-branch` 28 pass, 2 fail (item 1 above).

Browser tests, after a build, all passing on the final code: `chat-look` 2, `split-f1` 3, `split-small` 1, `canvas` 2, `canvas-chips` 3, `grips` 1, `split` 2, `split-menu` 1, `menus` 1, `scroll` 2, `panels` 1. No other browser test was run, so some that measure sizes elsewhere could still fail.

`look-shots` with the new sizes: no block text cut on the canvas at 100%, no page errors. The Inbox is the only page not reached (it does not exist yet). I deleted that extra set afterwards.

Both typechecks and eslint on the changed TypeScript files pass.

## Second run: checked again

A second run of this task found the work above in the tree and checked it. No app code or test was changed. The "failed first" column comes from the first run and was not seen again.

- Unit: `parts` 11, `tokens` 54, `settingsRegistry` 3, `panels` 8, `plainWords` 15, `shell` 10 pass. `no-kind-branch` 28 pass, 2 fail, only on the two lines of item 1.
- Both typechecks, eslint on the changed TypeScript files, and the build pass.
- Browser, all pass: `chat-look` 2, `split-f1` 3, `split-small` 1, `canvas` 2, `canvas-chips` 3, `grips` 1, `split` 2, `split-menu` 1, `menus` 1, `scroll` 2, `panels` 1.
- Not run again: `app/test/roles-settings.browser` and `look-shots`.
- The Hermes images were refused again.
- The four new files under `packages/` and this report have LF line ends; the changed files keep CRLF.
- `docs/plan/w53-plan-brief.md` and `w53-review-brief.md` show as modified but have no content change in `git diff --stat`. They are not part of T1a.

## Two test changes

- `chat-look`: the composer limit at 520 px went from 140 to 156 (two chip rows of 32 px and bigger type). T10 reworks the composer.
- `canvas`: the wait for the trust question went from 3 s to 15 s. It failed twice here; the log showed the question arriving about 6 s after the run started, behind a 5 s restore point. This is machine speed, not the sizes.

## Done differently or not done

- **`--w-side` (272, and 240 under 1360 px) and `--w-bar` (56) are left for T1b.** With the icon bar still there, a 272 px sidebar makes a pane 552 px wide at 1440, under the 560 px "no room" limit, and `split.browser` failed: a pane could not be split again. A 56 px bar is also too narrow for the labels "Playbooks" and "Schedule" at 13 px. The plan already lists the width test changes under T1b. T1b also needs `def: 256` in `panels.ts`.
- **Icon bar labels** are now 13 px. "Playbooks" nearly fills the 64 px bar. T1b removes the bar.
- **Dim chat rows** (closed or missing) now have the same text colour as the others, because `--t2` is the normal row colour. A closed chat still has its hollow dot; a missing folder only has its tooltip. T1b may want another mark.
- **The `mods` settings row** has group "Voice and alerts" until T1b replaces it.
- **The Hermes images** in `E:/bench/w53/` were not opened: reading them was refused.
- **Look-shots** has no Welcome picture, and no Settings list (there is none yet).
