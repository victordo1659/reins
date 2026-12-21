# W50 T2 report: app feed shaping

## What changed
- `feed.ts`
  - New `question` role. A tool question with an answer is no card.
    - Automatic yes (`by` set, answer `y`): no row.
    - Automatic answer that is not a yes (fence no): the card stays.
    - Person's answer: a mark in `Feed.asked` (call row seq to raw answer). The question row is consumed.
    - A person's answer with no call in the knot stays the done card.
  - Old logs: a `y` with no `by` and the same `ts` as its question counts as automatic (lead fix 1).
  - Pairing uses `question.callId` (B2). With no `callId` it takes the newest call of the knot (`ponytail:` comment in the code).
  - `turn_ended` with a `by` string never opens or closes a turn (B3, B4). `by: 'cost'` adds its cost to the open turn. Any other `by` (review, learn) is dropped.
  - `turn_ended {stopped: true}` closes the turn as `stopped`.
  - One helper `sentMessage` (newest user message with only loose rows after it). `openPlain` (B1) and `pending` both use it.
  - `workingNow` gives `{ state: 'thinking', specific: 'Taking a restore point', since }` when the newest drawable-or-wait row is a `note {wait: true}`.
  - `toolRuns`, `toolGroupWords` and `isTool` are deleted.
  - `Feed.asked` is new.
- `rows/hidden.ts`: a note with `wait: true` does not draw.
- `state.ts`: `Call.failed`, set from `tool_result.error === true`.
- `questions.ts`: exports `answerWords`. `QuestionCard.tsx` imports it (same words).
- `server/src/drive.ts`: `Question.callId`. `askTool` adds `callId: req.id` when the request has an id (B2). `ToolRequest.id` already exists in core and the engine sets it.
- `FeedView.tsx`: only the fold is gone, so the app still compiles (`Beads` maps rows to `Bead`, the `toolRuns` and `toolGroupWords` imports are removed). T3 owns the rest of the file.
- Tests
  - `feed.test.ts`: the `toolRuns` block is replaced by 12 W50 cases.
  - `plainWords.test.ts`: the 4 `toolGroupWords` cases are deleted.
  - `drive.test.ts`: one callId case.
  - `find.test.ts`: one line, because `Feed.asked` is now required.

## Tests
- Tests first. The first run of `feed.test.ts` had 12 failed and 35 passed. After the code it has 47 passed.
- Each file run alone with `--pool=forks --maxWorkers=1`:

| File | Passed |
|---|---|
| feed.test.ts | 47 |
| feedThinking.test.ts | 5 |
| plainWords.test.ts | 15 |
| registry.test.ts | 21 |
| drive.test.ts | 40 (incl. the new callId case) |
| find.test.ts | 3 |
| answers.test.ts | 2 |
| seams.test.ts | 11 |

- `tsc --noEmit -p .`: clean.
- `tsc --noEmit -p packages/app`: clean.
- eslint on `packages/app/src`, `drive.ts` and the changed tests: clean.

## Before and after
- The "before" for this task is only the 12 failing new cases. The screen numbers belong to T5 and T3.

## Done differently, and for the lead
- I could not open `E:/bench/w50/shot*.png`: reading that folder was refused. T2 is pure feed logic, so nothing in it depends on the shots.
- The plan's tests for "several calls, then answers" and the old-log rule are in `feed.test.ts` (B2, NB1). B1, B3 and B4 are also covered there.
- `FeedView.tsx` was touched (the minimal fold removal above). Expect a trivial merge with T3.
- The allow list is not touched. `x.kind === 'tool'` in the new `question` role and `x.stopped === true` are new kind branches. Run `allow-sync.py` at merge.
- The server test for `callId` is in `drive.test.ts`. The T1 builder should not need to change anything for it.
- Nothing is committed.
