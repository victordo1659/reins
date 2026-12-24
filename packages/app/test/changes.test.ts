import { describe, it, expect } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { agentRows } from '../src/agents.js';
import { branchJobs, diffLines, inPool } from '../src/changes.js';
import type { ParallelView } from '../src/parallel.js';
import { initial, reduceAll } from '../src/state.js';

let seq = 0;
const created = (sid: string, cwd: string): LogRow => ({ sessionId: sid, seq: ++seq, ts: 1, type: 'session_created', data: { cwd, title: sid } });
const state = (...rows: LogRow[]) => reduceAll(initial(), rows, 0);
const task = (sid: string): ParallelView => ({
  id: 'p1', title: 'Run', createdAt: 1, tasks: [{ name: 'core', sessionId: sid }], ended: false,
  job: { repo: '/r', branch: 'par/main', head: 'h', folder: '/f', words: '', merged: [], notMerged: [], gateResult: 'not run', tasks: [{ name: 'core', branch: 'par/core', dir: '/d', playbook: 'tdd' }] },
} as ParallelView);

describe('diffLines', () => {
  it('classes lines add, del and hunk; the file header is left out', () => {
    const text = 'diff --git a/a.txt b/a.txt\nindex 1..2 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@ fn\n keep\n-old\n+new\n\\ No newline at end of file\n';
    expect(diffLines(text)).toEqual([
      { cls: 'hunk', text: '@@ -1,2 +1,2 @@ fn' },
      { cls: 'ctx', text: ' keep' },
      { cls: 'del', text: '-old' },
      { cls: 'add', text: '+new' },
      { cls: 'ctx', text: '\\ No newline at end of file' },
    ]);
  });
  it('a line of the body that starts with two dashes is still a deletion', () => {
    expect(diffLines('@@ -1 +1 @@\n--- x\n+++ y\n')).toEqual([{ cls: 'hunk', text: '@@ -1 +1 @@' }, { cls: 'del', text: '--- x' }, { cls: 'add', text: '+++ y' }]);
  });
  it('no trailing empty line; nothing in, nothing out', () => {
    expect(diffLines('')).toEqual([]);
    expect(diffLines('@@ -1 +1 @@\n+a\n').length).toBe(2);
  });
  it('a hidden character is shown, a tab is kept', () => {
    expect(diffLines('@@ -1 +1 @@\n+a\u001bb\tc\n')[1]!.text).toBe('+a<U+001B>b\tc');
  });
  it('a Windows line end is not shown, a carriage return inside a line is', () => {
    expect(diffLines('@@ -1,2 +1,2 @@\r\n keep\r\n-old\r\n+new\rer\r\n').map((l) => l.text)).toEqual(['@@ -1,2 +1,2 @@', ' keep', '-old', '+new<U+000D>er']);
  });
});

describe('branchJobs', () => {
  it('one call per folder; a parallel task needs none', () => {
    const st = state(created('a', '/w/x'), created('b', '/w/x'), created('c', '/w/y'), created('t', '/w/t'));
    expect(branchJobs(st, [task('t')])).toEqual([{ cwd: '/w/x', id: 'a' }, { cwd: '/w/y', id: 'c' }]);
  });
});

describe('inPool', () => {
  it('never more than the limit at once, and all of them run', async () => {
    let now = 0, peak = 0, done = 0;
    const jobs = Array.from({ length: 10 }, () => async () => { peak = Math.max(peak, ++now); await new Promise((r) => setTimeout(r, 5)); now--; done++; });
    await inPool(jobs, 4);
    expect(peak).toBe(4);
    expect(done).toBe(10);
  });
});

describe('the changes action', () => {
  it('a row on a branch can show its changes; a subagent and a folder with no branch cannot', () => {
    const st = state(created('a', '/w/x'), created('b', '/w/y'));
    const rows = agentRows(st, [], { a: 'main' });
    expect(rows.find((r) => r.sessionId === 'a')!.actions).toEqual(['changes']);
    expect(rows.find((r) => r.sessionId === 'b')!.actions).toEqual([]);
  });
  it('a parallel task shows it from its job branch with no call', () => {
    const st = state(created('t', '/w/t'));
    expect(agentRows(st, [task('t')], {})[0]!.actions).toEqual(['changes']);
  });
});
