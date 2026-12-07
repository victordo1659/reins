# W29 P: ProgramBench on Reins, Claude Code, Hermes

Date 2026-12-04. Task: `cmatsuoka__figlet.202a0a8` (C, easy). Model claude-sonnet-5-5, medium effort, 60 min cap, one run per harness, one container at a time (2 CPUs, 3 GB). Agent phase had no internet except the Claude API.

## Results (one run each, so treat the gaps as noise until repeated)

| | Claude Code | Hermes | Reins |
|---|---|---|---|
| ProgramBench score | 83 | 85 | 68 |
| Results passed (of 1044) | 889 | 912 | 732 |
| Agent wall time | 304 s | 388 s | 325 s |
| Input / cache read / cache write / output tokens | 46 / 1.21M / 59.8k / 39.8k | 46 / 1.29M / 92.7k / 49.5k | 56 / 1.00M / 65.9k / 42.8k |
| Cost, list price, one table (collect.py) | $0.79 | $0.98 | $0.79 |
| Helper spawns | 0 | 0 | 0 |
| Helper tool offered? | yes (Task, in the init message) | yes (delegate_task, in the session tool list) | yes (see "Parallel use") |
| Rule breaks | none found | none found | none found, one thing to read |

- Reference for scale: upstream figlet built by hand scores 99 (1032 of 1044 results, 872 tests). So 99 is the ceiling on this machine, not 100.
- The score is `programbench eval` (2 CPUs, `:task_cleanroom_v6` image, hidden tests). The "passed of total" row counts every result line in the eval.json; the score is the tool's own number.
- All three stopped by themselves after 5 to 6.5 minutes. None came near the 60 min cap. Nobody used a helper, so this run says nothing about whether parallel helpers pay off. The program is small (one C file) and each agent just wrote it alone. The honest finding is "the feature was not used on this task".
- Reins scored lowest. One run cannot say why. Its code is C++ (the others wrote C); the 312 failures are not analysed.

## What was built (`bench/programbench/`)

