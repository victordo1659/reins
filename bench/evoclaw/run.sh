#!/usr/bin/env bash
# One EvoClawBench postskill chain (3 Harbor trials), one task, one harness, on the Claude subscription. Run inside the GitLabCI WSL distro:
#   wsl -d GitLabCI -- bash -c 'mountpoint -q /mnt/e || mount -t drvfs E: /mnt/e; exec bash /mnt/e/coding/reins-wt-w29/bench/evoclaw/run.sh task_22_finance_ledger_reconciliation reins'
# Needs bench/public/dist/reins-ai-*.tgz for "reins" (node bench/public/bundle.mjs on the host). Appends one line to bench/evoclaw/results.jsonl.
set -uo pipefail
task=${1:?usage: run.sh <task_id> <reins|claude-code|hermes>}
harness=${2:?usage: run.sh <task_id> <reins|claude-code|hermes>}
here=$(cd "$(dirname "$0")" && pwd)
export PATH="$HOME/.local/bin:$PATH"
export PYTHONPATH="$here/../public/harbor${PYTHONPATH:+:$PYTHONPATH}"
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN

tokfile=~/.reins-bench/claude-token
[ -s "$tokfile" ] || { echo "No token file at $tokfile"; exit 2; }
CLAUDE_CODE_OAUTH_TOKEN=$(<"$tokfile")
export CLAUDE_CODE_OAUTH_TOKEN
export CLAUDE_FORCE_OAUTH=1   # Claude Code: use the subscription token, not an API key

python3 "$here/drive.py" "$task" "$harness" ${3:+"$3"}   # optional stage 1|2|3: one phase per call
