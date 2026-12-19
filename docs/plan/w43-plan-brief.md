# W43 "Fewer kinds": write the build plan

You are the planner. Repo E:/coding/reins-wt-w43 (branch feat/w43-kinds, from main 28861a0, W42 merged). Read-only except one file you write: docs/plan/w43-plan.md. Do not run npm install/ci.

Scope (from docs/plan/w42-roadmap.md "W43, Fewer kinds"; copy it here if that file is missing: see E:/coding/reins-wt-w42/docs/plan/w42-roadmap.md lines 114-130):
- `condition` + `check` -> one kind **test**; `block` -> **step**; `card` -> a **step that asks you** (a kind of step); `protocol` folds into **provider**; `guidance`, `agent-style`, `vibe` fold into **skills** (today `skill-source`). Look at all 37 kinds in packages/server/src/mods/*/mod.json and kinds.ts; propose any other merge that is plainly redundant to a user (for example `search` vs `tool`, `media`, `mcp-source`, `run`/`say`/`end`/`if`/`repeat`/`fork`/`gate`/`phase` as steps), and say yes/no for each with one reason. The owner wants unneeded kinds merged, not hidden.
- Where it lands: kinds.ts and loader.ts, core NODES/CONDS/CARDS registries, manifest `provides` keys, app canvasKinds/condKinds/checkKind, PACK.md, mods README, kind-counting tests, the no-kind-branch guard.
- Migration: the loader maps every old `kind`/`provides` key so old user folders and exports keep loading; `reins mods migrate` rewrites files in place with a backup and summary, skips what it cannot map and says why; bundled mods rewritten in the repo. Saved playbooks keep their step and condition ids. Trust hashes: re-trust only files the migration wrote (as writeRunning does).
- Mods page: W42's group table (five groups) shrinks to the new kinds.

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list (packages/core/test/no-kind-branch.allow.json). Builders update entries for real changes; never rename code to dodge it. A helper `E:/bench/allow-sync.py` rewrites the list from the guard output.
- Tests are written first and seen failing. Windows, node at /d/nodejs/node. Tests one file at a time: `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1` (browser: `--pool=threads` after `npm run build`).
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree, waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task.
- Plain short words on screen, no em dashes.

Write docs/plan/w43-plan.md, short and exact (aim under 500 lines):
1. The final kind list (old -> new), with the yes/no list for other candidates.
2. Code facts with file:line that the tasks depend on (verify each in code).
3. Tasks in waves: goal, files (table), the test first, steps, done-when. T0 groundwork (the kind-alias map both loader and migration read) first. Keep it to about 6 to 9 tasks.
4. Risks and how each test catches them (old playbook loads, old export loads, trust kept, guard lists).
No cost estimates. End your final message with a 10-line summary.
