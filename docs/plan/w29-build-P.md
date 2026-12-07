# W29 P: ProgramBench run on Reins, Claude Code, Hermes (no internet except Claude)

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w29-shine). Do NOT git add, commit, stash, checkout or reset. Write your report to `docs/plan/w29-report-P.md` (plain words, short bullets, no em dashes).

Read first: `docs/plan/w29-probe.md` (ProgramBench section is the spec), `bench/public/run.sh`, `bench/public/collect.py`, `bench/public/harbor/*.py`. Clone: `E:/bench/w29/ProgramBench`. Harbor 0.27.0 is in WSL GitLabCI (~/.local/bin).

## Build

1. `bench/programbench/<instance>/`: a Harbor task. Instance: `cmatsuoka__figlet.202a0a8` (owner default: has separable parts). First check its image `programbench/cmatsuoka_1776_figlet.202a0a8:task_cleanroom_v6` exists and that a hand-built upstream figlet passes `PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval` (oracle check, like the probe did for cmatrix). If figlet fails either check, use `abishekvashok__cmatrix.5c082c6` and say why.
   - `instruction.md` = the official mini-swe-agent ProgramBench prompt text (task only; never mention subagents, parallel, delegate or helpers). Agent timeout 3600 s. 2 CPUs, 3 GB.
   - The harness is installed with network; the AGENT phase runs with Harbor `network_mode = "allowlist"` allowing only the hosts the Claude OAuth token needs. Prove it first with `-a nop` (or a shell probe): github.com and pypi blocked, api.anthropic.com reachable. Then find the exact hosts each harness needs (Claude Code, Reins, Hermes) by a tiny trial each. If no allowlist works for a harness, DO NOT run it with open internet; report it.
   - Output: the agent's repo as `submission.tar.gz` (artifact). Score on the host with `PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval <run dir>` and `programbench info`.
2. Parallel use counter: from each harness's own log count helper spawns (Claude Code Task tool calls, Hermes delegate_task, Reins reins_parallel / parallel task runs). Check with no model that reins_parallel is offered under `reins ask --auto` and delegate_task is on in hermes_sub.py; fix the smallest thing if not (Reins change = test red without it).
3. A runner script `bench/programbench/run.sh <harness>` (like bench/public/run.sh: token from ~/.reins-bench/claude-token, never printed or on a command line, token grep of outputs afterwards), and extend `bench/public/collect.py` only if needed for these job folders.

## Run (paid)

All three harnesses, one at a time, model claude-sonnet-5-5, medium effort, 60 min cap each. Report per harness: ProgramBench score (and tests passed of total), agent wall time, tokens, cost (collect.py), helper spawns, any rule breaks seen in the log (decompiling or reading ./executable bytes, fetching source). Machine: one container at a time, <=2 CPUs, <=3 GB; the owner uses the PC.
