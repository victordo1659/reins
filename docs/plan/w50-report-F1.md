# W50 F1 report: final review fixes

Nothing is committed. Lead: add allow-list entries for the new branches (listed at the end).

## Before and after, per item

| Item | Before | After |
|---|---|---|
| B1 review rows | Rows with `step: 'review'` were drawn in the chat, "Nothing to save." included | `feed.ts` `place`: `if (!s && data(row).step === 'review') return;`. Rows stay in the log. Feed test: message, reply, review rows gives no loose rows and no new turn; also with the next message first. Browser Test A seeds review rows and checks "nothing to save" is not in the feed |
| B2 composer at 520 px | 196 px tall (idle and busy) | `.cchip.pick input { width: auto; field-sizing: content; min-width: 6ch; max-width: 16em }` was not enough (still 196 px: the column is about 210 px, so three footer rows are the minimum). Added a container query on `.composer` (max 260 px): smaller padding, 44 px box, 24 px chips, 28 px send. Now 108 px idle and 132 px busy. Test B asserts both are at most 140 px |
| B3 Stop chip | `card_queued` of kind `stop` drew an empty "Stop" chip | `feed.ts` `card_queued` returns `x.kind === 'stop'`. Feed test, Test A (seeded stop card) and Test B check no "Stop" chip in the feed |
| B4 cut call shows red "failed" | Cut calls got `error: true` only | The cut call's result is logged by `stubUnanswered` (`engine.ts:297`), not by `settle`. It now takes the turn's abort signal and adds `stopped: true` when it has fired (all abort callers and the catch pass `signal`; the budget and call-limit stops do not, so they stay "failed"). I also added the same flag in `settle` (`signal.aborted`), which is a guard for a call that finishes in error as the abort fires. `Call.stopped` in `state.ts`, the row reads "stopped · 2.3 s" in the normal grey with no red bar (`rows/engine.tsx`). Added `stopped?: true` to the `tool_result` type in `core/fake-engine.ts`. Tests: loop-tools interrupt test expects `stopped: true`; state test (stopped vs failed); Test A seeds a stopped call and checks `data-state="stopped"`, no red border, and "failed" appears once only; Test B checks no "failed" after Stop |
| N1 broken comments | Control characters in `feed.ts` 232, 250 and 253, and a bad "Â·" in `chat.css` 125 | 253 (tab) and `chat.css` 125 are fixed. **232 and 250 are not fixed**: they hold a backspace character that my edit tool cannot match, and I may not write files through PowerShell. They are comments only. Lead: retype them (232: "a row with `by` is a cost row ... (`by: 'cost'`) ..."; 250: "has no `by`") |
| N2 `turn_ended` clears the queue | Every `turn_ended`, review and learn cost rows too | `if (x.by === undefined) n.queue = [];`. State test: a review or learn cost row keeps the open call |
| N3 Discord cost rows | A `turn_ended` with `by` reacted "succeeded" and reset the reply-text flag | Both places skip rows with `by` (`outbound.ts`). Test: two cost rows give no check-mark reaction |
| N4 dead branch | `nothing \|\| canSave ? 'nothing to save.'` | Removed. The words are gone from `session.ts`. session-review passes |
| N5 Stop with nothing running | `route` dropped a Stop silently when no plain turn was open | It logs a note "Nothing was running." **No test**: `card()` already answers 409 when idle, and when busy a plain turn is open at once (`plainActive` is set in the same tick), so I could not reach this branch from a session test. It is a guard for an odd state. Say if you prefer I remove it |
| N6 narrow rows | The person's answer ("you allowed it") shrank first | `.tool .sx-plain` shrinks first (`flex: 1 100 auto`), `.sx-asked` `flex: 0 1 auto`. Visible in `after-feed-narrow.png`: "you allowe…" still cut at 520 px with the sidebar open, but the tool name no longer wins. Cosmetic |
| N7 Test B after Stop | Sampling stopped at the Stop click | After Stop, until a turn head says "stopped", every sample must still show exactly one working line. Passes |

## Tests run (one file at a time)

- feed (50), state (29), session (145), session-review (23), discord-outbound (28), loop-tools (83), chat-look.browser (2), send-indicator.browser (1): pass.
- live.browser: **flaky, not clearly mine**. Runs failed at two different places (line 323 `.sx-nowbar` still "waiting for you", and line 153 a 15 s `getAttribute` timeout) and passed twice. I saw a failure and a pass both with and without my state.ts change. I could not run a baseline (the stash command was denied), so I cannot say whether it was already flaky.
- `npm run typecheck` (both) and eslint on all changed files: clean.
- Fail-first: I wrote the code and the tests in the same pass, and did not run the tests before the code. The browser test did fail on B2 at 196 px with only the CSS line from the review, and passed after the container query.

## Screenshots (all five `after-*.png` opened)

- `after-feed.png` (900 px): no Stop chip, no review rows, no "Nothing to save.", the cut WebFetch call reads grey "stopped · 0.6 s", only PowerShell is red. The Memory row is the seeded memory row, kept on purpose. No broken characters.
- `after-feed-narrow.png`: same; composer short (3 rows); placeholder fully readable. First pass had a clipped placeholder at 36 px, fixed by 44 px.
- `after-start.png`, `after-running.png`: composer short, "Running" line once, no leftover chips.
- `after-stopped.png`: "stopped · 3 s", the cut call "stopped · 2.6 s" in grey with no red bar. Its name is squeezed to "Run …" at this width, because the status text is wide; cosmetic.

## Allow list for the lead (`no-kind-branch.allow.json`)

- `feed.ts` `place`: `step === 'review'` (B1)
- `feed.ts` `card_queued`: `x.kind === 'stop'` (B3)
- `state.ts` `turn_ended`: `x.by === undefined`; `x.stopped === true` in the tool result fold
- `outbound.ts`: two `d.by` checks
- `rows/engine.tsx`: `call.stopped`
- T3's earlier ones: `feed.ts` step rule, `FeedView.tsx` `check_started`
