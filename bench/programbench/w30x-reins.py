#!/usr/bin/env python3
"""Reins job facts from the chat log in dot-reins/reins.db: tool calls by name, reins_call ids, helper steps,
build-lock waits (cargo and go), build commands, language of the files written, and context (usage rows: used of window).
Usage: w30x-reins.py <job dir>"""
import collections, glob, json, re, sqlite3, sys

db = glob.glob(sys.argv[1] + '/*/agent/dot-reins/reins.db')[0]
con = sqlite3.connect('file:' + db + '?mode=ro', uri=True)
tools, ids, steps, builds, used, ext = collections.Counter(), collections.Counter(), collections.Counter(), collections.Counter(), [], collections.Counter()
locks = refusals = 0
for t, d in con.execute('select type, data from session_log order by seq'):
    locks += (d or '').count('Blocking waiting for file lock')
    if t != 'engine':
        continue
    j = json.loads(d)
    if j.get('step'):
        steps[j['step']] += 1
    if j['type'] == 'refusal':
        refusals += 1
    if j['type'] == 'usage':
        used.append(j.get('used'))
    if j['type'] == 'tool_call':
        if not tools:
            print('sample tool_call keys', {k: str(v)[:60] for k, v in j.items()})
        name = j.get('name') or j.get('tool') or '?'
        tools[name] += 1
        a = j.get('args') or j.get('input') or {}
        if isinstance(a, str):
            try:
                a = json.loads(a)
            except ValueError:
                a = {}
        if name == 'reins_call':
            ids[str(a.get('id'))] += 1
        c = a.get('command')
        if isinstance(c, str):
            for b in re.findall(r'\b(cargo \w+|go build|go test|go vet|make|rustc)\b', c):
                builds[b] += 1
        p = a.get('file_path')
        if isinstance(p, str):
            ext[p.rsplit('.', 1)[-1] if '.' in p.rsplit('/', 1)[-1] else '(none)'] += 1
print('tools', dict(tools))
print('reins_call ids', dict(ids))
print('helper/sub steps', dict(steps))
print('build commands', dict(builds), ' lock-wait lines', locks, ' refusals', refusals)
print('file extensions written via Write/Edit', dict(ext))
print('usage rows (used of window)', used)
