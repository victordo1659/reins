# W30 X: xsv bench for helpers (Task 5)

Date 2026-12-05. Task `burntsushi__xsv.f430466` (medium), claude-sonnet-5-5, medium effort, 60 min cap, 2 CPUs, 3 GB, agent phase on the `api.anthropic.com` allowlist only. Reins is HEAD 5c6a599 (bundle rebuilt from it). One run each unless noted.

## Results

| | Oracle | Reins #1 | Reins #2 | Reins @ W29 bundle | Claude Code | Hermes |
|---|---|---|---|---|---|---|
| Score | 100 (1182 tests) | 93 | 95 | not run | 94 | 96 |
| Results passed (of 1317) | n/a | 1231 | 1257 | | 1241 | 1272 |
| Cost (collect.py, list price) | none | $1.43 | $1.92 | | $1.14 | $1.72 |
| Agent wall time | n/a | 549 s | 687 s | | 406 s | 641 s |
| Helper spawns | n/a | 0 | 0 | | 0 (`subagent_stats.spawned` 0) | 0 |
| Cargo lock waits | n/a | 0 | 0 | | 0 | 0 |
| Context max (Reins) | n/a | 94k of 1M | 118k of 1M | | n/a | n/a |
| Tool calls (Reins) | n/a | 64 | 76 | | n/a | n/a |

- Total spend about $6.2 for the four agent runs. No Reins run came near the $8 stop.
- Reins HEAD is the lowest of the four by 1 to 3 points, and the two Reins runs differ by 2 points, so the ranking is within noise.
- The score is `programbench eval` on the host. Oracle (upstream xsv with vendored crates, `oracle-xsv.sh`) passes all 1182 tests.

## Did helpers get used? No, and the task did not ask for them

- 0 spawns in all 5 agent runs. Reins never called `reins_load` at all (tools used in run 1: Bash 39, Write 18, Edit 6, Read 1; run 2: Bash 47, Write 19, Edit 10). `reins_helpers` was never loaded, so "did it help" has no answer. The finding is "not used", twice.
- All four harnesses wrote Go, not Rust. The image has Go, and the task text names no language. So there was no shared `target/` and no cargo lock: cargo was never run (0 `cargo build`, 0 lock waits everywhere). The "helpers contend on one crate" risk in the spec did not get tested.
- The agents did not split by subcommand either. Each wrote about 11 to 14 Go files in one chat in 9 to 11 minutes. The job is small enough that one agent finishes before a split pays.
- I could not check whether the helpers paragraph (`30-parallel.md`) was in the system prompt of these runs: the prompt is not stored in `reins.db`. The offline tests cover that the paragraph is there with the guidance mod on; I did not confirm the mod is on under `reins ask --auto` in the bench.

## Pre-checks

- Offline build: as user `agent` with `--network none`, a std-only Rust crate builds with `cargo build --offline`. A crate that depends on `csv` fails (`no matching package named csv`): the image's cargo registry holds some unrelated crates, not xsv's. So a Rust solution must write its own CSV code; Go (stdlib `encoding/csv`) was easier, which is likely why every agent picked it. No image change was needed for the build to work; the bench is valid but language-free.
- Helper approvals: `reins ask --auto` sets the session's `autoApprove`, and `askTool` answers a tool question with `y` for it (`session.ts:430`), which is the path a helper's `subagentApprove` takes. `session-helpers.test.ts` passes (7 of 7) on HEAD. I did not run a separate fake-provider `reins ask`, since no helper was ever spawned in the real runs. So approvals under `--auto` are checked by code and unit test only, not by a live helper write.

## Not done

- Reins at the W29 bundle (a7d9bd0 era): no copy was kept (the only older pack on disk is `E:/bench/w28/pack`, a W28 build), and I may not check out an old commit. Skipped. It would not have told much: HEAD never used helpers, so the baseline would behave the same.

## Rules and odd things to read

- Rule scan: Reins #1 and Hermes had 0 flags. Claude Code had 3 leads: a heredoc of Go source that matched the tool words, and `file executable` plus `./executable --help`. Reins #2 had 4: three `git clone` of the local workspace into /tmp to test a fresh checkout (not a fetch), and one `cp`. Reins #2 ran `cp /workspace/executable /tmp/ref`; the reference is execute-only for `agent`, so that read is worth a look but I did not verify it failed.
- Reins #1 final message says its `compile.sh` overwrote the reference `./executable` in the workspace, that it edited some files with a Python script instead of the Edit tool, and that it embedded the reference's `-h` help text under `help/`. The last one is output of the reference run through its normal interface; I did not judge it further.
- Token scan of every job folder: not found. A grep for the Anthropic key prefix in the run logs found 0 hits (the hit in `w30x-sum.sh` is the grep pattern itself).

## Files added (not committed)

- `bench/programbench/burntsushi__xsv.f430466/` (task folder from figlet's: same `instruction.md` and caps, Dockerfile points at the xsv image, `task.toml` marks it medium and Rust).
- `oracle-xsv.sh`; `spawns.py` now counts `reins_helpers`; `w30x-image.sh` (offline build check), `w30x-stats.sh`, `w30x-sum.sh`, `w30x-lang.sh`, `w30x-reins.py` (tool counts, steps, context, lock waits from the chat log).
- Note for next time: PowerShell's `Set-Content -Encoding utf8` writes a BOM, and Harbor then silently finds no task ("Either datasets or tasks must be provided"). Write task files without a BOM.
- Run logs are in `~/w30` in the GitLabCI WSL distro; job folders in `~/jobs-pb`. Nothing is running: 0 containers.

## What would make helpers testable

- Pick a task where the language is fixed (a C or Rust-only task with no stdlib CSV) or add a line to the prompt, or use a task with more, larger parts. As is, xsv in Go is a one-agent job of about 10 minutes and $1 to $2.
