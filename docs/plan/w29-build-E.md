# W29 E: EvoClawBench postskill driver for Reins, Claude Code, Hermes

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Write your report to `docs/plan/w29-report-E.md` (plain words, short bullets, no em dashes).

Read first: `docs/plan/w29-probe.md` (the EvoClawBench section is the spec), `bench/public/run.sh`, `bench/public/collect.py`, `bench/public/harbor/reins_agent.py`, `bench/public/harbor/hermes_sub.py`, `docs/plan/w28-report.md`. Benchmark clone: `E:/bench/w29/EvoClawBench/evoclawbench` (in WSL: /mnt/e/bench/w29/...).

## Build

`bench/evoclaw/drive.py` (one file if possible, run inside WSL distro GitLabCI like run.sh): `drive.py <task_id> <reins|claude-code|hermes>` runs the postskill chain for one task and one harness and writes one JSON line to `bench/evoclaw/results.jsonl`.
1. Phase 1: the task prompt in a fresh workspace with the task's fixtures (use their `lib_tasks` to load the task md and assets). Grade `outputs/` with their grader code (`lib_grading`, automated only).
2. Phase 2 (summary): same harness and model, workspace = phase 1 workspace plus `.evoclawbench/first_run_context.json` built as their code builds it; their `POSTSKILL_SUMMARY_PREFIX` prompt.
   - Claude Code and Hermes: save a skill as SKILL.md (Claude Code: `.claude/skills/<name>/SKILL.md`; Hermes: its skills dir, via Harbor `skills_dir` or a copied folder).
   - Reins: save a PLAYBOOK (its own feature, owner decision): the summary prompt asks it to save a reusable playbook for this kind of task; `reins_save_playbook` stores it under `<project>/.reins/workflows/`. First check from the code (no model) that `reins ask --auto` lets the agent call reins_save_playbook (the tool text says "only after the user said yes": in a headless --auto run the prompt is that yes). If a Reins change is needed, make it the smallest one with a test that is red without it (vitest: `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run <file>`; tsc: `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .`). If it cannot work, fall back to SKILL.md for Reins and say so.
3. Phase 3: fresh workspace, same fixtures, only the saved skill or playbook copied in, their `SKILL_REUSE_PREFIX` prompt. Hash the skill/playbook files before and after (a change = violation, record it). Grade.
4. Record per phase: score, agent seconds, tokens and cost (reuse collect.py's per-harness readers; import them, do not copy), and whether phase 3 read/used the skill or playbook (from the harness log). Also grep the saved skill/playbook for each case's expected values from the grader (answer leak flag).

Reuse the Harbor installed agents from bench/public/harbor (each phase as a Harbor trial with a small generated task folder is fine), or a plain `docker run --cpus 2 --memory 3g` per phase if Harbor chaining is awkward; your choice, say why. Model `claude-sonnet-5-5`, medium effort, all three harnesses. Phase timeout 600 s.

## Rules

- Claude subscription only: the token is in ~/.reins-bench/claude-token inside WSL (run.sh shows how it is loaded). Never print it, never put it on a command line, unset ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN. After each run grep the output folders for the token through a pipe, as run.sh does.
- Machine: one container at a time, <=2 CPUs and <=3 GB per container. The owner uses the PC.

## Done check (paid, small)

Run the full chain for `task_22_finance_ledger_reconciliation` on all three harnesses, one at a time. Report the table (phase 1 vs phase 3: score, seconds, tokens, cost; leak flag; violation flag; whether the skill/playbook was used) and every problem you hit. Spend cap for the whole job: about $5 of list-price tokens.
