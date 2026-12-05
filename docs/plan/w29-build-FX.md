# W29 FX: fix the review findings and the gate failures

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Do not list processes. Report to `docs/plan/w29-report-FX.md` (plain words, short bullets, no em dashes). Each fix: a test that is red without it (say how you checked).

Read `docs/plan/w29-review.md` first (the review, file:line cases inside).

## Fix
1. Review blocker 1, loose Edit: accept a loose match only when every non-blank line has the same indent difference with the same indent character (tabs vs spaces never mixes); otherwise refuse like zero matches. The loose result says "read the changed lines to check". Fix the extra blank line when old_string ends with a newline. Tests: the YAML and Makefile cases from the review, a tab Python case.
2. Blocker 2: `mustRead`/`wrote` use `{ bigint: true }` stat, same as Read. Test with a file time whose sub-ms part is .9999 (utimes with a bigint-ish value, or unit-test the compare).
3. Blocker 3, shell guard: setting `shellWriteGuard` (default true) next to `clearResultsAt` in settings.ts, threaded the same way; off means no check. The cat-heredoc state is per pipeline, not whole command. `\n` inside a path-looking word (backslash path) is not a newline. One-line `printf '...\n' >> file` (a single trailing \n) is allowed; change the test that locks it in. Add the review's 3 false-positive commands as must-pass cases.
4. Blocker 4: the playbook copy dir is a private per-user dir (fs.mkdtempSync under os.tmpdir(), mode 0700), recorded per chat, removed on close as now. Keep the existing cleanup test green.
5. Non-blocking, also fix: (a) thinking drop gated on provider (anthropic, claude-sub) not on the protocol name, so MiniMax is untouched; (b) Read records the file time even when it refuses binary or oversize, so Write can replace it; (c) TodoWrite: delete `ctx.todos` storage if nothing reads it; the tool just echoes the list back (that is what the model uses); (d) playbook saved files that start with `#!` keep an executable mode (0755) on non-Windows.
6. Gate: `packages/core/test/no-kind-branch.test.ts` and `no-style-literal.test.ts` fail on new code (words `now`, `end`, `cmd`, `model` in tools.ts, shell-guard.ts, cli/ask.ts; a model id literal in cli/ask.ts:58). Read those tests and fix the CODE to follow their rules (rename variables; take the example model id from where the manifest owns it, or drop the example), do not add allow-list lines unless the test's own rules say that is the way for this case.

Then: tsc, eslint on changed files, and `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2` on packages/core/test/no-*.test.ts, packages/server/test/loop-*.test.ts, session-loader, agent-tools, settings, cli-ask*. No Docker, no paid runs.