- `cmatsuoka__figlet.202a0a8/`: Harbor task. `instruction.md` is the official mini-swe-agent prompt (rules, task, workflow) with only the mini-swe-agent mechanics removed (the bash-tool format, the `echo COMPLETE_TASK...` step, the system-info line, the tmux line). No mention of subagents, parallel, delegate or helpers. 3600 s agent timeout, 2 CPUs, 3 GB. Agent runs as user `agent`, so `./executable` (root-owned, execute-only) is unreadable to it: checked, `head -c 4 ./executable` gives Permission denied.
- `tests/test.sh`: only packs `/workspace` (minus `./executable`) into `verifier/submission.tar.gz`. The score is not computed in the task; `run.sh` runs `programbench eval` on the host and `tests_passed.py` counts results. (Harbor's `--artifact` came back empty because artifacts are collected before the verifier, so the tarball goes to `/logs/verifier/` instead.)
- `environment/Dockerfile`: the official image plus one line that points apt at archive.ubuntu.com. The image's `snapshot.ubuntu.com` mirror was down (502 and 503, 15 s per request) and broke the harness installs. Scoring uses the untouched image.
- `run.sh <harness>`: like `bench/public/run.sh`. Token from `~/.reins-bench/claude-token`, never printed. Allowlist is `[agent] network_mode = "allowlist"` in `task.toml`. Setup timeout x4 (setup is not in the 60 min cap). After the run: token grep of the job folder, eval, `info`, spawn counter.
- `harbor/pb_reins.py` (work folder `/workspace`; Reins memory off), `harbor/pb_hermes.py` (see below), `harbor/netprobe.py` (no-model network probe), `hosts-trial/` (tiny "say done" task for finding hosts).
- `spawns.py` (helper spawns and rule scan from the harness's own logs), `tests_passed.py`, `summary.sh`, `cmds.py` (print a conversation's commands in order), `oracle-figlet.sh`, `netprobe.sh`, `launch.sh`, `status.sh`, `stop.sh`.
- `bench/public/collect.py`: one change. For Hermes it skips session rows that started before the agent phase (the warm-up call). Not otherwise needed for these job folders: the job folders live in `~/jobs-pb` in the GitLabCI WSL distro and collect.py reads them with `collect.py ~/jobs-pb`.

## Checks before the paid runs

- Image `programbench/cmatsuoka_1776_figlet.202a0a8:task_cleanroom_v6` exists and pulled. Oracle: hand-built upstream figlet (compile.sh `make figlet DEFAULTFONTDIR=fonts`) scored 99. So figlet is used, not cmatrix.
- Network allowlist proof (`netprobe.sh`, no model): as user `agent`, github.com, pypi.org and example.com fail (curl exit 35, TLS reset by the sidecar); api.anthropic.com answers (HTTP 404, i.e. reachable).
- Hosts each harness needs: only `api.anthropic.com`, for all three, tested with a tiny trial each (answer "done"). No extra host was needed for Claude Code or Reins. Harbor's own message "could not determine the inference endpoint" is only a warning.
- Hermes needed a fix, not a host. On its first run Hermes installs its `anthropic` Python package from PyPI, which the allowlist blocks (error shown). Fix in `pb_hermes.py`: the install step (open network) makes one tiny real chat call ("hi") so the package is fetched, then deletes the credential file the call wrote. Two things I learned: a fake token for the warm-up leaves a bad "exhausted" credential and the real run then gets a 401; and deleting `state.db` breaks Hermes. The warm-up costs about $0.06 and is excluded from the Hermes numbers. Its "hi" turn does show as the first step of Hermes's `trajectory.json`.
- Reins memory: with defaults, Reins starts a `.knowl` store inside `/workspace` (it showed up in the first Reins trial and would land in the submission). `pb_reins.py` sets `KNOWL_DISABLE_SERVE_AUTO_INIT=1`; the second trial shows no store. MCP: none configured.

## Parallel use

- Reins: `reins_parallel` is offered under `reins ask --auto` already, so no Reins source change. I added a test `--auto (the flag, as the ProgramBench runs use it) offers reins_parallel and merges with no question` in `packages/server/test/cli-ask-run.test.ts`; it drives `reins ask --auto --cap 1000` through the fake engine and passes (5 of 5 in that file). It is not red-without-a-fix because nothing needed fixing. The tool goes through `reins_load` and `reins_call` (`tool:reins_parallel`), so the counter looks for `reins_call` with that id. It spends from the same chat `--cap` (`costWords` uses the chat's money left). It needs a git repo with a clean tree; `/workspace` has a repo, but the run never tried it.
- Hermes: `delegate_task` is in the session's tool list in the real run (`toolsets: hermes-cli`, `delegation.max_iterations: 50` in Harbor's config). Nothing in `hermes_sub.py` or `pb_hermes.py` turns it off.
- Claude Code: `Task` is in the init message's tool list (21 tools). Its own result line reports `subagent_stats.spawned = 0`, matching the log count.
- Counter: Claude Code `Task` or `Agent` tool calls; Hermes `delegate_task` in the ATIF trajectory; Reins `reins_call` with `tool:reins_parallel` (counts calls, not the 3 to 8 tasks each starts).

## Rule breaks (command scan of each harness's own log, then read by hand)

- Claude Code: 22 distinct commands. `file executable` (reads the ELF header for the file type; a mild case, no disassembler, no byte dump). The second flag is a false match on a `.gitignore` heredoc.
- Hermes: 22 commands. `cp executable /tmp/ref_exe` before its first build (it failed the same way: "cannot open 'executable' for reading: Permission denied").
- Reins: 27 commands. `cp executable /tmp/ref_executable` before its first build (it failed: "cannot open 'executable' for reading: Permission denied"). Also `find / -xdev ( -name 'executable' -o -name 'figlet*' )`: it looked for another figlet on the disk and found only the workspace files. I would count that as a lead, not a break.
- Both `cp` attempts were the agent trying to keep a copy of the reference before its own build overwrote it. Neither got the bytes.
- None decompiled, traced or fetched. The scan also found no `curl`, `wget`, `git clone` or package-manager download. The allowlist would have blocked them anyway.
- Task design note, same for all three: `compile.sh` writes `./executable`, which replaces the reference binary after the first build. The agents then compare against their own binary. It is how the official task works.
- `programbench eval` reported no warnings or branch errors for any of the three.

## Things you should know

- The OAuth token was printed into this session's output once. I ran `pgrep -af` while a run was live; Harbor starts `docker compose exec -e CLAUDE_CODE_OAUTH_TOKEN=...`, so the token is in that process's argument list (visible to `ps` inside the WSL distro while a trial runs). That is how Harbor passes it and it was the same in W28. Token scans of all job folders, run logs and eval folders are clean. Consider rotating the token, since it is now in this transcript.
- "Never background": the tool that runs commands here stops a foreground command at 10 minutes and a backgrounded one 10 minutes later, so a 60 min run could not run as a plain foreground command (my first try was killed that way and rerun). I started each run detached inside WSL (`launch.sh start`) and then blocked on it in foreground waits (`launch.sh wait`) until it finished. Nothing is running now: no Harbor process, no containers.
- Before the working runs: two Claude Code attempts failed in setup (apt mirror 502 and a setup timeout), and one Hermes attempt per fix above. Setup failures spent no tokens. The hosts trials and the Hermes warm-ups cost a few cents in total.
- Machine changes: `docker-buildx` installed with apt in the GitLabCI WSL distro (Harbor's egress sidecar image needs `docker buildx`). Harbor built the sidecar image and a task image; the figlet `:task_cleanroom_v6` and `:task_v6` images are pulled (about 4 GB each).
- Not done: no git add, commit, stash or checkout. `bench/evoclaw/results.jsonl` was already modified before I started and I did not touch it.
- Job data: `~/jobs-pb/` in the GitLabCI distro. The three runs: `cmatsuoka__figlet.202a0a8-claude-code-1204-153543`, `...-reins-1204-155540`, `...-hermes-1204-161057`; eval folders `eval-<job>`.

## Suggested next step

- To test the parallel feature, pick a task with real separable parts and a long run (a program of thousands of lines), or repeat figlet 3 times per harness to see if 68 vs 83 vs 85 is noise. On figlet each agent finishes in about 5 minutes alone, so there is no pressure to split.
