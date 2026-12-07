#!/usr/bin/env bash
# No-model oracle check: build upstream figlet by hand, pack it, score it with `programbench eval`.
# Run in the GitLabCI WSL distro. Host network is open here, so this is harness-free and needs no token.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
iid=cmatsuoka__figlet.202a0a8
run=~/w29/pb-oracle
rm -rf "$run" ~/w29/pb-oracle-src; mkdir -p "$run/$iid"
git clone -q https://github.com/cmatsuoka/figlet ~/w29/pb-oracle-src
git -C ~/w29/pb-oracle-src checkout -q 202a0a8110650a943f1125f536b3bb455cf72ee1
cd ~/w29/pb-oracle-src
rm -rf .git; git init -q
cat > compile.sh <<'EOF'
#!/bin/sh
set -e
make clean >/dev/null 2>&1 || true
make figlet DEFAULTFONTDIR=fonts
cp figlet executable
EOF
chmod +x compile.sh
printf 'executable\n*.o\nfiglet\nchkfont\nfigurine\nshowfigfonts\n' > .gitignore
git add -A; git -c user.name=o -c user.email=o@o commit -qm oracle
tar -czf "$run/$iid/submission.tar.gz" -C . .
cd ~/w29
PROGRAMBENCH_DOCKER_CPUS=2 uvx programbench eval "$run" 2>&1 | tail -25
