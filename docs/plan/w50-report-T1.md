# W50 T1 report: server marks, Stop, no empty review note

## What changed

packages/server/src/session.ts
- `ask`: the auto-approve yes is logged `{ questionId, answer: 'y', by: 'auto' }`. A `human` request still waits.
- `plainTurn`: a turn is stopped when `stopping || intent?.kind === 'stop'`. A stopped turn logs one `turn_ended` with `stopped: true`, on the normal path and in the catch (where it replaces `turn_failed`). It does not call `reviewSoon()`. A failure that is not a stop still logs `turn_failed`.
- Lead fix B3: the turn's own cost rows carry `by: 'cost'` (the fallback carry-over row, the throw row, the handOver row, the failed-compaction row, the helpers row). The reply's own `turn_ended` has no `by`.
- Review and learn cost rows carry `by: 'review'` and `by: 'learn'`.
- Review: no note when nothing was saved and (the answer is "nothing to save" or saving is allowed). "Not saved, because saving needs your yes", "saved ...", "stored ..." and "could not review" stay.
- The restore point note (run and plain) has `wait: true`.

packages/server/src/mods/discord/outbound.ts (lead fix 8): a `turn_ended` with `stopped: true` reacts "failed", not "succeeded". There is no "stopped" emoji, so I used the existing failed one, which the stop card already sets first.

## Tests (all run one file at a time, forks)

| File | Result |
|---|---|
| session-review | 23 passed (new: no note + `by: 'review'`; Stop with interrupt resolving; Stop with interrupt rejecting with `paid: {cost: 0.01}`; a real failure still `turn_failed`). Lines 82 and 276 updated. |
| session-approve | 8 passed (auto row has `by: 'auto'`; a human request with auto-approve on stays open, no answer row) |
| session-points | 27 passed (restore note has `wait: true`) |
| session | 145 passed (line 97 now expects `by: 'auto'`) |
| exit | 10 passed (line 66 now expects `by: 'auto'`) |
| discord-outbound | 27 passed |

Before the code change the new cases failed as expected (5 in session-review, 1 in approve, 1 in points). tsc for `.` and `packages/app`: clean. eslint on the changed files: clean. CRLF kept.

## Done differently / not done

- Stop test uses session-review's own fake with a gate, because test-engine's `reject` fires at the start of a turn and cannot model a throw after Stop.
- The stopped row in the catch has `text: ''` and no cost: the paid cost is already in the `by: 'cost'` row logged before the throw (and the compaction/helper rows after it).
- `exit.test.ts` also needed the `by: 'auto'` update. It was not in the plan's list.
- Not done, not in T1's files: lead fix B2 (`callId` on the tool question in drive.ts `askTool`, and `Question.callId`). It belongs with T2's pairing; someone must add it.
- The allow list (`no-kind-branch.allow.json`) is untouched. Lead: run `allow-sync.py`. The new kind branch is `intent?.kind === 'stop'` in `plainTurn`; the review note line moved by one (an added `return` before it) and several `turn_ended` lines changed.
- I could not open E:/bench/w50/shot*.png (permission not granted); T1 is server-only and does not need them.
