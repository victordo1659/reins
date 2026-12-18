# W41 T6 report: Agents and Schedule

## Files changed
- `packages/app/src/agents.css` (all): tokens; one left edge at `--s6`; numbers 20/28 500 in `--t1`; 6 px dot before "Needs you" and "Running"; rows 48 px min, `--r-card`, no amber outline; 2 px meter; Changes view on tokens; marker gone.
- `packages/app/src/agents.css` (`.agpanel .qcard .act`): the reason box now shrinks, so Deny no longer sticks out of the question card in the side panel.
- `packages/app/src/schedule-page.css` (all): Memory page frame; one card of job rows with hairlines; times mono `--t3`; last run as dot and words; 28 px row buttons; marker gone.
- `packages/app/src/AgentBoard.tsx:11,128`: today's spend uses `brief()`.
- `packages/app/src/SchedulePage.tsx:157`: `schp` -> `chat schp`, for the same main background and top hairline as Memory.
- `packages/server/test/agents.browser.test.ts:161` and `models-words.browser.test.ts:89`: see test edits.

`AgentPanel.tsx` did not need a change.

## Test edits
- `\$0\.3100 Spent today` -> `\$0\.310 Spent today`: same total, in the status bar's format.
- `\$0\.0200 Spent today` -> `\$0\.020 Spent today`: same total, same format.
- I did not run these two against the old code to see them fail.

## Tests run
- `tsc --noEmit -p .` and `-p packages/app`: clean.
- eslint on the changed `.ts` and `.tsx` files: clean.
- `tokens.test.ts` and `schedule-page.test.ts`: 49 passed.
- All of `packages/app/test`: 130 files, 1609 passed.
- Browser, after `npm run build`: `agents` 1, `models-words` 1, `parallel-plain` 1, `background-chip` 4, all passed.

## Screenshots (`spike/tmp/w41-shots/T6/`, ignored by git)
- `before/` and `after/`: `agents-{dark,light}.png`, `schedule-{dark,light}.png`.
- `jobs/schedule-{dark,light}.png`: the job card, with two jobs added to the harness (taken before "Open the chat" went to 28 px).
- `panel/agents-{dark,light}.png`: the agent side panel open.
- The Changes view has no screenshot; `agents.browser.test.ts` covers how it works.
- The harness file is deleted.

## Done differently, and why
- The mockup has no Agents or Schedule page, so the plan and audit were the guide.
- A failed job reads in `--bad` (was `--need`): red is the colour for an error. Stopped, needs-you and missed stay `--need`.
- The job form got small tidying too: section title, softer fieldset border, "Add job" no longer full width, 720 px wide.
- The `models-words` test title still says "4 decimals on the board". Rows still do; only the total changed. Title left as is.
