import { describe, expect, it } from 'vitest';
import { chatRow, rollUp, type RunningInput } from '../src/running.js';
import type { LogRow } from '../src/store.js';

let ts = 1000;
const row = (type: string, data: unknown = {}, runId?: string): LogRow => ({ seq: ++ts, sessionId: 's', ts: ts++, type, data, ...(runId ? { runId } : {}) }) as LogRow;
const empty: RunningInput['queue'] = { slots: 2, running: [], waiting: [] };
const base = (o: Partial<RunningInput>): RunningInput => ({ chats: [], parallel: [], queue: empty, background: [], holds: [], scheduled: [], ...o });
const NOW = 99_000;

describe('chatRow', () => {
  it('since is the newest user message, and the cost is the turn costs', () => {
    const rows = [row('message', { role: 'user', text: 'a' }), row('turn_ended', { cost: 0.5 }), row('message', { role: 'user', text: 'b' }), row('turn_ended', { cost: 0.25 })];
    const c = chatRow({ id: 's', title: 'T', cwd: '/x', status: 'running' }, rows);
    expect(c.since).toBe(rows[2]!.ts);
    expect(c.cost).toEqual({ usd: 0.75, unknown: false });
    expect(c.playbook).toBe(false);
  });
  it('an open playbook run sets since and playbook; an ended one does not', () => {
    const open = [row('message', { role: 'user' }), row('run_started', {}, 'r1')];
    expect(chatRow({ id: 's', title: 'T', cwd: '/x', status: 'running' }, open)).toMatchObject({ since: open[1]!.ts, playbook: true });
    const done = [row('run_started', {}, 'r1'), row('run_finished', {}, 'r1'), row('message', { role: 'user' })];
    expect(chatRow({ id: 's', title: 'T', cwd: '/x', status: 'running' }, done)).toMatchObject({ since: done[2]!.ts, playbook: false });
  });
});

describe('rollUp', () => {
  it('a task chat sits under its run, a scheduled chat carries its job name, and only the needed fields pass', () => {
    const body = rollUp(base({
      chats: [
        { id: 'c1', title: 'Task one', cwd: '/x', status: 'running', rows: [row('message', { role: 'user' })] },
        { id: 'c2', title: 'Nightly', cwd: '/x', status: 'waiting', rows: [] },
      ],
      parallel: [{ id: 'p1', title: 'Run', phase: 'running', tasks: [{ name: 'one', sessionId: 'c1' }], job: { secret: 'x' } } as never],
      scheduled: [{ id: 'j1', name: 'Nightly job', runs: [{ at: 5, status: 'running', sessionId: 'c2' }, { at: 1, status: 'done', sessionId: 'c3' }], prompt: 'do the secret thing' } as never],
    }), NOW);
    expect(body.now).toBe(NOW);
    expect(body.chats.find((c) => c.id === 'c1')!.task).toEqual({ run: 'p1', name: 'one' });
    expect(body.chats.find((c) => c.id === 'c2')!.job).toEqual({ id: 'j1', name: 'Nightly job' });
    expect(body.chats.find((c) => c.id === 'c1')!.job).toBeUndefined();
    expect(body.parallel).toEqual([{ id: 'p1', title: 'Run', phase: 'running', tasks: [{ name: 'one', sessionId: 'c1' }] }]);
    expect(JSON.stringify(body)).not.toContain('secret');
    expect(body.scheduled).toEqual([{ id: 'j1', name: 'Nightly job', sessionId: 'c2', at: 5 }]);
  });

  it('failed: a bad exit nobody asked for, or the item says so', () => {
    const item = (id: string, o: Record<string, unknown>) => ({ id, sessionId: 's', kind: 'shell', name: id, cwd: '/x', startedAt: 1, endedAt: 2, lastLine: '', log: '', ...o });
    const body = rollUp(base({
      background: [item('b1', { exit: 1 }), item('b2', { exit: 1, stoppedBy: 'person' }), item('b3', { kind: 'helpers', failed: true }), item('b4', { exit: 0 }), item('b5', {})] as RunningInput['background'],
    }), NOW);
    expect(body.background.map((b) => b.failed === true)).toEqual([true, false, true, false, false]);
  });
});
