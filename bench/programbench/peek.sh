#!/usr/bin/env bash
# What tools does a task image have? usage: peek.sh <image>
docker run --rm --user root "$1" bash -c '
for t in gcc g++ cc clang tcc make python3 perl rustc cargo go node; do printf "%s: " $t; command -v $t || echo no; done
ls -la /workspace; wc -c /workspace/*.md; head -3 /etc/apt/sources.list'
