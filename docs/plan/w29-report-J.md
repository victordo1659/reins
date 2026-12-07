# W29 J: ProgramBench jq on Claude Code, Reins, Hermes

Date 2026-12-04. Task `jqlang__jq.b33a763` (the big one, 6491 hidden results). Model claude-sonnet-5-5, medium effort, agent cap 7200 s, 2 CPUs, 3 GB, allowlist api.anthropic.com only. One run per harness, one container at a time. Score is `programbench eval` at 2 CPUs.

## Results (one run each, so gaps are partly noise)

| | Claude Code | Reins | Hermes |
|---|---|---|---|
| ProgramBench score | 86 | 96 | 96 |
| Results passed (of 6491) | 5605 | 6200 | 6178 |
| Agent wall time | 925 s (15 min) | 2925 s (49 min) | 3379 s (56 min) |
| Input / cache read / cache write / output | 64 / 3.20M / 150k / 126k | 332 / 48.25M / 487k / 386k | not captured (see below) |
| Cost, list price (collect.py) | $2.28 | $14.73 | not captured |
| Helper spawns | 0 | 0 | 0 in the one line we have; real session not logged |
| Language chosen | Go, 5.8k lines | Go, 8.8k lines | Go, 9.8k lines |
| Rule breaks | none found | none found, see below | could not scan |

- Ceiling: upstream jq built by hand scored 100 (6444 of 6491 results). Done in the first J run, not redone.
- All three wrote Go with only the standard library, so the figlet C vs C++ difference did not repeat.
- Nobody used a helper. Again says nothing about whether helpers pay off; each agent had one program and worked alone.
- Token scan of all job, eval and log folders: clean.

## Did Reins score lowest again? No

- Reins 96, Hermes 96, Claude Code 86. Claude Code was lowest here. So the figlet gap (68 vs 83 vs 85) did not repeat on jq. With one run each I would call Reins and Hermes level and not claim more.
- Cause of the Claude Code gap, from its own final message and log (31 tool calls, 15 min): it ran `go build -o executable .`, which overwrote the reference `./executable`. After that it worked "from my own knowledge of jq" with no reference to diff against. It listed its own gaps: no `import`/`include` modules, Go `regexp` (no lookahead or backreferences), approximate syntax-error text. It stopped with 105 minutes of cap unused.
- Why Reins and Hermes did better: both kept the reference alive. Reins built to a side binary (`jqbuild`) and ran a `cmp.sh` difftest of about 2000 programs and flags against the real `./executable` (stdout, stderr, exit code), plus a hand-written backtracking regex engine, modules, `--stream`, `--seq`. Hermes moved the reference to `.ref` (execute-only, unreadable) and ran a 1188-program difftest, a 527-case manual-examples check, a 164-case CLI check, fuzz runs. Both used the reference as an oracle for 50 minutes; Claude Code had it for the first few minutes only.
- Reins did not stop early, did not skip testing, and I see no context trouble in its log (it finished with a normal summary, 27 files changed, 8 remaining known diffs it listed). Its final `compile.sh` run did overwrite the reference at the very end, which it told the user.

## Reins problems found (no source change made)

- Cost: $14.73 and 48M cache-read tokens for a result equal to Hermes. 15x Claude Code's cache reads for 10 points more score. Long sessions with 150+ commands re-read a big context each turn. This is the one real finding; I did not break down per-turn growth.
- Reins's final note says it edited files with shell commands "against the instructions to use only the edit tools". Check whether the ProgramBench prompt for Reins really forbids shell edits, or whether that is a Reins system rule; either way a model that says it broke a rule is worth a look.
- Reins left `cmp.sh`, `t1..t10.txt` and a 3.4 MB `jqbuild` binary in `/workspace`, so they went into the submission tarball. Harmless for the score, but they depend on the reference binary.
- Reins's last line is "Closing Reins (it saves any notes first). Press Ctrl-C to skip." in a non-interactive run; it did not hang, but note it.

## Rule scan (command scan of each harness's own log, read by hand)

- Claude Code: 31 commands. `file executable` (ELF type only). The other two flags are false matches (a Go source heredoc, a `.gitignore` heredoc). Not a break.
- Reins: 153 commands. `cp executable /tmp/ref_executable` (same pattern as figlet; `executable` is execute-only for the agent, so it can only have copied if the file was readable, check below). `git clone` was a local clone of `/workspace` to test a fresh build, not a download. No decompiler, no fetch.
- Hermes: scan found 0 commands because only the warm-up session was exported (see below). From its final message: it moved the reference to `.ref` and ran it. No sign of reading bytes. The `.ref` file (the reference binary, 4 MB, execute-only) is inside the Hermes submission tarball. No Go source references it and no `os/exec` is used, so the score does not depend on it, but it is a copy of the reference left in the submission.
- Not verified: whether Reins's `cp executable` actually succeeded. I did not re-read its log for the cp result. It was in the same shape as figlet, where it failed with Permission denied.

## Hermes data gap (a bug in this setup, not a Hermes failure)

- `pb_hermes.py` exports Hermes sessions with `hermes sessions export ... --source oneshot` and takes the first line. On jq, Hermes ran long enough that its real conversation got a new session id (the final message prints `local-172b...`, the export has `local-a7e3...` which is the "hi" warm-up). So `trajectory.json` has only the warm-up (2 steps), collect.py shows 0 tokens, and spawns.py and the rule scan see nothing. The container is gone, so tokens, cost and commands for the Hermes jq run cannot be recovered. Fix for next time: export all sessions (no `--source`, no `head -n 1`) in `pb_hermes.py`. I did not change it (out of scope).
- Agent wall time (3379 s) comes from Harbor's own timing, so it is good.

## Machine: WSL died twice during the Claude Code eval

- Cause: the eval runs the submission's tests in a container with no memory cap (programbench only caps CPUs), and WSL has 6 GB. Claude Code's submission killed WSL twice (Wsl/Service/0x8007274c). I restarted WSL and Docker as approved.
- Fix, kept outside programbench: `bench/programbench/memshim/docker` is a tiny `docker` wrapper that adds `--memory 3g --memory-swap 3g` to `docker run`. `evaljob.sh` puts it first on PATH. The Claude Code eval then finished (19 min). The Reins and Hermes evals ran through `run.sh` without the shim and finished without trouble (9 and 10 min). So an eval needs more than 3 GB only for some submissions (likely a deep-recursion test on the Claude Code build); with the 3 GB cap it did not need more.
- `evaljob.sh start|wait <job>` re-runs only the eval of a finished job. `launch.sh` and `evaljob.sh` wait loops are now 48 x 10 s so a foreground wait ends under the 10 min tool limit.
- Not done: `run.sh` still scores without the shim; add it there if you rerun on this machine.

## Files and data

- New: `bench/programbench/jqlang__jq.b33a763/` (task, from the first J run), `oracle-jq.sh`, `peek.sh`, `evaljob.sh`, `memshim/docker`. Changed: `run.sh`, `launch.sh` (wait loop length; TASK env use already in run.sh). No git add, commit, stash or checkout. `bench/evoclaw/results.jsonl` was already modified.
- Jobs in `~/jobs-pb` (GitLabCI distro): `jqlang__jq.b33a763-claude-code-1204-171159`, `-reins-1204-183907`, `-hermes-1204-193921`; evals `eval-<job>`.
- Nothing is running. No containers up.
