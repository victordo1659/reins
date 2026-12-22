# W55 T2 report: the usage table and the report

## What changed

- `packages/server/src/store.ts`
  - New tables `usage_calls` and `usage_files`, and the covering index `usage_calls_read`. An older database gets them when it is opened.
  - `addCalls(rows)`: all rows in one transaction, a known id is left as it is, the day is the local day of `at`. It returns false, and does not throw, when SQLite cannot take the rows (BLOCKING 3). It warns once.
  - `usageSums(from, to)`, `usageFile(conv)`, `putUsageFile(conv, size)`, and the `ponytail:` note about very large ranges.
  - `redactingStore` wraps all four.
- `packages/server/src/usage-report.ts` (new): `report(store, { days, now, labelOf })` and `BadUsageQuestion`.
- `packages/server/test/usage-table.test.ts` (new).

`usage-types.ts` was not changed. It works as committed.

## For T4 and T7

- `addCalls(rows: CallRow[]): boolean`. `true` also when a row was left out because its id or chat holds a key.
- `usageSums` returns `{ sums, unsure }`, one sum for each day, model, who, chat and folder.
- `report` takes `days` as a number. It throws `BadUsageQuestion` (plain words, for a 400) for anything but 7, 30 or 90.
- `putUsageFile` throws `KeyInIdentity` for a name that holds a key, like the other writes.

## Tests

`usage-table.test.ts`: 15 tests, all pass.

- Seen failing first: the file was run before the code existed and failed as a whole (`usage-report.js` not found), so no test ran on its own. All 15 need the new code.
- After the code, one test failed because of a mistake in the test (a helper call had another folder). The test was fixed.

Other files run, all pass: `store.test.ts` 2, `store-full-disk.test.ts` 2, `store-sessions.test.ts` 10, `store-growth.test.ts` 16, `store-auto.test.ts` 9, `parallel-store.test.ts` 3.

`store.test.ts` passed on its first run. Later runs on this busy machine stopped in the 10 s `beforeAll` hook (loading the pack), and a command line `--hookTimeout` did not help. The final run used a temporary config with a longer hook limit (2 passed); the config was then deleted. `store-full-disk.test.ts` hit the same limit twice and passed on a later normal run.

Both typechecks and eslint on the three changed code files: clean.

## Time on 20,000 made-up rows (90 days)

A throwaway test, deleted afterwards. Three runs of six reads each, final code:

| Run | Report, ms |
|---|---|
| 1 | 354 473 421 270 289 331 |
| 2 | 254 252 195 184 185 194 |
| 3 | 43 37 33 29 28 68 |

The spread comes from other load on the machine. **The target of under 200 ms is not shown to hold when the machine is busy.** T8 should measure again.

One insert with the covering index: median 0.9 to 1.7 ms.

## Done differently

- **One more index**, `usage_calls_unsure on usage_calls(day) where sure = 0`. Counting the guessed days by reading the table took 44 to 130 ms of each report; with this index it takes about 0 ms. It holds only old rows with a guessed day, so live inserts do not touch it.
- **One query for the sums**, not four. It is grouped in the order of the covering index, and `usage-report.ts` adds the groups up.
- Following "Lead fixes": no "Show" filter, so `report` takes no `who`, and there is no by-folder list. So the plan's tests for the filter and for an unknown `who` do not exist.
- Rows with no chat are grouped by `who` and carry it (BLOCKING 4). They can be among the top 10. `chatCount` counts real chats only.
- A chat whose calls have different folders shows the first one found, oldest day first.

## Not done

- Nothing was committed. The two new files are saved with LF line ends; git stores LF and checks them out as CRLF here.
