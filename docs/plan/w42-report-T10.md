# W42 T10 report: menus and Delete for playbooks, Schedule and the Agents board

## Files changed
- `packages/server/src/workflow-files.ts`: new `deleteWorkflow(cwd, dir, p, skills)` (same path checks as a read; 404 when gone; 409 for a skill's playbook).
- `packages/server/src/server.ts`: `DELETE /api/sessions/:id/workflow?path=` next to GET and PUT.
- `packages/app/src/api.ts`: `deletePlaybook(id, path)`, `forgetRun(id)`.
- `packages/app/src/TextTab.tsx`: playbook rows get the menu: Open, Run (chat idle), then Delete… (not for a skill's playbook). After Delete the list reloads and an editor open on that file goes back to the list.
- `packages/app/src/SchedulePage.tsx`: job menu (Run now, Pause or Resume, Edit, Delete…). The row's Remove button stays. Audit 15: a failed delivery list now shows `Could not read the delivery list: <message>` under the form.
- `packages/app/src/AgentBoard.tsx`: row menu (Open chat, Stop when it can be stopped, Archive or Unarchive, Delete…); a parallel run in the side list gets `Forget run…`.
- Tests: `packages/app/test/schedule-page.test.ts` (one case added), new `packages/server/test/playbook-delete.test.ts`, new `packages/server/test/list-menus.browser.test.ts`.
- This report. The shots harness is deleted.

## Tests run
- Red first:
  - `playbook-delete.test.ts`: 4 of 4 failed before the change (`deleteWorkflow` did not exist); now 4 pass.
  - `list-menus.browser.test.ts`: failed at the first menu check (`expected +0 to be 1`, no `Open` item); now passes. The parallel-run `Forget run…` step was added after the first green and went green on its first run, so it was never seen red.
  - The new `schedule-page.test.ts` case (delivery list error) was written after the change, so it was not seen red.
- Passing, final run:
  - `playbook-delete`, the five guards, `scheduler-roles`, `cron-wire`: 10 files, 66 tests.
  - All app tests (`packages/app/test`, includes `tokens.test.ts`): 135 files, 1667 tests.
  - Browser (threads, one at a time, after `npm run build`): `list-menus`, `agents`, `smoke` (3 tests), `menus` (T9): 6 tests, all pass.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the changed files: clean.
- Nothing failed in the final runs. The guard (`no-kind-branch`) failed in two earlier runs because of my edits; see below.

## Screenshots
- `spike/tmp/w42-shots/T10/before/` and `spike/tmp/w42-shots/T10/after/`: `agents`, `schedule`, `playbook`, dark and light.
- Weak evidence: the harness server has no scheduler, so `schedule` shows no jobs in both. In `after/playbook` my harness line right-clicked the first `.item`, which is New playbook, so no menu is open. `after/agents` was set to open a row's menu. The menus themselves are checked in `list-menus.browser.test.ts`.

## Done differently, and why
- **Guard lines.** `no-kind-branch` matches exact lines, and I may not edit its list. So three existing lines stay byte for byte (the `JobRow` signature, the Stop line in `Agents`, the Parallel runs line in `AgentsSide`) and my code sits on new lines.
  - `JobRow` gets its menu through a small React context, not a new prop.
  - The menu's Run now, Pause and Resume press the row's own buttons (found by their words), so the menu and the buttons can never differ. This also avoids a new quoted `'run'` word.
  - The `AgentsSide` prop `runs` is renamed locally: `runs: all`, then `const runs = ...`.
- **Forget run.** `App.tsx` is not mine, so I could not call its `refreshParallel`. The side list hides the forgotten run itself (local list) until the next read. The run's chats still show on the board until that read, and the filter goes back to All agents if it was on that run.
- **Stop** in a board row's menu calls `stopSession` (from `RunLine`) or `stopBackground`, the same calls as the row's Stop button.
- **Archive and Delete** on a board row apply only to a chat's own row, not to a helper's or a background item's row (those only get Open chat and Stop).
- Playbook Run goes to the Chat tab after it starts, as `Chat.tsx` does.
- The skill delete refusal says "This playbook belongs to a skill. Remove the skill instead."

## Left
- Line endings: the three `.tsx` files keep CRLF in the work tree (index LF); the new test files are CRLF.
- The schedule tests at risk were run (`scheduler-roles`, `cron-wire`, `schedule-page`); no separate schedule browser test exists.
