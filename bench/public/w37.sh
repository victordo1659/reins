#!/usr/bin/env bash
# W37 bench: 3 passes x 3 tasks x 3 harnesses = 27 trials. The harness order rotates left each pass.
# Run in the same WSL distro as run.sh. DRY=1 prints the trials and runs nothing.
set -uo pipefail
unset MULT   # no multiplier: the bench runs at the real time limits
here=$(cd "$(dirname "$0")" && pwd)
run=$here/run.sh
out=${W37_OUT:-$HOME/jobs-w37}
tasks=(build-cython-ext build-pov-ray fix-ocaml-gc)
harnesses=(reins hermes claude-code)
[ -n "${DRY:-}" ] || mkdir -p "$out"

for pass in 1 2 3; do
  r=$((pass - 1))
  order=("${harnesses[@]:r}" "${harnesses[@]:0:r}")
  for task in "${tasks[@]}"; do
    for h in "${order[@]}"; do
      if [ -n "${DRY:-}" ]; then
        echo "pass $pass: OUT=$out $run $task $h"
        continue
      fi
      log=$(IMAGES=/mnt/e/bench/w37/images OUT=$out bash "$run" "$task" "$h" | tee /dev/stderr)
      code=$?   # pipefail: the exit code of run.sh, not of tee
      scan=$(grep -m1 '^TOKEN SCAN' <<<"$log")
      echo "$(date '+%F %T') $task $h exit=$code ${scan:-TOKEN SCAN: missing}" >> "$out/w37.log"
      if [[ $scan == *FOUND* ]]; then
        echo "TOKEN SCAN: FOUND, stopping the bench"
        exit 3
      fi
    done
  done
done
