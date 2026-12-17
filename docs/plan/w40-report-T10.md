# W40 T10 report: when the learn pass runs

## Changed (`packages/server/src/session.ts`)
- `reviewSoon` (:2280) and `inSlot` (:2292): the pass runs in the review slot, after the review or alone when no review is due.
- `learnIfDue` (:2529): due on a free signal or 10 waiting rows. Else `armLearn` (:2544), a 5 minute unref'd timer (`SessionDeps.learnIdleMs`, :113, tests only).
- The timer is cleared at each new turn (:1524), on close and on server stop.
- `runLearn`: moves `learnMark` once it has a model and room. Over 50 waiting rows, it stops at the 50th and leaves the rest.
- `callSkill` (:2659): a `by: review` create or playbook that copies a home skill is refused.
- `passRoom` was already called inside the pass (T9).

## Tests
- `session-learn-when.test.ts` (new): 14 pass. Before the change 10 were red; the 3 guards and `learn.dayMax` passed already.
- `tsc --noEmit -p .` (there is no tsconfig in packages/server) and eslint on my files: clean.

## Left for the lead
- **`session-learn.test.ts` (T9) now has 1 red of 20:** "a rule phrase needs no classify call". It assumes nothing runs until `learnNow`, but a rule phrase now starts a pass at the turn's end. I did not edit it (not my file). Fix: add `s.reviewHold();` after `openSession` in its `setup`. A temporary copy with that line passed 20 of 20 (copy deleted).
- `session-review`, `session-learn-log`, `learned-routes` and the server tests were not run.

## Differences and limits
- While `learn.on` is off, the mark still moves, so words written then are not read when it is turned on again.
- A `reins ask` chat (review held) gets no pass at a turn's end. Its pass starts when ask asks for the review, so ask then waits for it, and prints its review line even if only the pass runs.
- A review that comes due while a pass runs waits for the next turn's end.
