#!/usr/bin/env bash
# The tool that drives this machine allows a foreground command only 10 minutes, and kills a backgrounded one 10 minutes later,
# but a run takes up to 70. So: `launch.sh start <harness>` starts run.sh detached (log in ~/jobs-pb/log-<harness>.txt),
# and `launch.sh wait <harness>` blocks up to 9 minutes and prints the log's last lines. Repeat `wait` until it prints DONE.
here=$(cd "$(dirname "$0")" && pwd)
log=~/jobs-pb/log-${2:?usage: launch.sh start|wait <harness>}.txt
case $1 in
  start) mkdir -p ~/jobs-pb; : > "$log"
         setsid nohup bash "$here/run.sh" "$2" >"$log" 2>&1 < /dev/null &
         disown; sleep 15; echo "started $2; run.sh alive: $(pgrep -f 'programbench/run.sh' | wc -l); log bytes: $(wc -c < "$log")" ;;
  wait)  for _ in $(seq 48); do grep -q 'harbor exit:' "$log" && { echo DONE; tail -45 "$log"; exit 0; }
           pgrep -f 'programbench/run.sh' >/dev/null || { echo "run.sh is not running and never finished"; tail -20 "$log"; exit 1; }
           sleep 10; done
         echo "RUNNING: $(tail -c 300 "$log" | tr '\r' '\n' | tail -2)" ;;
esac
