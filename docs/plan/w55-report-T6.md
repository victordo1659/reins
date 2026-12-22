# W55 T6 report: live figures in the status bar

## What changed (packages/app)

- `src/live.ts` (new): holds the last `call` figure of each chat; `listenLive(es)` empties the map and adds the listener; `liveOf(rows, live)` drops the cost when a newer `turn_ended` (not by review or learn) or `turn_failed` row has replaced it, and the size when a newer `usage` or `compacted` row without a `step` has.
- `src/api.ts`: `stream()` goes through `listenLive`.
- `src/StatusBar.tsx`: while the chat is busy, a live size is shown as "at least N% full" and the live cost is passed on. The shown model still comes from the saved rows.
- `src/shell.ts`: `statusItems` takes `extra.live`; busy with a live cost says "$1.24 so far".
- `App.tsx` is not touched. `usage-types.ts` is used as it is.

## Tests

| File | Result | Seen failing first |
|---|---|---|
| `test/live.test.ts` (new) | 10 pass | All 10, but only as one load error: `src/live.ts` did not exist yet, so no single assertion was seen failing |
| `test/shell.test.ts` | 11 pass (1 new) | The new one, on its assertion |
| `test/usage.test.ts` | 31 pass | guard |
| `test/elapsed.test.ts` (uses `statusItems`) | 3 pass | guard |

Some of the new cases are guards in what they check (an idle chat ignores a figure left behind; words with no live figure stay as they were, pinned by the older shell tests).

Both typechecks and eslint on the changed files pass. No build and no browser test: T6 names none (T8 does the browser proof).

## Done differently

- **The `call` event is applied 16 ms late.** App holds saved rows for 16 ms, so a figure applied at once could be ahead of the rows sent before it and make the total dip for a moment (review, blocking 2). The same wait keeps the order. A wait still pending when a new stream starts is dropped.
- **The second message of a chat** (review, blocking 2) is tested on the app side: a figure left from the first reply shows nothing, and the bar says "$1.24 + this reply". The server side of that fix is T7's.
- A chat already marked "cost not known" stays worded that way with a live figure added, not "so far".
- The plan's "$0.01 so far" reads "$0.010 so far", as the review says.

## Not done

- The two new files (`src/live.ts`, `test/live.test.ts`) have LF line ends: the Write tool wrote them so, and I did not rewrite them through PowerShell. The edited files kept CRLF. `core.autocrlf` is true here, so git stores both the same way.
- Nothing is live until T7 sends the `call` event.
