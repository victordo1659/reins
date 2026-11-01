import { describe, it, expect } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { changes, shouldNotify } from '../src/notify.js';
import { finishReplay, initial, reduceAll } from '../src/state.js';

let seq = 0;
const row = (type: string, data: unknown, runId?: string): LogRow => ({ sessionId: 's1', seq: ++seq, ts: 1, type, data, ...(runId ? { runId } : {}) } as LogRow);
const base = () => reduceAll(initial(), [row('session_created', { cwd: '/p', title: 'Refactor the rail' })], 0);
const live = () => finishReplay(base());
const then = (st: ReturnType<typeof base>, ...rows: LogRow[]) => reduceAll(st, rows, 0);

describe('changes', () => {
  it('a session newly waiting is one note, with its title', () => {
    const prev = live();
    const next = then(prev, row('status', { status: 'waiting' }));
    expect(changes(prev, next)).toEqual([{ sessionId: 's1', title: 'Refactor the rail', body: 'Needs you' }]);
  });

  it('a session that was already waiting says nothing', () => {
    const prev = then(live(), row('status', { status: 'waiting' }));
    expect(changes(prev, then(prev, row('text', { text: 'x' })))).toEqual([]);
  });

  it('a run newly ended is one note', () => {
    const prev = then(live(), row('run_started', { workflow: 'bug-fix', steps: [] }, 'r1'));
    const next = then(prev, row('run_finished', {}, 'r1'));
    const [n, ...rest] = changes(prev, next);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ sessionId: 's1', title: 'Refactor the rail' });
    expect(n!.body).toMatch(/^Done/);
  });

  it('says nothing while the log is still replaying', () => {
    const prev = base();
    const next = then(prev, row('status', { status: 'waiting' }));
    expect(changes(prev, next)).toEqual([]);
  });
});

describe('shouldNotify', () => {
  const ok = { enabled: true, supported: true, granted: true, focused: false };
  it('needs the opt-in, support, permission and a window that is not focused', () => {
    expect(shouldNotify(ok)).toBe(true);
    expect(shouldNotify({ ...ok, enabled: false })).toBe(false);
    expect(shouldNotify({ ...ok, supported: false })).toBe(false);
    expect(shouldNotify({ ...ok, granted: false })).toBe(false);
    expect(shouldNotify({ ...ok, focused: true })).toBe(false);
  });
});
