#!/usr/bin/env bash
# One ProgramBench task, one harness, on the Claude subscription, agent phase behind a host allowlist.
# Run inside the GitLabCI WSL distro:
#   wsl -d GitLabCI -- bash -c 'mountpoint -q /mnt/e || mount -t drvfs E: /mnt/e; exec bash /mnt/e/coding/reins-wt-w29/bench/programbench/run.sh reins'
# Env: TASK (task folder name, default the figlet task), ALLOW (comma list of extra agent hosts), MULT (agent timeout multiplier).
# Needs bench/public/dist/reins-ai-*.tgz for "reins" (node bench/public/bundle.mjs on the host).
set -uo pipefail
harness=${1:?usage: run.sh <reins|claude-code|hermes>}
task=${TASK:-cmatsuoka__figlet.202a0a8}
here=$(cd "$(dirname "$0")" && pwd)
export PATH="$HOME/.local/bin:$PATH"
export PYTHONPATH="$here/harbor:$here/../public/harbor${PYTHONPATH:+:$PYTHONPATH}"
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN

tokfile=~/.reins-bench/claude-token
[ -s "$tokfile" ] || { echo "No token file at $tokfile"; exit 2; }
CLAUDE_CODE_OAUTH_TOKEN=$(<"$tokfile")
export CLAUDE_CODE_OAUTH_TOKEN
export CLAUDE_FORCE_OAUTH=1   # Claude Code: use the subscription token, not an API key

case $harness in
  reins)       agent=(-a pb_reins:PbReins) ;;
  claude-code) agent=(-a claude-code --effort medium --ak version=2.1.332) ;;
  hermes)      agent=(-a pb_hermes:PbHermes --ak version=v0.22.6) ;;
  *) echo "Unknown harness: $harness"; exit 2 ;;
esac
allow=()
for h in $(echo "${ALLOW:-}" | tr ',' ' '); do allow+=(--allow-agent-host "$h"); done

job="$task-$harness-$(date +%m%d-%H%M%S)"
# The job name must contain -<harness>- for collect.py.
harbor run -p "$here/$task" -n 1 -k 1 -o ~/jobs-pb --job-name "$job" \
  "${agent[@]}" -m anthropic/claude-sonnet-5-5 "${allow[@]}" ${MULT:+--agent-timeout-multiplier "$MULT"} \
  --agent-setup-timeout-multiplier 4   # the image's apt mirror (snapshot.ubuntu.com) was slow and flaky on 2026-12-04; setup is not in the 60 min cap
status=$?
jobdir=~/jobs-pb/$job

# The token must not be in any file Harbor wrote. The token goes to grep through a pipe, not the command line.
if grep -rqF -f <(printf %s "$CLAUDE_CODE_OAUTH_TOKEN") "$jobdir"; then
  echo "TOKEN SCAN: FOUND in $jobdir"
else
  echo "TOKEN SCAN: not found"
fi

# Score on the host: programbench eval needs the Docker socket, so it runs here, not in the task.
sub=$(ls "$jobdir"/*/verifier/submission.tar.gz 2>/dev/null | head -1)
if [ -n "$sub" ] && [ "$task" = cmatsuoka__figlet.202a0a8 ]; then
  iid=${task}
  run=~/jobs-pb/eval-$job
  mkdir -p "$run/$iid" && cp "$sub" "$run/$iid/submission.tar.gz"
  PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval "$run" 2>&1 | tail -8
  uvx programbench info "$run" 2>&1 | tail -8
  python3 "$here/tests_passed.py" "$run"/*/*.eval.json
else
  echo "No submission.tar.gz, no eval"
fi
python3 "$here/spawns.py" "$jobdir" "$harness"
echo "job: $jobdir  harbor exit: $status"
exit $status
