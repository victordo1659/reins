# W49 T8 report: steer from the terminal

## What changed
- `reins ask` with a terminal: a line typed while the AI works is sent as a steer (`POST /api/sessions/:id/card` with `kind: 'steer'`, the path the app uses). It prints "Sent." or the error. Ctrl-C once stops the turn, twice exits (already so; unchanged).
- `cli-terminal.ts`: new `steerFrom(c, send)`. No terminal: stdin is never read. While a question is open, `askLine` owns the line (a counter per stream), and after its reader closes the stream is resumed for the steer reader. Text already waiting when the job starts (first 100 ms: a pipe, or answers typed ahead) is kept for the questions, not sent as a steer.
- `cli/ask.ts`: starts `steerFrom` after the message is sent; stops it when the job ends.

## Files changed
- packages/server/src/cli-terminal.ts
- packages/server/src/cli/ask.ts
- packages/server/test/cli-steer.test.ts (new)
- docs/plan/w49-report-T8.md

## Tests run
- cli-steer.test.ts: 3 passed. Before the change, 2 of 3 failed (the third, "no terminal", passes either way). One first run also failed on my own test reading the wrong field (`card`, not `text`); fixed.
- cli-ask.test.ts 20/20, cli-ask-slash 3/3, cli-ask-review 15/15 (as `cli-ask-review`), cli-ask-run 5/5 (one test, "one Ctrl-C during the follow", failed once under load with no terminal involved, and passed alone).
- no-*.test.ts in core (no-kind-branch 30, no-style-literal 10) and server (no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3): all pass. No allow.json change needed.
- tsc `-p .` clean. eslint on the changed files clean. App code not touched, so `-p packages/app`, tokens.test.ts and the app tests were not run.

## Done differently
- `cli/run.ts` is not changed: `reins run` already sends a typed line as a steer (`/now`, `/stop` too) and Ctrl-C once sends the stop card, twice kills the run. Nothing to add.
- The 100 ms rule: without it a steer reader would take an answer typed ahead (`y` before the question) and the question would never see it. This broke 3 existing tests until I added it.
