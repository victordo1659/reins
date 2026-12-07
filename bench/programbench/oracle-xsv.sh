#!/usr/bin/env bash
# No-model oracle check: build upstream xsv at the task commit inside the task image (it has cargo),
# vendor its crates so the eval build needs no network, pack the tree, score it with `programbench eval`.
# Run in the GitLabCI WSL distro; host network open, no token.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
iid=burntsushi__xsv.f430466
run=~/w30/pb-oracle-xsv
rm -rf "$run"; mkdir -p "$run/$iid"
docker run --rm --user root -v "$run/$iid":/out programbench/burntsushi_1776_xsv.f430466:task_cleanroom_v6 bash -c '
set -e
rm -rf /tmp/src && git clone -q https://github.com/BurntSushi/xsv /tmp/src
cd /tmp/src && git checkout -q f4304660231d7907798e831411871d2679d335c3
rm -rf /tmp/w && mkdir /tmp/w && cp -a /tmp/src/. /tmp/w/ && cd /tmp/w && rm -rf .git && git init -q
mkdir -p .cargo && cargo vendor --locked > .cargo/config.toml
cat > compile.sh <<EOF
#!/bin/sh
set -e
cargo build --release --offline -j1
cp target/release/xsv executable
EOF
chmod +x compile.sh
printf "executable\ntarget\n" > .gitignore
tar -czf /out/submission.tar.gz -C /tmp/w .
'
cd ~/w30
PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval "$run" 2>&1 | tail -25
uvx programbench info "$run" 2>&1 | tail -8
