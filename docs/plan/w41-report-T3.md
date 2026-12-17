# W41 T3 report: Memory

## Changed
- `packages/app/src/memory-page.css`: all on tokens, marker removed. Page frame (880 max, left), one-row gate card with a dot, note list and open note as cards, selected row is `--sel` with no blue bar, kind in `--t3`, ledger card, Learning card.
- `packages/app/src/MemoryPage.tsx:210`: the lead line sits under the heading, folder dropdown at the right. `Search notes...` is now `Search notes`.
- `packages/app/src/LearnedList.tsx`: `memp-*` classes, one `ul.memp-ledger` with an `li` per change, the "sections above" line removed, `memory-settings.css` import removed. Learning is `fieldset.memp-learning` with its `legend` and a card.
- Fixed on the way: when the page was tall, the note list was squeezed to nothing and sections overlapped, so a mouse click on a note was blocked (seen in the before shot). `.memp > * { flex-shrink: 0 }` fixes it.

## Test edits (`packages/app/test/learned.test.ts`)
- `'Jan 02 09:30  a rule in About you: "Use pnpm."'` -> the time and the what, both inside the first `li`. Still "a row shows when and what".
- `'Memory changes made elsewhere are in the sections above.'` expected -> `not.toContain`. The line was removed on purpose.

## Tests
- Token test: 35 passed. `learned.test.ts`: 13 passed.
- All app tests: 130 files, 1607 passed.
- Browser, one file at a time after `npm run build`, all passed: memory-page 1, tidy 1, growth-chat 1, memory-settings 1, start-panel 5, settings 2, front-door 3.
- `tsc` (root and `packages/app`) and eslint on changed files: clean.
- I did not run the new test edits against the old code to see them go red.

## Screenshots
- `spike/tmp/w41-shots/T3/before/` and `.../after/`: `memory-{dark,light}.png`, `memory-full-{dark,light}.png`.
- `memory-full` is an extra screen I added to the harness with faked API answers, to show notes, an open note, the ledger and Learning. The harness is deleted.

## Different from the plan or mockup
- No subtitle beside "What Reins learned" (the mockup has one; the plan adds no new words).
- Learning keeps a checkbox, not the mockup's switch: the plan says the checkbox stays.
- Ledger rows show the server's `what` text as is, with no muted "Skill fix ·" kind prefix.
- The lead line moved into the head block, so it now comes before the folder dropdown in the tree. The dropdown's keyboard order is unchanged.

## Left
- The rail, status bar and buttons in the shots are other tasks' work.
