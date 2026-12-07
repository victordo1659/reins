#!/usr/bin/env python3
"""Print the shell commands of a conversation log in order, each cut to N chars. Usage: cmds.py <jsonl or dir of jsonl> [N] [grep]"""
import glob, json, os, sys

path, n = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 200
pat = sys.argv[3] if len(sys.argv) > 3 else ''
files = sorted(glob.glob(os.path.join(path, '**', '*.jsonl'), recursive=True)) if os.path.isdir(path) else [path]
i = 0
for f in files:
    for line in open(f, errors='ignore'):
        try:
            d = json.loads(line)
        except ValueError:
            continue
        for b in (d.get('blocks') or (d.get('message') or {}).get('content') or []):
            if isinstance(b, dict) and b.get('type') in ('tool_call', 'tool_use'):
                a = b.get('args') or b.get('input') or {}
                i += 1
                s = a.get('command') if isinstance(a, dict) and 'command' in a else json.dumps(a)
                if pat in s:
                    print(f'{i:3} {b.get("name")}: {s[:n]!r}')
