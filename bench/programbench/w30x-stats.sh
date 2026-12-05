#!/usr/bin/env bash
# w30x-stats.sh <job name>: cost (collect.py), wall time, cargo lock waits, tool-call counts, log layout. Prints no env and no secrets.
job=${1:?job name}
d=~/jobs-pb/$job
cp ~/jobs-pb/log-*.txt ~/w30/ 2>/dev/null
echo "== layout"; find "$d" -maxdepth 4 -not -path '*/verifier/*' | head -30
echo "== collect"; python3 /mnt/e/coding/reins-wt-w29/bench/public/collect.py ~/jobs-pb 2>&1 | grep -E "$job|harness|cost|Cost" | head -8
echo "== wall"; python3 - "$d" <<'EOF'
import json, glob, sys
for f in glob.glob(sys.argv[1] + '/*/result.json'):
    r = json.load(open(f))
    ae = r.get('agent_execution') or {}
    print(f.split('/')[-2], ae.get('started_at'), ae.get('finished_at'))
EOF
echo "== cargo lock waits (count of lines)"; grep -rhc "Blocking waiting for file lock" "$d"/*/agent 2>/dev/null | paste -sd+ | bc
echo "== cargo builds"; grep -rhoE '"command": ?"[^"]*cargo (build|test|check)[^"]*"' "$d"/*/agent 2>/dev/null | wc -l
