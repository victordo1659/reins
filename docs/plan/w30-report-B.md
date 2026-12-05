# W30 B report: Task 4a (helpers, the parts with no session)

Nothing was added to git. tsc and eslint are clean on the changed files.

## What changed

- `packages/core/src/compile.ts`: `Policy.writeOnly?: string[]`.
- `packages/core/src/policy.ts`: in the `isWrite` branch only, a path that matches none of `writeOnly` is refused ("this helper may write only its own files (...)"). A write with no path is refused too. The shell branch does not read it.
- `packages/server/src/agent-tools.ts`:
  - New spec `reins_helpers` (tasks 2 to 6, `files` optional). Not in `FIXED_TOOLS`. Its description starts "Split the work of one job", so a find for "split work" lists it.
  - `checkTasks(raw, at, limits)` takes `{ min, max, filesOptional }`. It defaults to `PARALLEL_LIMITS` (3, 8, false), so the `reins_parallel` call in `session.ts` is untouched. `HELPERS_LIMITS` is (2, 6, true).
  - A task with no `files` gives `files: []`. A `files` list that is present but empty is still refused. The overlap rule is shared.
  - `countWords(n, limits)` says "helpers take 2 to 6" or "parallel takes 3 to 8". The one-argument form gives the old words.
- `30-parallel.md`: helpers paragraph first, then the cut `reins_parallel` text. It keeps "Do not ask the user in the chat" and "before you change any file", which `guidance.test.ts` pins.
- I did not touch `session.ts`. The call site is Task 4b.

## Tests and red checks

I put HEAD's `policy.ts`, `compile.ts`, `agent-tools.ts` and `30-parallel.md` back and ran the four test files. 8 tests went red. I then restored my versions.

- `policy-fence.test.ts`: "Policy.writeOnly > lets a write to an own file pass and refuses any other path" went red. The "does not touch the shell" case stays green on purpose, since it pins unchanged behavior.
- `agent-tools-pure.test.ts`:
  - "helpers: 2 to 6 tasks, files optional, overlap still refused" went red.
  - "a chat is sent the loader and the memory tool; the rest are loadable" went red. I added `reins_helpers` to its list.
  - "parallel keeps 3 to 8 and needs files" stays green on purpose.
- `guidance.test.ts`: "the shipped guidance mod > loads and says the rules in plain words" went red. It now checks that the helpers paragraph comes before the `reins_parallel` one.
- `session-loader.test.ts`: 3 went red.
  - The new "reins_helpers is found and loadable and not in the tool list".
  - The two counts-line tests, which now say "4 Reins tools".
- `session-skills.test.ts`: its counts line says "4 Reins tools" now. I did not run this file in the red check. It passed in the earlier run.

Final run: `policy-fence`, `agent-tools-pure`, `guidance`, `session-loader` and `session-skills` all pass. The last combined run was 114 tests in the first four.

## Notes

- Adding the spec makes every chat's counts line say 4 Reins tools, not 3. Three tests were updated for it.
- The "system prompt holds the helpers paragraph" check is in `guidance.test.ts`, not `session-loader.test.ts`. The loader test setup passes `guidance: () => undefined`, so it never sees the text. `guidanceOf` is what builds the prompt text.
- `writeOnly` globs are matched without case and with dots, like `guards`. A bare entry such as `src/a.rs` or `lib` is not widened to `lib/**` inside the policy. Task 4b must pass the checked forms (the `forms` in `checkTasks`: the entry and `<entry>/**`) if it wants a folder name to cover its files.
