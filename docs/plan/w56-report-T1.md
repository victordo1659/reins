# W56 T1 report: the two playbooks

## What changed (all in packages/server)

- `src/mods/template-milestone/milestone.reins.md`: the new six steps and five `always` rules, plus the review fixes: work the lead does itself is committed (step 3), each worktree is removed right after its merge (step 4), `.worktrees` is made and excluded before the diff (step 5), "Commit the fixes" and delete `review.diff` (step 6).
- `src/mods/template-build-task/build-task.reins.md` and `mod.json`: the new texts.
- `src/mods/guidance-claude-code/20-playbook.md`: the new text, starting "Find one with reins_find" (review BLOCKING 3).
- `src/mods/guidance-claude-code/30-parallel.md`: the sentence on separate fixes.
- `src/finder.ts`: "Naming one is not using it" in `namesBlock`.
- `src/agent-tools.ts`: `stepsIn` puts the `always` rules in front, `STEPS_MAX = 8000`.

## Tests

Written first. Seen failing before the change:

- `agent-tools-pure`: 2 (the 8,000 cut, the rules in front).
- `template-load`: 3 (the new words, all five rules for each of the two playbooks).
- `templates`: 2 (same five rules and `skill:` names; the commit and cleanup words for BLOCKING 1).
- `finder`: 1 (the names rule).
- `guidance`: 1. It failed on `reins_find`, which was missing before this change too, so the review was right that it was already red.

After the change, one file at a time:

| File | Passed |
|---|---|
| agent-tools-pure | 40 |
| template-load | 3 |
| templates | 18 |
| finder | 65 |
| guidance | 18 |
| session-loader | 43 |
| discovery | 1 |
| skill-save | 24 |
| prompt-size | 3 |
| core no-kind-branch | 15 |

Both typechecks and eslint on the changed `.ts` files pass.

Prompt size: 8,965 (chars/4) with T1 only, under the budget of 9,005.

`no-kind-branch.allow.json`: the guard passes, so there are no lines to add.

## Slow runs on this machine

Several of these files failed at least once on a 10 s limit before passing: a `beforeAll` hook in `agent-tools-pure`, `templates`, `session-loader` and `skill-save`, and the first-turn wait in `discovery`. `discovery` failed four times and passed on the fifth. A temporary copy with a longer wait (since deleted) measured its first turn at 10.8 s against the 10 s wait, and its playbook line and the new rule were there. I did not time it without my change. If it goes red on CI, check that wait first.

## Done differently or not done

- The two `.reins.md` files are LF in the working copy, because the Write tool wrote them that way. Git's autocrlf stores the same blob either way and will make them CRLF at its next checkout.
- The real run (plan section 5) is the lead's and was not done.
- Nothing was committed.
