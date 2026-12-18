# W41 T10 report: Sweep

## Changed
- `app.css`: marker gone. Font sizes, weights (600/700 -> 500), radii and spacing on tokens. `.dim` dims with `--t3`, not opacity. `var(--ease)` added to the transitions and entry animations. The old `pop-in` pair is deleted (`menus.css` owns it).
- `memory-drafts.css`, `parallel-plain.css`, `restore.css`: marker gone, tokens. The memory draft focus ring uses `--focus`.
- `tokens.css`: `--r1`, `--r2`, `--r3` and `--logbg` deleted. `playbook.css` and `restore.css` use `--sunk`.
- `menus.css`: comment only.
- `canvas.css`: a node's state chip has 4 px side padding (see below).
- `LiveLogView.tsx`: the unused `.bump` effect is deleted.
- `Providers.tsx`: the details line drops "not logged in" when the status already says it. `rowInfo` is unchanged, so the Mods pill still reads it.
- No marker is left. `ALLOW` is empty. `tokens.test.ts` did not need an edit.

## Test edit
- `providers.browser.test.ts`: `.pmeta` has "not logged in" -> `.pstatus` has it, and the row has it exactly once. The row still says the provider is not logged in.

## Found and fixed
- `canvas-chips.browser.test.ts` failed (2 of 3): the `.sstate` chip grew from 10.5 px to the 12 px token, and an arrow ran over the chip of `end-2`. The narrower padding in `canvas.css` fixes it. The test is unchanged.

## Tests
- `tsc` root and `packages/app`, eslint on the changed TS files: clean.
- `tokens.test.ts`: 35 passed.
- `packages/app/test` without browser files: 121 files, 1558 passed.
- Browser, one file at a time: 9 app files and 45 server files.
  - 52 passed on the first run.
  - `live.browser` timed out once at line 670 (the Model box after reload, a flake T1a also saw) and passed alone.
  - `canvas-chips` passed after the fix.
- After the `canvas.css` fix (rebuilt): `canvas-chips`, `canvas`, `smoke`, `live` and the token test passed again. The other files ran on the build before it.

## Screenshots
- `spike/tmp/w41-shots/T10/before/` and `spike/tmp/w41-shots/T10/after/`: all 13 screens, dark and light.
- `after` was shot before the `canvas.css` fix. The fix only touches state chips on canvas nodes, and the `playbook` shot shows none.
- I looked at a few pairs by eye (chat, schedule, agents light) and at Providers and playbook after. I did not compare every screen with the mockup.
- The harness file is deleted.

## Done differently
- Shots are under `spike/tmp/w41-shots`, as the brief says, not `E:/bench`.
- `canvas.css` and `playbook.css` had no marker. Each got a small edit for the reasons above.
- Canvas tile and card dimming by `opacity` stays: it marks a node's state, and T7 kept it.

## Files changed
- `packages/app/src/`: `LiveLogView.tsx`, `Providers.tsx`, `app.css`, `canvas.css`, `memory-drafts.css`, `menus.css`, `parallel-plain.css`, `playbook.css`, `restore.css`, `tokens.css`
- `packages/server/test/providers.browser.test.ts`
- `docs/plan/w41-report-T10.md`
