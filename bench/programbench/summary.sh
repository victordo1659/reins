#!/usr/bin/env bash
# One run's numbers: collect.py row, spawns and rule scan, eval counts. Usage: summary.sh <job dir name under ~/jobs-pb> <harness>
here=$(cd "$(dirname "$0")" && pwd)
j=${1:?job dir}; h=${2:?harness}
python3 "$here/../public/collect.py" ~/jobs-pb | grep -F -e '| Task |' -e '|---|' -e "$j"
python3 "$here/spawns.py" ~/jobs-pb/"$j" "$h"
python3 "$here/tests_passed.py" ~/jobs-pb/eval-"$j"/*/*.eval.json
python3 - ~/jobs-pb/eval-"$j"/*/*.eval.json <<'EOF'
import json, sys
d = json.load(open(sys.argv[1]))
print('eval warnings:', d.get('warnings'), 'branch errors:', d.get('test_branch_errors'), 'error:', d.get('error_code'))
EOF
