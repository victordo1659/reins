# W31 T5 report: step skills reach the agent

## What changed
- `packages/server/src/drive.ts`: `runOptions` takes `skills?: { find: () => Skill[]; redact? }` and sets `skillText`. It finds the readable, problem-free, not shadowed skill with that name and returns its `readSkill` text (redacted by the caller's redact), else undefined. No start-of-run refusal; core's "not installed" line covers an unknown name.
- `packages/server/src/session.ts`: `execute` passes `skills: { find: agentTools.skills(cwd), redact }`. The redact function of `skillText` became a shared const `redactSkill` (same behaviour).
- `packages/server/src/run-cli.ts`: new option `skills?: () => Skill[]`; it passes it to `runOptions` with its own `redactor` as the redact.
- `packages/server/src/cli/run.ts` (not in the task's file list, needed): the real `reins run` passes `skills: () => findSkills({ home: dir, cwd, sources: skillSourcesOf(mods), env: io.env })`. Without it the real command would still say "not installed".

## Deviation from the plan text
- The plan said `runOptions` takes `home`, `sources`, `env`. I pass a `find` function instead. The finding stays in the callers (they already hold `home` and `sources`), so `drive.ts` imports no mod code, and tests give a plain list.

## Tests
- New `packages/server/test/session-step-skills.test.ts` (4 tests, fake engine): a phase naming a home skill sends its body; an unknown name gives "The skill nope is not installed here." and the run finishes; a secret in the skill text is redacted in the turn; `reins run` (run-cli) gets the same text redacted plus the "not installed" line.
- Red checks (HEAD file put back, test run, mine restored):
  - `drive.ts`: 3 red (body, secret, run-cli); the unknown-name test stays green, as it should (HEAD has no `skillText`, so core says "not installed" too).
  - `session.ts`: 2 red (body, secret).
  - `run-cli.ts`: 1 red (the run-cli test).
- Green: the new file, `run-cli.test.ts`, `session-skills.test.ts`, `session-auto.test.ts` (50 tests). `tsc --noEmit` clean; eslint clean on the five changed files.

## Left / notes
- `cli/run.ts` wiring has no test of its own (it needs a full CLI harness); `startRunCli` with `skills` is covered.
- My first red-check attempt used `Set-Content`, which added a BOM and broke the transform; I redid it with a byte-exact `git show > file` and checked `git diff --stat` after: only my four source files differ from HEAD.
