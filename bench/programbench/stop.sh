#!/usr/bin/env bash
# Stop a stuck ProgramBench trial: kill Harbor, remove the trial's containers. Prints counts only (never process command lines: they hold the token).
for p in $(pgrep -f 'harbor/bin/python.*harbor run'); do kill -9 "$p"; done
sleep 2
docker ps -a --format '{{.Names}}' | grep -F -e figlet -e hosts-trial | xargs -r docker rm -f >/dev/null
echo "harbor procs: $(pgrep -f 'harbor/bin/python.*harbor run' | wc -l)  containers: $(docker ps -a --format '{{.Names}}' | grep -c -e figlet -e hosts-trial)"
