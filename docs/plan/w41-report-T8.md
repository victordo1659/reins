# W41 T8: dialogs and menus

## What changed
- `menus.css`: popovers, menu rows, separator, toast, centre page and command bar use the tokens. Rows are at least `--row` tall with radius `--r-ctl`, weight 400.
- `menus.css` `.mi`: fixes "Compress context" overlapping "Rename". The row had a fixed 32 px height. It now grows, and a long hint takes its own line.
- `menus.css` `.pop.up` and `Pop.tsx`: a menu opens upward when there is too little room below it. The provider More menu was clipped (measured in a 420 px tall window: menu bottom 464, pane bottom 392; after: 303).
- `menus.css`: `pop-in` is `var(--fast) var(--ease)` with no scale.
- `dropdown.css`: `.dd-btn` is `--ctl` tall with the `--focus` ring. The list is `--r-card`, options `--row`. Group heads are sentence case with no tracking. Marker removed.
- `modstore.css`: `.marketplace` (also the welcome) is `--r-panel`.
- `JobPrompt.tsx`: the question uses the existing `toast calm` look (plain text colour, not error red), and Start is the ink button.

## Done differently, and why
- The old `pop-in` lives in `app.css`, which T8 does not own. `menus.css` loads later and overrides it. T10 can delete the `app.css` pair (`@keyframes pop-in` and the `.pop, .cbar, ...` rule).
- The toast is `--r-panel` because the plan lists the job prompt as a dialog. The error toast shares the class, so it has the same radius.
- `menus.css` had no other token marker to keep: the marker is gone. `modstore.css` had none already.
- `CommandBox.tsx`, `Welcome.tsx`, `ImportSummary.tsx`: no change needed. `.mi.danger` already comes last after a `.sepline` in both menus.
- The compress hint wraps to two lines ("1 / call") in the 230 px menu. Left as is.
- No new test for the upward opening: T8 owns no test file. It was checked with the screenshot harness.
- No shot of the job prompt or the welcome: the harness has no queued job. The welcome shares `.marketplace`.

## Tests
- `tokens.test.ts` 35, `jobPrompt` 3, `dropdown` 5, `pop-title` 2: 45 passed.
- Browser, one file at a time, after `npm run build`: palette 1, goal-chip 1, memory-settings 1, firstrun 3, mcp 1, smoke 3, providers 1, settings 2, p29c 1: all passed.
- All of `packages/app/test`: 130 files, 1609 passed.
- `tsc --noEmit` at root and `packages/app`: clean. eslint on `Pop.tsx`, `JobPrompt.tsx`: clean.
- No test edits.

## Screenshots
- `spike/tmp/w41-shots/T8/before/` and `spike/tmp/w41-shots/T8/after/`: `menu`, `palette`, `marketplace`, `provider-more`, `cmdbar`, `dropdown`, each `-dark.png` and `-light.png`.
- The harness file is deleted.

## Files changed
- `packages/app/src/menus.css`
- `packages/app/src/dropdown.css`
- `packages/app/src/modstore.css`
- `packages/app/src/Pop.tsx`
- `packages/app/src/JobPrompt.tsx`
- `docs/plan/w41-report-T8.md`
