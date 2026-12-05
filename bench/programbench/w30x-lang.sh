#!/usr/bin/env bash
# Which build tool each harness's agent used, from its own logs (counts of words only).
for j in "$@"; do
  d=~/jobs-pb/$j
  echo "$j: go build $(grep -rho 'go build' "$d"/*/agent 2>/dev/null | wc -l), cargo build $(grep -rho 'cargo build' "$d"/*/agent 2>/dev/null | wc -l), lock waits $(grep -rho 'Blocking waiting for file lock' "$d"/*/agent 2>/dev/null | wc -l)"
done
