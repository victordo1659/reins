# W47 T6 report: a draft rule from a correction

## Files changed
- `packages/server/src/session.ts`: the learn note row in `callMemory` (the line the plan calls `:2740` is now the `log('note', ...)` line in the per-change loop) adds `rule: c.text, scope: c.target` when the op is not `remove`. It uses the redacted `safe[i]` text, so a key never reaches the row (review item "remove ops").
- `packages/app/src/LearnLine.tsx`: **Make it a rule** button, inline draft (words in an editable box, the check shown), **Save as rule** and **Save and block** (only when the check came back), **Cancel**. It uses `post('/api/rules/suggest')`, then `post('/api/rules')`. Scope `project` sets `folder` to the chat's folder, and `user` sets no folder (All folders). "Saved." comes from `useSaved` (settings/Section.tsx), shown as a status line. Errors go to `say`. No CSS was added: it reuses `hint`, `muted` and `sk-btns`.
- `packages/server/test/session-learn-log.test.ts`: the harness gets a `learn` option and scripted replies, plus 2 new tests.
- `packages/server/test/learn-rule-draft.browser.test.ts`: new, 3 tests.
- `docs/plan/w47-report-T6.md`: this file.

## Tests run
- `session-learn-log.test.ts`: 11 passed. The 2 new tests failed before the `session.ts` change. The skill-lesson test passed both before and after, because it only asserts that a skill lesson has no `rule` or `scope`.
- `learn-rule-draft.browser.test.ts` (after `npm run build`, `--pool=threads`): 3 passed. I did not run it before the `LearnLine` change, so it was not seen to fail first.
- Guards: `packages/core/test/no-*.test.ts` and `packages/server/test/no-*.test.ts`: all pass (no-kind-branch 15, no-style-literal 10, no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3). I ran no-kind-branch twice, once under each project, so it shows two counts (30 and 15). No allow-list change was needed.
- `packages/app/test/tokens.test.ts`: 51 passed.
- All app tests (`packages/app/test`): 139 files, 1736 tests passed.
- `tsc --noEmit` for `.` and `packages/app`: clean. eslint on the 4 changed files: clean.

## Done differently, and why
- **Plan line number.** The plan says `session.ts:2740`. That is the `memory` row. The row `LearnLine` reads is the learn `note` row in the loop below it, so the change went there.
- **Removed rules.** A removed rule gets no `rule` or `scope` (it has no words), so it has no button.
- **Session test harness.** A learn pass needs an owner message that shares words with the rule text. It needs no classify call when the message has a rule phrase ("from now on ..."). A skill create needs two moments, so the skill test uses two corrections.
- **Prompt-only rule.** A prompt-only rule is saved as `do: 'block'` with no check. `do` is only `block` or `ask`, and the rules route accepts that.
- **Backtick example.** The plan's example words (`Run \`npx vitest run\` before you finish.`) would block the command the rule tells the agent to run if saved with **Save and block**. I followed the plan as written.
- **Shared file.** `session.ts` is shared with T3 (a different wave), and I touched only the one line.
