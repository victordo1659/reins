#!/usr/bin/env bash
# One Terminal-Bench 2.1 task, one harness, on the Claude subscription. Run inside the GitLabCI WSL distro:
#   wsl -d GitLabCI -- bash -c 'mountpoint -q /mnt/e || mount -t drvfs E: /mnt/e; exec bash /mnt/e/<repo>/bench/public/run.sh build-cython-ext reins'
# Needs bench/public/dist/reins-ai-*.tgz for "reins" (node bench/public/bundle.mjs on the host).
set -uo pipefail
task=${1:?usage: run.sh <task> <reins|claude-code|hermes>}
harness=${2:?usage: run.sh <task> <reins|claude-code|hermes>}
here=$(cd "$(dirname "$0")" && pwd)
export PATH="$HOME/.local/bin:$PATH"
export PYTHONPATH="$here/harbor${PYTHONPATH:+:$PYTHONPATH}"
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN
OUT=${OUT:-$HOME/jobs}   # job folder; w37.sh sets it

tokfile=~/.reins-bench/claude-token
[ -s "$tokfile" ] || { echo "No token file at $tokfile"; exit 2; }
CLAUDE_CODE_OAUTH_TOKEN=$(<"$tokfile")
export CLAUDE_CODE_OAUTH_TOKEN
export CLAUDE_FORCE_OAUTH=1   # Claude Code: use the subscription token, not an API key

case $harness in
  reins)       agent=(-a reins_agent:ReinsAgent) ;;
  claude-code) agent=(-a claude-code --effort medium --ak version=2.1.332) ;;
  hermes)      agent=(-a hermes_sub:HermesSub --ak version=v0.22.6) ;;
  *) echo "Unknown harness: $harness"; exit 2 ;;
esac

job="$task-$harness-$(date +%m%d-%H%M%S)"
harbor run -p ~/tb21/terminal-bench-2-1 -i "$task" -n 1 -k 1 -o "$OUT" --job-name "$job" \
  "${agent[@]}" -m anthropic/claude-sonnet-5-5 --ek keep_containers=true --agent-setup-timeout-multiplier 3 ${MULT:+--agent-timeout-multiplier "$MULT"}
status=$?

# The token must not be in any file Harbor wrote. The token goes to grep through a pipe, not the command line.
if grep -rqF -f <(printf %s "$CLAUDE_CODE_OAUTH_TOKEN") "$OUT/$job"; then
  echo "TOKEN SCAN: FOUND in $OUT/$job"
else
  echo "TOKEN SCAN: not found"
fi

# Copy the pov-ray render out of the kept container, then remove the container.
trial=$(ls "$OUT/$job" | grep -- "^$task" | head -1 | tr 'A-Z' 'a-z')
if [ -n "$trial" ]; then
  box=$(docker ps -a --format '{{.Names}}' | grep -F -- "$trial" | head -1)
  if [ "$task" = build-pov-ray ] && [ -n "$box" ]; then
    mkdir -p "${IMAGES:-/mnt/e/bench/w28/images}"
    docker cp "$box:/app/illum1.png" "${IMAGES:-/mnt/e/bench/w28/images}/$task-$harness-$(date +%s).png" || echo "No illum1.png in the container"
  fi
  docker ps -a --format '{{.Names}}' | grep -F -- "$trial" | xargs -r docker rm -f >/dev/null
fi
echo "job: $OUT/$job  harbor exit: $status"
exit $status
