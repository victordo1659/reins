#!/usr/bin/env bash
# No-model proof of the agent-phase allowlist. Run in the GitLabCI WSL distro:
#   wsl -d GitLabCI -- bash -c 'mountpoint -q /mnt/e || mount -t drvfs E: /mnt/e; exec bash /mnt/e/coding/reins-wt-w29/bench/programbench/netprobe.sh [urls] [extra --allow-agent-host hosts, comma separated]'
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
export PATH="$HOME/.local/bin:$PATH"
export PYTHONPATH="$here/harbor${PYTHONPATH:+:$PYTHONPATH}"
urls=${1:-https://github.com,https://pypi.org,https://api.anthropic.com,https://example.com}
extra=()
for h in $(echo "${2:-}" | tr ',' ' '); do extra+=(--allow-agent-host "$h"); done
job="netprobe-$(date +%m%d-%H%M%S)"
harbor run -p "$here/cmatsuoka__figlet.202a0a8" -n 1 -k 1 -o ~/jobs-pb --job-name "$job" \
  -a netprobe:NetProbe --ak "urls=$urls" "${extra[@]}"
echo "job: ~/jobs-pb/$job"
ls -la ~/jobs-pb/"$job"/*/verifier/
cat ~/jobs-pb/"$job"/*/agent/netprobe.txt
