#!/usr/bin/env bash
# w30x-sum.sh <harness> <job name>: score lines from the run log, spawns, collect row, wall time, lock waits.
h=$1; job=$2
cp ~/jobs-pb/log-$h.txt ~/w30/log-$h-$job.txt
grep -E 'Score|passed of|SPAWNS|spawned|TOKEN SCAN|xsv.f430466 +[0-9✅]' ~/w30/log-$h-$job.txt | head -12
bash /mnt/e/coding/reins-wt-w29/bench/programbench/w30x-stats.sh "$job" 2>&1 | sed -n '/== collect/,$p'
grep -c 'sk-ant' ~/w30/log-$h-$job.txt
