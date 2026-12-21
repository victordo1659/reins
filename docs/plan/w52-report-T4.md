# W52 T4 report: the review may also start inside a long turn

## What changed

- `packages/server/src/session.ts`
  - `onLive` (chat engine): after the log row, `if (e.type === 'tool_result' && !run && !reviewHold) reviewSoon(true)`.
  - `reviewSoon(mid = false)`: with `mid` it starts only a due review. It never starts the learn pass, and the learn pass does not follow a mid-turn review. `reviewNow` (server.ts:294) still calls it with no argument, so it behaves as before.
  - `runReview(due, mid = false)` passes `mid` to `reviewPrompt`.
- `packages/server/src/review.ts`: `reviewPrompt` takes optional `mid`. When set, the first sentence is "You are a background reviewer. The chat below is still in a long turn; review what it has done so far." The rest is unchanged. The turn-end words are the same as before.
- `packages/server/test/session-review.test.ts`: new describe "W52 T4" with 5 tests.
- `review-lessons.test.ts` does not pin the first sentence past "background reviewer", so it was not edited.

## Tests

Written first. Before the change, 3 of the 5 failed (mid-turn start, same-turn equality, no-second-review). The other two (playbook run, reviewHold) pass both before and after, since they check that nothing starts.

After the change:

| File | Result |
|---|---|
| session-review.test.ts | 28 passed (23 old, 5 new) |
| review-lessons.test.ts | 5 passed |
| cli-ask-review.test.ts | 3 passed, no change needed |
| session-rule-ask.test.ts | 12 passed, no change needed |

`tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the three changed files: clean. CRLF kept in all three.

The 5 new tests:
1. `reviewEvery` 2, one turn with 3 calls: the review request starts with the mid-turn sentence and arrives before that turn's own `turn_ended`.
2. The same inside a playbook run: no review request.
3. The turn's own messages and replies are equal with the review on and off.
4. With `reviewHold`: no review mid-turn.
5. At the turn end after a mid-turn review no second one starts. One more call is not enough, two are.

## Done differently or worth knowing

- The comment at the `onLive` call says what the lead's review item 6 asked for: each tool result reads the log since the mark, and once the turn has loaded a skill or playbook, `reviewDue` goes through `hardIn`, `skillItem` and `resolve(findCtx())`, which lists playbook files from disk. I did not point `skillItem` at the T3 list; T3 owns that item list. If it shows in a trace, T3's list or a call counter fixes it.
- Review item 7: a mid-turn review runs on its own engine and its own `loaded` set, so it does not touch the running turn's messages. It can still patch a skill file (`reins_skill`) that the running turn has loaded. The comment says so.
- The tests fire mid-turn results by calling `made[0].onLive({ type: 'tool_result', ... })` from the fake turn, since the fake engine in this file emits no live events.
- No change to `packages/core/test/no-kind-branch.allow.json`. Nothing committed.
