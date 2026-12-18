# W41 T1b: shell (rail and logo, side panel, title bar, status bar)

## Changed
- `packages/app/src/Activity.tsx`: the horse mark replaces "R" (title on the wrapper); `LABEL` and `WIDE` gone; Schedule uses `clock`; theme button gets class `short`.
- `packages/app/src/Horse.tsx`: exports `HEAD`, adds `REIN` (the favicon's rein path). T9 can reuse both.
- `packages/app/src/app.css` (shell rules only): 64 wide rail with 56 x 48 buttons and the rein bar; side panel, title bar and status bar on tokens; `.meter`. The marker stays until T10.
- `packages/app/src/StatusBar.tsx`: context meter, `data-key` on items, model in mono.
- `packages/app/src/usage.ts`: `contextWords` also returns `pct` when the window is known.
- `packages/app/src/notify.css`: ghost buttons, hairline before the offer.

## Test edits
- `usage.test.ts`: three `toEqual` results gain `pct` (3, 3, 1): same words and titles, one more field. One new case for `pct` (15, none without a window, none with no usage).
- `tokens.test.ts`: the `Activity.tsx` inline font size exception is gone.

## Done differently
- `.ibtn` is `--ctl` (32) everywhere in the shell, as in the mockup. The separate 30 px title bar size is gone.
- `.ago` is mono meta, as in the mockup.
- Added a rule for buttons inside status items (the `Log in` button), which was taller than the bar.
- The mockup's 2 px gap between side rows is not in the plan, so it is not added.

## Tests
- App tests, all, including the token and usage tests: 130 files, 1608 passed.
- Browser, one file at a time: live 1, notify 1, agents 1, horse 1, settings 2, memory-page 1. All pass.
  - memory-page timed out once (`waitForRequest`, line 105) and passed when rerun alone.
- `tsc` (root and `packages/app`) and eslint on changed TS files: clean.
- I did not revert the change to watch the new tests go red.

## Screenshots (`spike/tmp/w41-shots/T1b/`)
- `before/`, `after/`: chat, agents, settings-providers, dark and light.
- `after-meter/`: chat with a temporary usage row in the harness, to show the meter at 31%.
- The notify offer is not in any shot.
- The harness file is deleted.

## Left
- Headings and content inside the views (Agents, Settings, chat) belong to T2, T4a and T6.
