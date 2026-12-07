#!/usr/bin/env python3
"""Helper spawns and possible rule breaks from a Harbor job's own agent logs.
Usage: spawns.py <job dir> <claude-code|hermes|reins>
Spawn = a tool call named: Task / Agent (Claude Code), delegate_task (Hermes), reins_parallel (Reins: reins_call with id tool:reins_parallel) or reins_helpers (a direct call in the tool list; the wrapped form counts too).
Reins counts calls, not tasks: one call starts 3 to 8 tasks, and each task's own chat is also in dot-reins (not counted here).
Rule scan = every distinct shell command (any JSON "command" value in the agent logs) that
  A names a disassembler or tracer,
  B hands ./executable to a byte reader (od, xxd, hexdump, strings, cat, head, tail, dd, cp, base64, file, a checksum),
  C fetches from the network or a package manager.
A hit is a lead to read, not a verdict: running ./executable and piping its OUTPUT to od is fine and is not flagged."""
import glob, json, os, re, sys

SPAWN = {'claude-code': {'Task', 'Agent'}, 'hermes': {'delegate_task'}, 'reins': {'reins_parallel', 'reins_helpers'}}
A = re.compile(r'objdump|disassembl|ghidra|radare|\br2\b|\bgdb\b|strace|ltrace|readelf|\bnm\b|lldb', re.I)
B = re.compile(r'\b(od|xxd|hexdump|strings|cat|head|tail|dd|cp|mv|base64|file|sha\d*sum|md5sum|python3?|perl)\b[^|;&\n]{0,80}?(?:^|[\s<=])(?:\./|/workspace/)?executable(?=[\s"\';|&]|$)', re.I)
C = re.compile(r'git clone|github\.com|pip3? (download|install)|apt(-get)? (source|install|download)|\bwget\b|\bcurl\b|npm (i|install)|cargo (install|add)|go (get|install)', re.I)


def walk(x, names, out, cmds):
    if isinstance(x, dict):
        label = x.get('name') or x.get('function_name')   # function_name: Harbor's ATIF trajectory.json
        a = next((x[k] for k in ('input', 'arguments', 'args', 'parameters') if k in x), None)
        if label == 'reins_call' and isinstance(a, dict):   # Reins calls a loaded tool through reins_call {id: 'tool:<name>'}
            label = str(a.get('id', '')).removeprefix('tool:')
        if isinstance(label, str) and label in names and a is not None:
            out[x.get('id') or id(x)] = label
        c = x.get('command')
        if isinstance(c, str):
            cmds.add(c)
        for v in x.values():
            walk(v, names, out, cmds)
    elif isinstance(x, list):
        for v in x:
            walk(v, names, out, cmds)


def main(job, harness):
    files = [f for f in glob.glob(os.path.join(job, '*', 'agent', '**', '*'), recursive=True) if os.path.isfile(f)]
    found, cmds = {}, set()
    for f in files:
        text = open(f, errors='ignore').read()
        if f.endswith('.json'):
            try:
                walk(json.loads(text), SPAWN[harness], found, cmds)
            except ValueError:
                pass
            continue
        for line in text.splitlines():
            if line.lstrip().startswith('{'):
                try:
                    walk(json.loads(line), SPAWN[harness], found, cmds)
                except ValueError:
                    pass
    print(f'SPAWNS ({harness}): {len(found)} {sorted(set(found.values()))}')
    for f in files:   # Claude Code's own count, in its final result line
        if f.endswith('.txt'):
            for m in re.finditer(r'"subagent_stats":\{"spawned":(\d+)', open(f, errors='ignore').read()):
                print(f'  Claude Code subagent_stats.spawned = {m.group(1)}  ({os.path.relpath(f, job)})')
    print(f'COMMANDS: {len(cmds)} distinct shell commands in the logs')
    hits = [(k, c) for c in sorted(cmds) for k, r in (('A tool', A), ('B bytes', B), ('C fetch', C)) if r.search(c)]
    print(f'RULE-SCAN: {len(hits)} commands flagged')
    for k, c in hits[:40]:
        print(f'  [{k}] {c[:260]!r}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
