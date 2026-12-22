# W55 T8 report: proof in the browser

## What changed

One new file, `packages/server/test/usage.browser.test.ts`. No product code changed. Headless Chromium, the built app, a real server with a fake model, temp homes.

## Tests

`usage.browser.test.ts`: 2 of 2 pass, three times in a row.

| Test | What it proves |
|---|---|
| The page | A home with 131 chats (11 scheduled), 119 files of about 4.65 MB (largest 1.5 MB) and 822 calls, no line with a time. Opened during the backfill: "Still counting older chats: 40 of 119", then 822 with no click. Totals in under 300 ms. 7, 30 and 90 days give different numbers and 7, 30 and 90 columns. Tab reaches all 14 controls and Enter opens the graph's table. A 500 gives the words and **Try again**, which works. A chat row opens that chat. No page errors. |
| The bar | With the second call held: "$0.010 so far" and "at least 5% full". The same after a reload. After the turn: "$0.030". |

Milliseconds from the click to the totals (the test takes the median of 5):

| Run | All 5 | Median |
|---|---|---|
| 1 | 28, 32, 37, 53, 44 | 37 |
| 2 | 36, 61, 47, 70, 40 | 47 |
| 3 | 28, 58, 71, 38, 31 | 38 |

**Seen failing first: none as a test of missing work.** T1 to T7 were already in, so both tests are guards. The only failure was in my own made-up data (file names under 8 characters, which the backfill does not take).

Both typechecks and eslint on the new file pass. `npm run build` ran before the tests. No other test file was run, since none was touched.

## How it is done

- The backfill is held by pausing the opening of the 41st conversation file, so the "Still counting" state does not depend on timing.
- The held second call is held by the first call's permission question, not by a timer.
- The 500 comes from the real server: the store's `usageSums` is made to throw.
- "About 4.65 MB" is made of padded text. The times come from tool call rows in each chat's log.

## Shots, for the lead

In `spike/tmp/w55-T8/` (not committed): `usage-light-1440.png`, `usage-light-900.png`, `usage-dark-1440.png`, `usage-dark-900.png`. I looked at light wide and dark at 900: nothing is cut off, and at 900 the "Chats" total wraps to a second line. The pressed range button is faint in light.

## Not done

- Comparing the real 90-day total with section 0.1 is the lead's, through `GET /api/usage` or a headless page. I did not touch the owner's home.
- The new files have LF line ends (the Write tool writes LF). Nothing is committed.
