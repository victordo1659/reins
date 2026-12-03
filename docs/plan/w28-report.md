# W28 pilot report: Terminal-Bench 2.1, Reins vs Claude Code vs Hermes

All runs: claude-sonnet-5-5, medium effort, Claude subscription (OAuth token, never an API key), one container at a time, WSL capped at 3 CPU / 6 GB.
Cost = tokens from each harness's own log, priced with one table (bench/prices.json, Sonnet 5.5 list price). Script: bench/public/collect.py.
Token scan: the token was not found in any job folder (every run).

## Results (every run that reached the agent)

| Task | Reins | Claude Code | Hermes |
|---|---|---|---|
| build-cython-ext (easy, real project) | pass 3m50s $0.124; pass 2m41s $0.090 | pass* $0.145; pass* $0.206 | pass 3m41s $0.162; pass 4m01s $0.208 |
| build-pov-ray (easy, 3D render) | FAIL (wrong archive) 1m18s $0.070; pass 2m55s $0.055 | pass 28s $0.072; pass 54s $0.078 | pass 2m03s $0.127; pass 2m53s $0.123 |
| fix-ocaml-gc (hard, 60 min limit) | pass 10m $0.180 | pass 9m49s $0.137 | pass 10m37s $0.200 |
| make-doom-for-mips (hard, limit x2 = 30 min) | FAIL 2/3 11m31s $0.995 | FAIL 2/3 9m18s $0.814 | FAIL 2/3 12m01s $1.093 |
| Total | 4/6, $1.51 | 5/6, $1.45 | 5/6, $1.91 |

*Claude Code finished build-cython-ext correctly both times but did not exit, so it hit the 15 min agent limit; the hidden tests still passed.

Lost runs (install network errors, not agent runs, redone): Reins npm ECONNRESET (cython try 2), Claude Code installer over 360 s (pov-ray try 2).

## What failed and why

- Reins pov-ray try 1: took the DOS .ZIP source instead of the Unix .TAR.Z; the hidden test compares files byte for byte. Model guess; the task does not say which archive. Claude Code made the same guess in its T0 probe.
- Doom, all three: Doom built and drew a frame matching the reference (2 tests pass). test_vm_execution restarts the VM and needs a frame within 30 s; all three builds were too slow to boot (stdout stops at R_Init). The oracle passes all 3 tests on this same machine, so it is the agents' slow builds (software 64-bit division, branch rewrites), not the laptop. Same miss in all three harnesses: a model limit, not a harness one.

## Reins fixes from this pilot

- 942be64 reins ask: --engine/--model/--effort checked (unknown names stop), --auto (warns; refused with --yes), -- ends flags.
- 1174a86 finder: block names (if, run) in a message are plain English, not suggestions (removed "Suggested: block:if, block:run" from headless runs). Test red without the fix.
- 637e533 bench: Reins install retries npm 3 times; run.sh MULT passes --agent-timeout-multiplier.
- 28811db bench/public: Harbor agents reins_agent.py and hermes_sub.py (OAuth token forwarded; repairs the stock Hermes install step for v0.22.6).

## Verdict

- Reins handles real heavy tasks headless: same pass rate as the others on every task except one archive-format coin flip.
- Cost about even with Claude Code; Hermes about 25% more.
- No harness separated itself; with 1 to 2 tries per task this is a smoke test, not a ranking.
- Next useful step: more hard tasks, 3 tries each, on a machine without the CPU cap.
