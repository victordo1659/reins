# W41 T2: Chat

## Open: one browser test is red until the lead edits it
- `packages/server/test/live.browser.test.ts:671` parses the status bar cost as a number. The plan's `<$0.001` becomes `NaN`, so the test fails at `:674`.
- The file is not in T2's list, so it is left as it was. Proposed edit (tried here: the whole test passed, then reverted):
  - `:671`: `.replace('$', '')` -> `.replace(/^<?\$/, '')`. It still reads the status bar figure.
  - `:680`: `toBeCloseTo(0.06, 3)` -> `toBeCloseTo(0.06, 2)`. The start figure is now rounded. It still checks the reply was priced as Opus (Sonnet 0.03, Haiku 0.0015).

## Changed
- `chat.css`:
  - 720 px column and composer;
  - user turn as a full width raised card;
  - turn head as one mono meta line, title visually hidden, no dot or indent;
  - 28 px tool rows;
  - ghost speaker, learn line with the accent rule;
  - tokens throughout, marker removed.
- `rows/engine.tsx`: an icon on each tool row, the speaker icon in place of the emoji.
- `LearnLine.tsx`: `learnline` class.
- `chips.css`, `start-panel.css`, `memory-row.css`, `auto-row.css`: tokens, `--mem` -> `--t2`, markers removed.
- `unknown.ts`: `brief`, `briefWords`. `shell.ts`: the status bar uses them.

## Tests
- App tests: 130 files, 1608 passed (includes the token test).
- `tsc` (root and `packages/app`) and eslint on the changed TS files: clean.
- Browser, passed: smoke, skill-ui, media, question-media, horse, vibe, start-panel, chat-draft, memory-row, plain-words, chatgpt-sub, palette, models-words, agents, job-card, growth-chat, goal-chip, chat-cap.
- Browser, failed: live (above).
- Browser files not in that list were not run.

## Test edits
- `shell.test.ts`: 4 decimal figures -> the `brief` figures (`$0.5000 today` -> `$0.500 today`, `$1.0000` -> `$1.00`, and so on). Same amounts, the status bar's new format.
- `money.test.ts`: added one `brief` case, including `money(0.0123) === '$0.0123'`.

## Done differently from the plan
- **Jump pill:** no composer height variable. It sits in the flow with no height of its own, on the log's bottom edge, so it stays above the composer however tall it grows.
- **Turn head:** `margin-left: -2ch` clips the leading `· ` of the state. The text and accessible name are unchanged.
- **Tool rows:** 28 px is a minimum, so long plain lines still wrap. The DOM has no result summary, so a row has no result column.
- **Extra:** headings and bold in replies are weight 500; `button.chip` and `.chip button` keep their small height against the new global 32 px.

## Differs from the mockup
- The meta sits above the reply, shows no model name, and keeps 4 decimals.
- The speaker is on its own line under the reply, not inside the meta.
- The mic is still an emoji (`Composer.tsx`, not T2's file).
- The `/` popup group heads are still uppercase (T8).

## Screenshots
- `spike/tmp/w41-shots/T2/before/` and `.../after/`: `chat`, `chat-empty`, `palette`, dark and light.
- `spike/tmp/w41-shots/T2/expanded/chat-*.png`: tool rows open. Taken with a temporary click added to the harness.
- The harness file is deleted from the worktree.
