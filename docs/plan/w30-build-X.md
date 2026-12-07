# W30 X: Task 5 of docs/plan/w30-plan.md (xsv bench for helpers)

You are a builder for Reins (worktree E:/coding/reins-wt-w29, branch feat/w30-lean, HEAD 5c6a599: Tasks 1 to 4b plus fix D are committed). Read `docs/plan/w30-plan.md` Task 5 and `docs/plan/w30-spec.md` section 2 first and follow them. The owner already approved the spend: do not ask.

Rules:
- Do NOT git add, commit, stash, checkout or reset. You may add files under `bench/programbench/` and edit `bench/programbench/spawns.py`; touch no `packages/` source. If a Reins bug blocks the bench (for example helper approvals hang under `reins ask`), stop, write it up with the evidence, and do not work around it in source.
- Never list processes (`ps`, `top`, `/proc/*/cmdline`, docker inspect env) and never print env vars or credential files: a token leaked that way before. Grep your outputs for `sk-ant` before finishing.
- One Docker container at a time; WSL is capped at 3 CPU / 6 GB and the owner uses the PC (keep `make -j1` / `cargo -j1` where you control it). WSL usage: `wsl -d GitLabCI -- bash -c 'mountpoint -q /mnt/e || mount -t drvfs E: /mnt/e; exec bash /mnt/e/bench/w30/<script>.sh'`; scripts with LF line ends; long runs in the background with a log you poll.
- Rebuild the Reins bench bundle from HEAD first: `/d/nodejs/node bench/public/bundle.mjs` in the worktree.
- Earlier patterns to copy: bench/programbench (figlet and jq tasks, harbor/pb_reins.py, pb_hermes.py, launch.sh, evaljob.sh, spawns.py), docs/plan/w29-report-P.md and w29-extra-J.md, E:/bench/w29/jq-reins2.sh.

Runs, in order: pre-checks (offline build, helper approvals), oracle, Reins (HEAD) x2, Reins at the W29 bundle (a7d9bd0-era bundle, if you kept a copy; else say so) x1, Claude Code x1, Hermes x1 (Hermes is the main competitor: always capture its cost). Stop if a single Reins run tops $8. Total cap about $35.

Report to `docs/plan/w30-report-X.md` (plain words, short bullets, no em dashes): per run score, tests passed, cost, wall time, helper spawns (how many, what tasks), cargo lock waits, context max; whether helpers were used at all and helped. Results first.
