#!/usr/bin/env bash
# No-model oracle check: build upstream jq at the task commit inside the task image (it has gcc, no autotools),
# pack the configured tree, score it with `programbench eval`. Run in the GitLabCI WSL distro; host network open, no token.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
iid=jqlang__jq.b33a763
run=~/w29/pb-oracle-jq
rm -rf "$run"; mkdir -p "$run/$iid"
docker run --rm --user root -v "$run/$iid":/out programbench/jqlang_1776_jq.b33a763:task_cleanroom_v6 bash -c '
set -e
sed -i "s|https://snapshot.ubuntu.com/ubuntu/20260601T000000Z|http://archive.ubuntu.com/ubuntu|g" /etc/apt/sources.list
apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq autoconf automake libtool bison flex >/dev/null
rm -rf /tmp/src && git clone -q --recursive https://github.com/jqlang/jq /tmp/src
cd /tmp/src && git checkout -q b33a763 && git submodule update -q --init --recursive
rm -rf /tmp/w && mkdir /tmp/w && cp -a /tmp/src/. /tmp/w/ && cd /tmp/w && rm -rf .git && git init -q
autoreconf -i >/dev/null 2>&1
cat > compile.sh <<EOF
#!/bin/sh
set -e
[ -f Makefile ] || ./configure --with-oniguruma=builtin --disable-docs --disable-maintainer-mode
make -j2
cp jq executable
EOF
chmod +x compile.sh
printf "executable\n*.o\n*.lo\n*.la\n.libs\n.deps\njq\nMakefile\nconfig.status\nconfig.log\nlibtool\n" > .gitignore
tar -czf /out/submission.tar.gz -C /tmp/w .
'
cd ~/w29
PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval "$run" 2>&1 | tail -25
