# W30 O2: the two open code items

## 1. Cost line on every end of `reins ask`
- `cli-terminal.ts` `watch`: the cost line now prints in `finish` for every end, not only the idle end. It reads "Cost: $x" after a clean end and "Cost so far: $x" after a failed end (turn_failed) or a stopped end (Ctrl-C, abort).
- `ask.ts` was not touched. Its `finally` already aborts the watch signal, so an error that ends `ask` (engine failure, a failed call, a thrown error) now reaches the cost line before `cli.ts` prints `reins: <message>` and exits 1.
- Nothing is printed when nothing was spent. An unknown spend still says "at least".
- Tests (`cli-ask.test.ts`): a failed turn after spend says "Cost so far"; a clean end still says "Cost:" with no "so far"; an abort after spend says "Cost so far".
- Red check (HEAD's `cli-terminal.ts` put back): both new tests went red. Restored.
- Not tested: a full `main` run that spends and then throws. I tested at the `watch` level with fake rows, which is the one place the line is printed.
- Side effect: `reins parallel` also prints "Cost so far" lines when its watch is aborted at the end. Its tests still pass.

## 2. Clear point keeps room for the max output
- `compact.ts`: `clearPoint(setting, window, maxOutput?)` is now min(setting, 75% of window, window - maxOutput - 2,000). A new constant `CLEAR_OUTPUT_MARGIN` holds the 2,000.
- A max output that is unknown keeps today's rule. A max output that leaves no room (as big as the window) is skipped, because a point of 0 would mean "off".
- `engine.ts`: the call passes `info?.maxOutput`, the same figure the request sends.
- Test (`loop-clear.test.ts`, the pure table): 200k window with 64k max output gives 134,000; 1M window with 64k gives 150,000; max output unknown gives 150,000; setting 0 stays 0; max output as big as the window gives 75,000 for a 100k window.
- Red check (HEAD's `compact.ts` put back): the table test went red. Restored.
- Not tested: an engine run that shows the new point on the wire. The engine call is covered by tsc only.

## Checks
- `loop-clear.test.ts` and `cli-ask.test.ts`: 54 passed, 2 skipped.
- `cli-media.test.ts` and `cli-parallel.test.ts`: all passed except one parallel test, which failed once with "fetch failed" after about 30s in a slow group. It passes alone (35s). It looks like a timeout, not this change.
- tsc: clean. eslint on the 5 changed files: clean.
- Files changed: `cli-terminal.ts`, `loop/compact.ts`, `loop/engine.ts`, `cli-ask.test.ts`, `loop-clear.test.ts`, and this report.
