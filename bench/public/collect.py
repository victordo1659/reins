#!/usr/bin/env python3
"""W28 pilot: one row per Harbor trial in ~/jobs, tokens priced with one table (bench/prices.json).
Each harness's own log is read, since Harbor fills token fields only for Claude Code:
  Claude Code: agent/sessions/**/*.jsonl, message.usage, one row per message id.
  Reins: agent/dot-reins/conversations/*.jsonl, "usage" per model call.
  Hermes: agent/hermes-session.jsonl, the session totals.
Run in the GitLabCI WSL distro: python3 collect.py [jobs dir]  (prints a markdown table)."""
import glob, json, os, sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
PRICE = json.load(open(os.path.join(HERE, '..', 'prices.json')))['claude-sonnet-5-5']


def secs(r, key):
    t = r.get(key) or {}
    a, b = t.get('started_at'), t.get('finished_at')
    return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds() if a and b else None


def usage(trial, harness):
    u = dict(input=0, cacheRead=0, cacheWrite=0, output=0)
    a = os.path.join(trial, 'agent')
    if harness == 'reins':
        for f in glob.glob(os.path.join(a, 'dot-reins', 'conversations', '*.jsonl')):
            for line in open(f, errors='ignore'):
                x = json.loads(line).get('usage') if '"usage"' in line else None
                if x:
                    for k in u: u[k] += x.get(k, 0) or 0
    elif harness == 'claude-code':
        seen = {}
        for f in glob.glob(os.path.join(a, 'sessions', '**', '*.jsonl'), recursive=True):
            for line in open(f, errors='ignore'):
                m = json.loads(line).get('message') if '"usage"' in line else None
                if isinstance(m, dict) and m.get('usage'):
                    seen[m.get('id')] = m['usage']   # a message is logged once per content block; its usage once
        for x in seen.values():
            u['input'] += x.get('input_tokens', 0); u['output'] += x.get('output_tokens', 0)
            u['cacheRead'] += x.get('cache_read_input_tokens', 0); u['cacheWrite'] += x.get('cache_creation_input_tokens', 0)
    elif harness == 'hermes':
        f = os.path.join(a, 'hermes-session.jsonl')
        if os.path.exists(f):
            # ProgramBench's Hermes install makes one tiny warm-up call: skip sessions that started before the agent phase.
            t0 = (json.load(open(os.path.join(trial, 'result.json'))).get('agent_execution') or {}).get('started_at')
            t0 = datetime.fromisoformat(t0).timestamp() if t0 else 0
            for line in open(f, errors='ignore'):
                d = json.loads(line)
                if (d.get('started_at') or t0) < t0:
                    continue
                u['input'] += d.get('input_tokens', 0) or 0; u['output'] += d.get('output_tokens', 0) or 0
                u['cacheRead'] += d.get('cache_read_tokens', 0) or 0; u['cacheWrite'] += d.get('cache_write_tokens', 0) or 0
    cost = (u['input'] * PRICE['input'] + u['cacheRead'] * PRICE['cachedInput'] + u['cacheWrite'] * PRICE['cacheWrite'] + u['output'] * PRICE['output']) / 1e6
    return u, cost


def main():
    jobs = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/jobs')
    rows = []
    for r_path in sorted(glob.glob(os.path.join(jobs, '*', '*', 'result.json'))):
        r = json.load(open(r_path))
        harness = next((h for h in ('claude-code', 'hermes', 'reins') if f'-{h}-' in r_path), None)
        if not harness or r.get('agent_execution') is None:
            continue   # not a pilot run, or the agent never started (an install failure)
        u, cost = usage(os.path.dirname(r_path), harness)
        reward = ((r.get('verifier_result') or {}).get('rewards') or {}).get('reward')
        exc = (r.get('exception_info') or {}).get('exception_type', '')
        rows.append((r['task_name'].split('/')[-1], harness, reward, exc, secs(r, 'agent_execution'), u, cost, os.path.basename(os.path.dirname(os.path.dirname(r_path)))))
    print('| Task | Harness | Reward | Agent s | Input | Cache read | Cache write | Output | $ (one table) | Job |')
    print('|---|---|---|---|---|---|---|---|---|---|')
    for t, h, rew, exc, s, u, c, job in rows:
        print(f"| {t} | {h} | {rew}{' ' + exc if exc else ''} | {s:.0f} | {u['input']} | {u['cacheRead']} | {u['cacheWrite']} | {u['output']} | {c:.4f} | {job} |")


if __name__ == '__main__':
    main()
