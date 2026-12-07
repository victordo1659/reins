#!/usr/bin/env bash
# Re-run only the eval for a finished job: evaljob.sh <job-name>   (log: ~/jobs-pb/log-eval-<harness>.txt via launch.sh-style detach)
# Usage: evaljob.sh start|wait <job-name>
here=$(cd "$(dirname "$0")" && pwd)
export PATH="$HOME/.local/bin:$PATH"
job=${2:?usage: evaljob.sh start|wait <job-name>}
log=~/jobs-pb/log-eval-$job.txt
task=${job%%-*}
case $1 in
  run) run=~/jobs-pb/eval-$job; sub=$(ls ~/jobs-pb/$job/*/verifier/submission.tar.gz | head -1)
       rm -rf "$run"; mkdir -p "$run/$task" && cp "$sub" "$run/$task/submission.tar.gz"
       PATH="$here/memshim:$PATH" PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval "$run" 2>&1 | tail -8
       uvx programbench info "$run" 2>&1 | tail -8
       python3 "$here/tests_passed.py" "$run"/*/*.eval.json
       echo "eval exit: done" ;;
  start) : > "$log"; setsid nohup bash "$here/evaljob.sh" run "$job" >"$log" 2>&1 < /dev/null & disown; sleep 5; echo started ;;
  wait) for _ in $(seq 48); do grep -q 'eval exit:' "$log" && { echo DONE; tail -30 "$log"; exit 0; }
          pgrep -f 'evaljob.sh run' >/dev/null || { echo "not running, not finished"; tail -20 "$log"; exit 1; }
          sleep 10; done; echo RUNNING; tail -c 300 "$log" ;;
esac
