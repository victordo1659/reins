# W30 K5: Knowl findings, like KNOWL.md asks

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w30-lean). Do NOT git add, commit, stash, checkout or reset. Do not list processes. Read `docs/plan/w30-spec.md` and `docs/plan/w30-plan.md` (v2) first; they are the spec. Each change gets a test that is red without it: check by putting back HEAD's version of the source file, running the test, and restoring (say which tests went red). Run tests with `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2 <files>` (big groups crash vitest on Windows: keep groups small). Then `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .` and eslint on changed files. Another builder works in the same tree on other files: touch only the files your tasks name. Report (plain words, short bullets, no em dashes) to `docs/plan/w30-report-K5.md`. No Docker. The paid real check below is allowed.

HEAD is 960cbb4. Read docs/plan/w30-report-K3.md and w30-report-N.md first.

## The gap
Real jq ProgramBench run with Knowl on: a 25-minute, 97-call job, 0 knowl calls, 0 items stored. Reins' Knowl guidance (packages/server/src/mods/memory-knowl/guidance.md) only covers facts the USER says. Knowl's own workflow text (node_modules/@dat999zx/knowl/dist/chunk-NTNWTLNV.js, REQUIRED_WORKFLOW, what `knowl init` writes into KNOWL.md/AGENTS.md for other harnesses) also says: query before reading files for project-specific work and before choosing how to build something; store verified findings, goals and recurring diagnoses (environment quirks, config traps) DURING work and before the final answer; test = could a fresh session recover this from memory alone; never transcripts, secrets or noise.

## Do
1. Add those rules to guidance.md in Reins' plain words (keep the K3 split and update-not-duplicate rules; short; no em dashes). Keep the cache-friendly placement it already has.
2. The end-of-big-job note from 255ead2 (session.ts, once per chat, on the final answer): when Knowl is on, also ask for 1 to 3 lasting findings to be stored with knowl_store or knowl_update (only real ones, none if nothing lasting), in the same one extra round. Do not add a second extra round.
3. Tests red without each change (guidance text loaded; note text includes the Knowl ask only when Knowl is on).
4. Real check, about $0.10: build (/d/nodejs/npm run build), then in a fresh git repo under E:/bench/w30/probe-k5 with a tiny task that reveals a quirk (for example: a Makefile whose `test` target needs `LC_ALL=C` to pass; ask "make the tests pass"), run `reins ask --yes` (unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN) and show from the conversation file and .knowl/knowl.db whether it queried first and stored the finding. Then a second `reins ask` in the same repo ("tests fail again after I reset the Makefile, fix it") and show whether it used the stored item.


## Resume
A first run of this brief was cut off by a PC restart after about 16 minutes. Its partial edits are still in the tree (git diff: memory-knowl/guidance.md, session.ts, guidance.test.ts, session-helpers.test.ts). Review them, keep what is right, finish the rest.
