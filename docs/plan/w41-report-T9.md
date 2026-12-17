# W41 T9 report: Start screen and empty states

## Changed
- `packages/app/src/FrontDoor.tsx`: 40 px logo above the title, drawn from `HEAD` and `REIN` in `Horse.tsx`. Title has no period.
- `packages/app/src/front-door.css`: tokens only, marker gone. Title `--fs-title` 500, proof lines `--t2`, one ink button. Own button and input radius and padding rules removed. Recent rows at least `--row`, age words in mono `--fs-meta`.
- `packages/app/src/folder-wait.css`: not touched. It had no marker and was already on tokens.

## Test edits
- `frontDoor.test.ts`: `'Let the AI code without fear.'` -> `'Let the AI code without fear'` plus `not.toContain('fear.')`. Same one lead line.
- `front-door.browser.test.ts`: the exact text without the period. Same one lead line.

## Tests
- `tokens.test.ts` and `frontDoor.test.ts`: 56 passed.
- `front-door.browser.test.ts`: 3 passed.
- All of `packages/app/test` except browser tests: 121 files, 1558 passed. The 9 app browser files, one at a time: 51 passed.
  These ran before the last CSS change (the recent row). The token, front door and front door browser tests were rerun after it.
- `tsc` root and `packages/app`: clean. eslint on changed TS files: clean.

## Screenshots
- `spike/tmp/w41-shots/T9/before/` and `after/`: `start` and `chat-empty`, dark and light.
- Recent folders state: `spike/tmp/w5-v1b/front-door-03-recent.png` (from the browser test, dark only).

## Done differently
- Shots are under `spike/tmp/w41-shots`, as the brief says, not `E:/bench`.
- Added beyond the plan text:
  - `.fd-ai button` is `--t1`, so Log in and Open Settings do not take the amber of the warning.
  - The recent row's name column grows to fit and the name is 500. A longer name wrapped to two lines and was bold 700.
  - The door uses `justify-content: safe center`, so a short window does not cut off the top.
- The mockup has no start screen. The look follows the plan and audit item 11.
- `chat-empty` belongs to T2's files. Shot only.

## For the lead
- The harness uses one fixed folder, `<temp>/w41-shots-fixed`. One of my runs failed at chat creation while other builders were running, and passed on rerun. A likely cause is two harness runs sharing that folder. Not confirmed.
