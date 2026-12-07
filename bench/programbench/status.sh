#!/usr/bin/env bash
# Progress of the newest job for a harness: sizes only, no command lines. Usage: status.sh <harness>
h=${1:?harness}
d=$(ls -td ~/jobs-pb/cmatsuoka*-"$h"-* 2>/dev/null | grep -v eval | head -1)
echo "job: $d"
ls -la ~/jobs-pb/log-"$h".txt
echo "run.sh alive: $(pgrep -f 'programbench/run.sh' | wc -l)  harbor alive: $(pgrep -f 'harbor/bin/python.*harbor run' | wc -l)"
for f in "$d"/*/agent/claude-code.txt "$d"/*/agent/reins.txt "$d"/*/agent/hermes.txt; do [ -f "$f" ] && { ls -la "$f"; echo "lines: $(wc -l < "$f")"; }; done
echo "containers: $(docker ps --format '{{.Names}}' | grep -c figlet)"
date
