# W29 report: benchmarks where Reins' extras could matter

All runs: claude-sonnet-5-5, medium effort, Claude subscription, one container at a time (2 CPU, 3 GB), worktree E:/coding/reins-wt-w29, branch feat/w29-shine (not pushed). Cost = tokens from each harness's own log priced with one table (bench/public/collect.py).

## EvoClawBench (learn once, rerun): 5 tasks, all runs scored 1.0

- Claude Code (skill + saved script): rerun about 40% faster, 35% cheaper.
- Hermes (skill): little gain.
- Reins before fixes: 0 to 10% gain (playbook kept only text; then the shell guard blocked the saved script).
- Reins after K + K2: rerun 7 to 13 s, $0.023 to $0.032 (about 50% faster, 40% cheaper); Claude Code reruns $0.032 to $0.042.

## ProgramBench figlet (ceiling 99), one run each

- Hermes 85, Claude Code 83, Reins 68; 5 to 6.5 min, $0.79 to $0.98. No helpers used.

## ProgramBench jq (big task, 2 h cap, upstream = 100)

- Claude Code: 86, 15 min, $2.28 (overwrote its reference early).
- Hermes: 96 (56 min, cost not captured), 96 (73 min, $10.81, after the export fix).
- Reins run 1 (before C): 96, 49 min, $14.73, context up to 487k.
- Reins run 2 (C, did not fire): 91, 18 min, $3.02.
- Reins run 3 (C2, did not fire): 89, 20 min, $3.79, context up to 201k.
- Reins run 4 (C3): 90, 23 min, $3.46. Clearing fired once at call 27 (146k to 74k); max context after that 148k.
- Reins run 5 (all fixes, a7d9bd0): 92, 31 min, $5.26, 97 model calls. Tools: Write 12, Edit 95, Read 21, Grep 6, shell 57 (before: whole files through shell heredocs). Shell guard refused 3 file-writing commands. Context cut twice (149k to 101k, 147k to 95k), never above 149k. Cost per model call about $0.054 (run 1: $0.090).
- No harness used parallel helpers on any ProgramBench task.

## Reins fixes (each with a test red without it)

- 789068f K: reins_save_playbook saves files (`<name>.files/`), paths shown on reuse.
- 9b4212f K2: reused playbook files are copied to `<tmp>/reins-playbooks/<chat>/<name>/` so the shell can run them (namesHome unchanged).
- 39b17e8 C: mid-turn clearing of old tool results (`clearResultsAt`, default 150k).
- c445ffe C2: trigger on the provider's reported prompt size, not chars/4.
- f55d0ca C3: also stub big old tool-call inputs; keep window counts inputs.
- 3a467e8 bench: ProgramBench eval under a 3 GB cap (WSL died twice).
- f55d0ca bench: Hermes exports every session so its cost is captured.

- a270cdd F: shell and prompt steer file work to the file tools.
- a7d9bd0 T + TL: drop old-round thinking at a cut (real API probe accepted all variants); shell guard on file writes; read-before-write; Grep -C, paging and glob path fix; Edit loose match; Glob newest first; TodoWrite; tool audit docs/plan/w29-tools-audit.md.

## Open

- Reins stops earlier than Hermes on jq (18 to 23 min vs 56 to 73) and scores lower (89 to 91 vs 96); its one long run scored 96. Worth a look: when Reins decides it is done.
- Reins habits: writes files with shell heredocs instead of Write/Edit; leaves test scripts and a binary in the result; headless run starts a `.knowl` store in the project.
- Old thinking blocks are now the biggest part of a long context; dropping them needs a real-API check first (see w29-report-C3.md).
- One run per harness per task: gaps under about 5 points are noise.
- The Claude OAuth token leaked into a builder log (scrubbed on disk); rotate it.
