// W33 J2: after a crash, a background item that never ended is ended with `Reins stopped`, so no chip stays stuck; ended ones are left alone.
import { describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { createBackground } from '../src/background.js';
import { recover } from '../src/recover.js';
import { spentOf } from '../src/parallel.js';
import { openStore } from '../src/store.js';

describe('recover and background rows', () => {
  it('a bg_started with no bg_ended gets bg_ended { why: "Reins stopped" } once', () => {
    const store = openStore(':memory:');
    const id = store.createSession({ id: 's1', cwd: '/x', engine: 'fake' }).id;
    store.appendLog(id, { type: 'bg_started', data: { bg: 'b1', kind: 'shell', name: 'a', cwd: '/x', log: '/x/bg-b1.log' } });
    store.appendLog(id, { type: 'bg_started', data: { bg: 'b2', kind: 'shell', name: 'b', cwd: '/x', log: '/x/bg-b2.log' } });
    store.appendLog(id, { type: 'bg_ended', data: { bg: 'b2', exit: 0, secs: 1 } });
    recover(store);
    const ends = store.readLog(id).filter((r) => r.type === 'bg_ended').map((r) => r.data);
    expect(ends).toEqual([{ bg: 'b2', exit: 0, secs: 1 }, { bg: 'b1', why: 'Reins stopped' }]);
    recover(store);
    expect(store.readLog(id).filter((r) => r.type === 'bg_ended')).toHaveLength(2);
    store.close();
  });

  it('an id used again after a restart is paired in log order, and the highest number is handed back', () => {
    const store = openStore(':memory:');
    const id = store.createSession({ id: 's1', cwd: '/x', engine: 'fake' }).id;
    const started = { kind: 'shell', name: 'a', cwd: '/x', log: '/x/bg-b1.log' };
    store.appendLog(id, { type: 'bg_started', data: { bg: 'b1', ...started } });
    store.appendLog(id, { type: 'bg_ended', data: { bg: 'b1', exit: 0, secs: 1 } });
    store.appendLog(id, { type: 'bg_started', data: { bg: 'b1', ...started } });
    store.appendLog(id, { type: 'bg_started', data: { bg: 'b7', ...started } });
    expect(recover(store)).toBe(7);
    expect(store.readLog(id).filter((r) => r.type === 'bg_ended').map((r) => r.data)).toEqual([{ bg: 'b1', exit: 0, secs: 1 }, { bg: 'b1', why: 'Reins stopped' }, { bg: 'b7', why: 'Reins stopped' }]);
    store.close();
  });

  it('an item that had failed is still failed after a restart', () => {
    const store = openStore(':memory:');
    const id = store.createSession({ id: 's1', cwd: '/x', engine: 'fake' }).id;
    store.appendLog(id, { type: 'bg_started', data: { bg: 'b1', kind: 'helpers', name: 'h', cwd: '/x', log: '' } });
    store.appendLog(id, { type: 'bg_ended', data: { bg: 'b1', secs: 1, why: 'a helper failed: x', failed: true } });
    const past: any[] = [];
    recover(store, past);
    expect(past[0]).toMatchObject({ failed: true });
    store.close();
  });

  it('past gets the ended pairs, the newest 50, once each; restore keeps them out of list', () => {
    const store = openStore(':memory:');
    const id = store.createSession({ id: 's1', cwd: '/x', engine: 'fake' }).id;
    for (let i = 1; i <= 52; i++) {
      store.appendLog(id, { type: 'bg_started', data: { bg: `b${i}`, kind: 'shell', name: `n${i}`, command: 'x', cwd: '/x', log: `/x/bg-b${i}.log` } });
      if (i < 52) store.appendLog(id, { type: 'bg_ended', data: { bg: `b${i}`, exit: i === 2 ? 1 : 0, secs: 3, ...(i === 3 ? { why: 'ran over 5 minutes' } : {}) } });
    }
    const past: any[] = [];
    recover(store, past);
    expect(past).toHaveLength(50);
    expect(past.at(-1)).toMatchObject({ id: 'b52', why: 'Reins stopped', sessionId: 's1', name: 'n52', cwd: '/x' });
    expect(past.some((p) => p.id === 'b1' || p.id === 'b2')).toBe(false);
    expect(past.find((p) => p.id === 'b3')).toMatchObject({ why: 'ran over 5 minutes', exit: 0, log: '/x/bg-b3.log' });
    expect(new Set(past.map((p) => p.id)).size).toBe(50);
    const again: any[] = [];
    recover(store, again);
    expect(again.map((p) => p.id).sort()).toEqual(past.map((p) => p.id).sort());
    expect(store.readLog(id).filter((r) => r.type === 'bg_ended')).toHaveLength(52);
    const bg = createBackground({ log: () => {} });
    bg.restore(past);
    expect(bg.past()).toHaveLength(50);
    expect(bg.list()).toEqual([]);
    expect(bg.stop('b52', 'person')).toBe(false);
    store.close();
  });

  it('seed makes the next id follow the highest one', () => {
    const bg = createBackground({ log: () => {} });
    bg.seed(7);
    expect(bg.forChat('s').start({ kind: 'helpers', name: 'h', cwd: '/x', outDir: path.join(os.tmpdir(), 'reins-seed') }).id).toBe('b8');
    bg.end('b8', {});
  });

  it('spentOf counts the cost on bg_ended, and an unknown one', () => {
    const row = (type: string, data: unknown) => ({ sessionId: 's', seq: 1, ts: 1, type, data });
    expect(spentOf([row('turn_ended', { cost: 0.5 }), row('bg_ended', { bg: 'b1', cost: 0.25 })])).toEqual({ usd: 0.75, unknown: false });
    expect(spentOf([row('bg_ended', { bg: 'b1', cost: 0.1, unknown: true })])).toEqual({ usd: 0.1, unknown: true });
    expect(spentOf([row('bg_ended', { bg: 'b1', exit: 0 })])).toEqual({ usd: 0, unknown: false });
  });
});
