# W55 T5 report: the Usage page

## What changed

All paths are under `packages/app/src`.

| File | Change |
|---|---|
| `UsagePage.tsx` (new) | The page (`UsagePage`), its drawing with no hooks (`UsageView`), and the reader (`makeLoader`): drops a late answer, reads again every 2 s only while older chats are counted, keeps the numbers when a read fails |
| `usageReport.ts` (new) | Pure sums, the axis, the columns, the words |
| `PageParts.tsx` (new) | `Page`, `Section`, `Card` |
| `usage-page.css` (new) | Totals, tables, columns, legend. Colours, sizes and spacing from the tokens |
| `App.tsx` | The import and the `side === 'usage'` branch |
| `Activity.tsx`, `viewHash.ts`, `commandBar.ts`, `icons.tsx` | `usage` added; a new `chart` icon |

`usage-types.ts` is used as committed. It worked as it is.

## Tests

| File in `packages/app/test` | Result | Seen failing first |
|---|---|---|
| `usageReport.test.ts` (new) | 13 pass | The whole file: `usageReport.js` did not exist |
| `usagePage.test.ts` (new) | 13 pass | The whole file: `UsagePage.js` did not exist |
| `commandBar.test.ts` | 15 pass | 1 (the Views list now has Usage) |
| `viewHash.test.ts` | 16 pass | 1 (new: `v=usage` is read) |
| `plainWords.test.ts` | 15 pass | guard |
| `tokens.test.ts` | 51 pass | guard |
| `core/test/no-style-literal.test.ts` | pass (10 over two projects) | guard |
| `core/test/no-kind-branch.test.ts` | **fails**, see below | not applicable |

For the two new files the first failure was the missing module, so no single assertion in them was seen failing on its own.

Also clean: `tsc --noEmit -p .`, `tsc --noEmit -p packages/app`, eslint on the changed files, `npm run build`.

## For the lead: `no-kind-branch.allow.json`

`no-kind-branch.test.ts` fails on 9 new lines that use a plain word (`now`, `model`, `done`, `review`). I did not edit the list.

- `packages/app/src/UsagePage.tsx`: the `ViewProps` interface line and the `function Numbers(...)` line (`now`).
- `packages/app/src/usageReport.ts`: the `noteLines` line (`now`) and the `byModel` line (`model`).
- `packages/server/src/usage-types.ts` (committed before this task): 5 lines (`done`, `model` three times, `review`).

## Done differently or not done

- Left out, as the lead fixes say: the by-folder table, the "Show" filter, the Tokens / Cost switch and "Check prices now". So the page asks `/api/usage?days=N` with no `who`, and the graph shows tokens only. The tooltip and the table carry the cost.
- `UsagePage.tsx` also imports `schedule-page.css`, because the page frame uses its classes.
- While older chats are counted and no call is in yet, the page shows the "Still counting" line and not "No model calls".
- A change of days shows "Loading…" until the new numbers arrive, so numbers of one range never stand under another.
- Token figures also say "At least" or "Not known" when calls did not report tokens (section 1, "Unknown").
- The tests have no DOM. The clicks (open a chat, Try again, the range buttons) are tested by calling the handlers in the element tree.
- The page was not looked at in a browser. `GET /api/usage` comes with T7, and the shots come with T8.
- The new files have LF line ends (edited files kept CRLF). `core.autocrlf` is on, so git stores both the same way.
- As the plan says: `schedule` is still missing from `viewHash.ts`, so a reload of that page loses its place. Not changed.
