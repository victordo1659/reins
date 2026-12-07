# W29 J: ProgramBench jq (the big task) on Reins, Claude Code, Hermes

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Report to `docs/plan/w29-report-J.md` (plain words, short bullets, no em dashes).

Read first: `docs/plan/w29-report-P.md` (everything there works: figlet Harbor task, allowlist, pb_reins.py, pb_hermes.py warm-up, run.sh, launch.sh start/wait, spawns.py, eval). Copy that setup; do not rebuild it.

## Do

1. Make `bench/programbench/jqlang__jq.b33a763/` from the figlet task: image `programbench/jqlang_1776_jq.b33a763:task_cleanroom_v6`, same official prompt, agent timeout 7200 s (2 h), 2 CPUs, 3 GB, allowlist api.anthropic.com only. Same apt mirror line if needed.
2. Oracle: build upstream jq at that commit by hand and score it with `PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval` to know the ceiling (jq may need oniguruma; vendored or `--with-oniguruma=builtin`; if the oracle cannot be built in reasonable time, say so and go on).
3. Run the three harnesses one at a time (claude-code, reins, hermes), model claude-sonnet-5-5, medium, via launch.sh start/wait as P did. Then eval each at 2 CPUs.
4. Report: score, results passed of total, agent wall time, tokens and cost (collect.py ~/jobs-pb), helper spawns (spawns.py), rule scan, language each agent chose, and for Reins: if it scored lowest again (figlet: Reins 68 vs CC 83 vs Hermes 85, and Reins wrote C++ while the others wrote C), look at its log for why (stopped early? did not test against the docs? context trouble?) and name the cause with evidence. Do not change Reins source in this task; list Reins problems found.

## Rules

- Token: never print it, never `ps`/`pgrep -a` while a trial runs (Harbor puts the token in a docker exec argument list; the P builder leaked it that way). Token scan of job, log and eval folders after each run.
- One container at a time, 2 CPUs, 3 GB; the owner uses the PC. Never background a command and end your turn; use launch.sh start and foreground waits.
