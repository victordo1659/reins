# W47 T3 report: Ask, and no way around

## Files changed
- `packages/server/src/loop/engine.ts`: a `preTool` answer of `{ ask }` puts a card to a person (`reason`, `human: true`), for any tool.
  Serial path: the card replaces the outside-folder card (one card), and the "judge again" step stays for a request that had its own `ask`.
  Parallel read batch: the ask call is asked in model order before the batch runs; the others still run; a user's no is not a `refusal`.
- `packages/server/src/mods/types.ts`: `EngineHost.preTool` may answer `string | { ask: string } | undefined`.
- `packages/core/src/fake-engine.ts`: `ToolRequest.human?: true`.
- `packages/server/src/drive.ts`: `askTool` passes `human: true` to the question.
- `packages/server/src/session.ts`:
  - `hookMembers` returns `{ ask }` for an ask verdict.
  - `ask()` gives no fence answer and no tool auto-approve to a `human` question.
  - The main engine's `onApprove` sends `r.human` straight to `askTool(io, r)` (plain `io`, so no `agentApprove`, no fence).
  - A subagent's `onApprove` does the same before `kit.approve` (lead fix 2).
  - `hookRun` sets `jobDirty` only when a matched hook has a `command`.
  - A kit's `preTool` is now rules first (a block there wins), then the kit's own list. A rule's ask passes through only if the kit allows the tool.
  - The two one-off helper engines (`askQuiet`, `learnQuiet`) get `...hookMembers()` (lead fix 3). Their `onApprove` still denies, so an ask there is a no.
- `packages/server/src/cli/run.ts`: the terminal path returns `{ ask }` (was a block with words). Comment fixed.
- `packages/core/test/no-kind-branch.allow.json`: the two helper-engine lines changed (`, ...hookMembers()`). The allow-sync helper reported "removed 0, added 0" in this shell, so I edited these two entries by hand.
- Tests: `packages/server/test/session-rule-ask.test.ts` (new, 12), `loop-hooks.test.ts` (+3), `run-cli.test.ts` (+2).

## Tests run
| File | Result |
|---|---|
| session-rule-ask | 12 pass. Run against the original `session.ts`: 10 failed, 2 passed |
| loop-hooks | 13 pass (3 new) |
| run-cli | 15 pass (2 new) |
| session-learn / toy-provider | 21 / 7 pass |
| session-restore-bg / session-mcp / session-review / session-goal | 9 / 21 / 19 / 10 pass |
| guards: core no-*.test.ts, server no-*.test.ts | all pass (no-kind-branch 15 after the allow list fix; it failed before it) |
| app tokens.test.ts | 51 pass |
| tsc root, tsc packages/app | clean |
| eslint on the changed files | clean |

No app code changed, so the full app test run was not done.

## Done differently, and why
- Order: I made the source edits before the tests, not after. I then ran the new session tests on the original `session.ts` to check they fail without the change (10 of 12 fail). For `loop-hooks` I did not repeat that check. Its new tests need the engine change; the old engine treats the `{ ask }` object as a string.
- The "kit" test uses the review kit only. The learn pass takes the same line (`openSubagent`), so one kit path is covered.
- No shell "yes runs it" test in `loop-hooks`: the loop's shell refuses to run in this test setup. The Read case covers yes-runs, and a shell case covers the card words and no.
- `reins run`: `run-cli` already never answered a tool question with `--yes`, and a closed terminal is already a no. So the two CLI tests passed at once. They pin the behaviour; the change that matters is `cli/run.ts` returning `{ ask }`.
- `packages/server/src/mods/README.md:550` still says that in `reins run` an `ask` verdict blocks "because it cannot ask yet". That is now false. The README is T4's file in the plan (T1 edited the hook section), so I did not touch it. T4 or the lead should change that line.
- `engine.ts` `hookWait` is now generic and its return type includes `string` for the internal-error words.
- New test file uses CRLF like the other files.
