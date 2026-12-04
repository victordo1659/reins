# W29 P0 probe: ProgramBench, EvoClawBench, LiveMCPBench

Date 2026-12-04. No model was run. Everything below comes from the cloned repos in `E:/bench/w29/` and from no-model smoke runs (oracle answers through each benchmark's own grader). Scratch script: `E:/bench/w29/probe/smoke.py`.

## Verdicts

| Benchmark | Verdict | Why, one line |
|---|---|---|
| ProgramBench | GO WITH WORK | Grading is hidden tests only (no judge, no key) and works; we must build a Harbor task with a network allowlist, and parallel use is unproven on a program this small. |
| EvoClawBench | GO WITH WORK | 79 of its tasks are automated with no key; but only nanobot/openclaw exist, so we write a small driver and a skill step per harness. |
| LiveMCPBench | NO-GO (dropped) | `.env_template` needs OPENAI_API_KEY plus an embedding key and it runs its own agent; the owner already accepted the drop. |

## ProgramBench

Facts (read from the repo)
- Code: github.com/facebookresearch/ProgramBench, MIT, last commit 2026-10-12, v1.2.5. Install is `uvx programbench`. Data: 201 task folders bundled in the package (28 easy, 120 medium, 18 hard, 35 without a label), tests on HuggingFace (`programbench/ProgramBench-Tests`, pulled on demand, no token needed).
- The paper for the benchmark itself is arXiv 2605.03546. I did not read the parallel subagents paper (2611.33893) or find its scoring code here, so the "equal cost / equal time" scoring is NOT confirmed. ProgramBench has no such scoring; it only reports pass rate.
- Task shape: image `programbench/<id with __ -> _1776_>:task_cleanroom_v6` (linux/amd64, cmatrix is 4.19 GB). `/workspace` holds the docs, a `.git`, and `./executable` (mode `--x--x--x`, root owned: it can be run, not read). gcc, make, cargo, go, python3, git are in the image. It has 3 CPUs visible.
- Official prompt (mini-swe-agent `config/benchmarks/programbench.yaml`): rebuild the program from behaviour and docs only, no internet, no decompiling or tracing the executable, no wrapping it, write `./compile.sh` that builds `./executable`, commit. Wall limit 21600 s (6 h).
- Submission: `<run>/<instance>/submission.tar.gz` (the repo). `programbench eval <run>` unpacks it into the `:task_v6` image, runs `compile.sh` with DNS blocked, then runs the hidden test branches. `PROGRAMBENCH_DOCKER_CPUS` sets eval CPUs (default 10, we set 2). There is no LLM judge in the repo. The "no cheating" rules are checked by the leaderboard, not by `eval`.
- Runtimes supported: only mini-swe-agent. No Claude Code, Hermes or Reins adapter. Not Harbor-compatible as shipped.

Smoke run (no model)
- Built upstream cmatrix source plus a hand-written `compile.sh` (needs `config.h` defines and `-lncursesw`), packed it, ran `PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval` in WSL GitLabCI.
- Result: score 100, "506 tests", 768 of 769 results passed, 14 test branches. First two tries failed at compile (my fault: missing `config.h`, then `-lncurses` vs `-lncursesw`); the eval pipeline itself worked. Eval time is 4 min 47 s at 2 CPUs. Disk and Docker are fine (929 GB free).
- So the pipeline needs no key and no judge, and a correct solution scores 100.

What we must build
- A Harbor task for the chosen instance: `FROM programbench/..:task_cleanroom_v6`, `instruction.md` = the official prompt (task text only; no mention of parallel features), CPU 2 / memory 3 GB in `task.toml`.
- Internet rule: Harbor 0.27.0 (installed in WSL) has `network_mode = "allowlist"` with `allowed_hosts` per role (agent, verifier), run by an egress sidecar with NET_ADMIN. Plan: install the harness with public network, then run the agent with allowlist = the Claude API and OAuth hosts only. NOT tested; first build step is a `-a nop` Harbor run on the task to prove the sidecar blocks github.com and allows api.anthropic.com. Which hosts Claude Code, Reins and Hermes need on the OAuth token (token refresh host, telemetry) must be found by trial. If the allowlist cannot be made to work, say so in the report and do not run, because open internet would let an agent clone the upstream source.
- A verifier step in the task: tar the repo to `submission.tar.gz` and call `programbench eval` on the host. `eval` needs the Docker socket, so the simplest route is to let Harbor only produce the tarball (artifact) and run `programbench eval` from WSL afterwards.
- No judge swap needed.

Parallel subagents, without naming them in the prompt
- Claude Code: the Task tool is on by default. We do nothing; the model decides.
- Hermes: `delegate_task` is a default tool; same, nothing to set. Check its toolset is not disabled in `hermes_sub.py` config.
- Reins: `reins_parallel` is one of the agent's tools in `reins ask`, and the headless `--auto` run offers it only if the chat has no running playbook. To confirm in a smoke run (no model: `reins ask --help` and the tool list) that it is on under `--auto` and that it spends from the same `--cap`.
- Count how often each harness spawned a helper from its own logs. If a harness never spawns one on this task, the result says "the feature was not used", which is a real finding.
- Equal cost: use the same wall time (e.g. 60 min) and a cap on cost per run, and report pass rate, wall time and tokens from `bench/public/collect.py`. We copy nothing from the paper (not verified).

Chosen task
- `abishekvashok__cmatrix.5c082c6` (C, easy, ncurses, 14 test branches). Verified: image exists on Docker Hub, oracle scores 100, eval 5 min.
- Caveat: cmatrix is about 600 lines of C, so there is little to split between helpers. Alternative that has separable parts: `cmatsuoka__figlet.202a0a8` (C, easy, 556 listed tests: font loading, layout, smushing). Image tag and oracle NOT checked for figlet. Rust tasks are risky (no crates without internet), Go with dependencies likewise; pick C.

Time and tokens (estimate, no data from a real run)
- Per run: 45 to 90 min wall, a few million cached input tokens, about 100 to 200k output tokens. Eval 5 min. Three harnesses give roughly 3 to 5 hours, one at a time. Subscription use, no USD. Image pull is done for cmatrix (`:task_cleanroom_v6`); `:task_v6` was pulled by eval.

## EvoClawBench

Facts (read from the repo)
- Code: github.com/pzy2000/EvoClawBench (real code under `evoclawbench/`), pyproject says MIT but the clone has no LICENSE file; last commit 2026-05-26. Python deps are light (openai, pandas, openpyxl, python-docx, bs4, pyyaml). I ran its graders on Windows Python 3.14 with the stdlib only.
- 102 task files, 101 real tasks (+ a template): 89 automated, 12 hybrid (automated plus LLM judge). Tasks 22 to 100 (79 tasks) are generated, fixture-backed, "hard mode" (decoy packets, checksums), 5 cases each, all automated. Older tasks 01 to 21 are hand written; all 12 hybrid tasks are among them.
- Fixtures are small (about 13 KB per case file, 5 per task). No internet needed in the tasks I checked (the regex hits in 02, 03, 06, 16, 18 are on older tasks: not used).
- Modes: baseline; preskill (author skills, then run); postskill (run, summarise a skill from the run, run again in a fresh workspace with that skill). Our interest is postskill.
- Runtimes: nanobot and openclaw only (`lib_agent.py`: `execute_task` dispatches on `runtime`). Agents run on the host in `/tmp/evoclawbench/<run>/<task>_<mode>/`, or in a Docker env with `--environment docker`.
- Grading: `grade(transcript, workspace)` Python code embedded in each task md. Only `task_00_sanity` reads the transcript; all others read `outputs/` in the workspace. So no transcript adapter is needed, only a workspace.
- Judge (hybrid tasks only): `lib_grading.py`, default `openrouter/anthropic/claude-opus-4.5` through the OpenAI SDK (`OPENROUTER_API_KEY` or `OPENAI_API_KEY`). `_call_llm` is one function, so swapping to `claude -p` on the OAuth token is a few lines. Not needed if we stay on automated tasks.

Smoke run (no model)
- For tasks 22, 47, 52, 63, 70, 84 I extracted the grader from the task md, ran it on an empty `outputs/` (score 0.0), then wrote the expected answers that sit in the grader into `outputs/` (score 1.0, 40 keys). So the grader runs and the full score is reachable.
- Warning: the expected answers are inside the task md, not in the agent's workspace, so there is no leak to the agent in the run. But see the skill-leak note below.

How a second run with a learned skill is done (their flow)
1. Phase 1: run the task (this equals baseline; we can reuse it as the baseline result and skip a separate baseline run).
2. Grade, then write `.evoclawbench/first_run_context.json` in that workspace: the prompt, expected behaviour, grading criteria, the grade breakdown, summaries of the output files, and a transcript summary.
3. Phase 2 (summary): same runtime and model, told to read that file and write skills to `skills/<name>/SKILL.md`, not redo the task.
4. Phase 3: fresh workspace, only the new skills copied in (skill-creator excluded), task again with a prefix that says "use skills if helpful, do not edit them". Skill files are hashed before and after; a change flags a violation.
- Prompts are in `lib_agent.py` (`POSTSKILL_SUMMARY_PREFIX`, `SKILL_REUSE_PREFIX`); reuse them as they are, only changing the folder for each harness.

Mapping per harness
- Claude Code: write the skill to `.claude/skills/<name>/SKILL.md` in the workspace (project skill, found when a new session starts). Harbor's Claude Code agent also has a `skills_dir` option that copies a folder into its skills dir.
- Hermes: skills live in `$HERMES_HOME/skills`; Harbor's Hermes agent copies `skills_dir` into `/tmp/hermes/skills`. So phase 3 gets the folder through `skills_dir`.
- Reins, route A (same footing as the others): Reins reads `.claude/skills` and `.agents/skills` in the project (`skills-project` mod), so the same SKILL.md files work. No change to Reins.
- Reins, route B (the Reins extra): the summary phase tells the agent to save a playbook; `reins_save_playbook(name, text)` stores it under `<project>/.reins/workflows/`, and on the next message that fits, `playbookFor` puts the saved steps into the chat. Open: the tool says "only after the user said yes"; in headless `--auto` the summary prompt must count as that yes, and I have not confirmed `reins ask --auto` accepts the call. Needs a no-model check of the code path, then one real tiny run. Recommended: run Reins with route B as the main Reins arm, and route A only if there is spare time, so the pilot compares "Reins playbook" with "Claude Code skill" and "Hermes skill".
- Skill-leak note: the first-run context holds the first run's output summaries, and phase 3 is the same task with the same fixtures. A good skill can hold the answers. Report phase 3 vs phase 1 on score, time and tokens, and grep the skill text for the expected values of each case.

What we must build
- Do not extend their runner. Write one small driver (about 150 lines, Python): load the task md with their `lib_tasks`, build prompts from their prefixes, run a harness through Harbor for phases 1 to 3, pass the skills between phases, grade with their `lib_grading`. Phases 1 and 3 are normal Harbor trials with the task prompt, with `/workspace/outputs` as an artifact, and a grading step on the host. Phase 2 is a Harbor trial whose workspace holds the phase 1 outputs and context file, with `/workspace/.claude/skills` (or the playbook folder) collected as an artifact.
- Simpler fallback if the Harbor chain is slow to build: run each harness CLI by hand inside one `docker run --cpus 2 --memory 3g` container per phase. We lose the existing install code, so prefer Harbor.
- Per-harness token and cost: `bench/public/collect.py` already prices them.
- Judge swap: skip for the pilot (automated tasks only).

Chosen tasks (all automated, no keys, oracle-verified, different domains)
- `task_22_finance_ledger_reconciliation`
- `task_47_support_ticket_escalation`
- `task_52_kubernetes_policy_review`
- `task_63_messy_csv_normalization`
- `task_84_iot_sensor_anomaly_review`
- Start with the first three; add 52 and 84 only if the first three run clean.

Time and tokens (estimate, no data)
- Per phase: 3 to 10 min and 30 to 100k tokens (small fixtures, scripts of a few dozen lines). Per task and harness: 3 phases, about 15 to 25 min. Three tasks times three harnesses is about 3 to 4 hours; five tasks about 6 hours. One container at a time, 2 CPU, 3 GB is enough.
- The task md timeouts for 22+ say 10 s (a template value); nanobot floors it to 600 s. Use 600 s per phase.

## LiveMCPBench

- NO-GO, dropped as agreed: `.env_template` lists OPENAI_API_KEY, an embedding key and its own agent config. Not probed further.

## Recommended W29 plan

1. Build the Harbor ProgramBench task for cmatrix; prove the network allowlist with a `-a nop` run (github.com blocked, api.anthropic.com open).
2. Find the hosts each harness needs on the OAuth token with the allowlist on; stop the ProgramBench part if it cannot be made to work.
3. Confirm with no model that `reins_parallel` is offered under `reins ask --auto`, and that Hermes `delegate_task` is on in `hermes_sub.py`.
4. Add a log counter for helper spawns per harness (Task tool, `delegate_task`, `reins_parallel`).
5. Run ProgramBench cmatrix once per harness, 60 min cap each, then `programbench eval` at 2 CPUs (5 min each).
6. Write the EvoClaw driver (3-phase chain on Harbor, skills passed through `skills_dir` or a collected artifact).
7. Check the Reins playbook save path headless (no model, then one tiny paid run); fall back to route A (SKILL.md) if it fails.
8. Run EvoClaw tasks 22, 47, 63 on Claude Code, Hermes, Reins (baseline = phase 1, summary, rerun), one container at a time.
9. Report phase 3 vs phase 1 on score, time and tokens, with a grep of each skill for leaked answers.
10. Add tasks 52 and 84 only if steps 8 and 9 were clean.
11. Do not run hybrid tasks or preskill; no judge swap for now.
12. Put the oracle smoke scripts under `bench/` so anyone can re-check graders without a model.

## Open questions for the owner

- ProgramBench: is one easy C task enough, or do you want a task with separable parts (figlet, unchecked) even if it costs more? The paper claim that parallel helpers pay off may not show on a 600-line program.
- ProgramBench: if the egress allowlist does not work on the OAuth token, accept dropping ProgramBench rather than running with open internet?
- EvoClawBench: Reins as "playbook" (its own feature) or "skill" (same footing)? I recommend playbook for the main arm.
- EvoClawBench has no LICENSE file in the clone (pyproject says MIT): fine for private pilot numbers, but check before we publish anything.
- Is a 3 to 4 hour EvoClaw run plus 3 to 5 hours of ProgramBench acceptable on the PC while you use it?
