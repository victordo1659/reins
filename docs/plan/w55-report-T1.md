# W55 T1 report: the engine reports each call

## What changed

- `packages/server/src/mods/types.ts`: `EngineHost.onCall?: (c: UsageCall) => void`.
- `packages/server/src/loop/store.ts`: `UsageLine.at?`. It is written with the line, kept on load when it is a whole number above 0, and dropped otherwise (the line is never damaged by it). `appendUnknownSpend(model, at?)`.
- `packages/server/src/loop/engine.ts`: `report(spent, usage, size?)` gives each counted call its own rising time, calls `h.onCall` inside try/catch and returns the time. It runs after all three `charge` sites (turn, compress, lost call), and the time goes on the saved line at all four saves. `sizeOf` works out the chat size for both the live report and the `usage` event. Copied replies get no time and no call.
- `packages/server/test/loop-calls.test.ts`: new.
- `packages/server/test/loop-resume.test.ts`: the pinned usage line gains `at: expect.any(Number)`.

`usage-types.ts` was used as it is.

## Tests

Seen failing before the code: 6 of the 8 in `loop-calls` (three calls in a turn, no usage, dropped call, compress, empty summary, throwing `onCall`), and the pinned line in `loop-resume`.

Guards, passing before and after (2 in `loop-calls`): a file from before this change loads with the same total, and a bad time never makes a line damaged.

After the change:

| File | Result |
|---|---|
| loop-calls | 8 passed |
| loop-resume | 67 passed, 1 skipped |
| loop-compact | 58 passed |
| loop-cost | 8 passed |
| loop-resume-fix | 59 passed |
| p29b-money | 28 passed |
| p29e-money | 9 passed |

Both typechecks and eslint on the changed files passed.

## Differences from the plan

- The function is `report`, not `tell` (the lead fix for the name clash).
- One test beyond the list: an empty summary reports one call, with its time on the usage line.

## For the lead

`no-kind-branch.test.ts` fails (1 test in each of its two projects) until the allow list is synced. I did not edit the list.

- From this task, `loop/store.ts`: two changed lines (`appendUnknownSpend(model: string, at?: number): void;` and the `return` line of `usageFrom`). Their old forms are now stale entries.
- From the committed `usage-types.ts`, not from this task: five new lines (the words `done`, `model` three times, `review`).

The new test file was written with LF line ends. The edited files keep CRLF.
