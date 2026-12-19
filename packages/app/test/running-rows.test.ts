// W44 T5: the Running page's rows, every kind.
import { describe, it, expect } from 'vitest';
import { runningRows, span, type RunningBody } from '../src/runningRows.js';

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const body = (over: Partial<RunningBody> = {}): RunningBody => ({
  now: NOW, chats: [], parallel: [], queue: { slots: 2, running: [], waiting: [] }, background: [], holds: [], scheduled: [], ...over,
});
const chat = (id: string, o: Record<string, unknown> = {}) => ({ id, title: `Chat ${id}`, cwd: '/w', status: 'running', since: NOW - 130_000, cost: { usd: 0.04, unknown: false }, playbook: false, ...o }) as unknown as RunningBody['chats'][number];
const menu = (r: { menu: string[] }) => r.menu;

describe('runningRows', () => {
  it('a chat turn: title, elapsed, cost, Open as tab and Stop', () => {
    const [r] = runningRows(body({ chats: [chat('a')] })).now;
    expect(r).toMatchObject({ kind: 'chat', title: 'Chat a', words: 'working 2m 10s', meta: ['$0.04'], chat: 'a' });
    expect(menu(r!)).toEqual(['open', 'stop']);
  });
  it('a chat with a question says it needs you', () => {
    expect(runningRows(body({ chats: [chat('a', { status: 'waiting' })] })).now[0]!.words).toBe('needs you');
  });
  it('a playbook run', () => {
    const [r] = runningRows(body({ chats: [chat('a', { playbook: true })] })).now;
    expect(r).toMatchObject({ kind: 'playbook', words: 'playbook, working 2m 10s' });
    expect(menu(r!)).toEqual(['open', 'stop']);
  });
  it('a scheduled run carries its job name', () => {
    const [r] = runningRows(body({ chats: [chat('a', { job: { id: 'j', name: 'Nightly' } })] })).now;
    expect(r).toMatchObject({ kind: 'scheduled', title: 'Scheduled: Nightly', words: 'running 2m 10s' });
    expect(menu(r!)).toEqual(['open', 'stop']);
  });
  it('a parallel run: its tasks are under it, not top-level rows', () => {
    const out = runningRows(body({
      chats: [chat('t1', { task: { run: 'r', name: 'one' } }), chat('t2', { status: 'idle', cost: { usd: 0.1, unknown: false } })],
      parallel: [{ id: 'r', title: 'Big job', tasks: [{ name: 'one', sessionId: 't1' }, { name: 'two', sessionId: 't2' }] }],
    })).now;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'parallel', title: 'Big job', words: '1 of 2 tasks running', id: 'r', meta: ['$0.14'] });
    expect(menu(out[0]!)).toEqual(['agents', 'stopAll']);
  });
  it('a queued job says why it waits and how long; an ask carries its words', () => {
    const waiting = [{ id: 'q1', name: 'Build', weight: 1, since: NOW - 60_000, why: 'for a free slot (2 of 2 in use)' }];
    const [r] = runningRows(body({ queue: { slots: 2, running: [], waiting, ask: { id: 'q1', words: 'Start it now?' } } })).now;
    expect(r).toMatchObject({ kind: 'queued', title: 'Build', words: 'waits: for a free slot (2 of 2 in use)', meta: ['for 1m'], ask: { id: 'q1', words: 'Start it now?' } });
    expect(menu(r!)).toEqual([]);
  });
  it('a live background job: elapsed, last line, cost, log and stop', () => {
    const [r] = runningRows(body({ background: [{ id: 'b1', sessionId: 'a', kind: 'shell', name: 'watch', state: 'running', startedAt: NOW - 12 * 60_000, lastLine: 'ready', cost: 0.5 }] as RunningBody['background'] })).now;
    expect(r).toMatchObject({ kind: 'background', title: 'watch', words: 'running 12m', detail: 'ready', meta: ['$0.50'], id: 'b1', chat: 'a' });
    expect(menu(r!)).toEqual(['log', 'open', 'stop']);
  });
  it('a finished background job: exit, duration, start time, newest first', () => {
    const mk = (id: string, endedAt: number, o = {}) => ({ id, sessionId: 'a', kind: 'shell', name: `job ${id}`, state: 'ended', startedAt: endedAt - 90_000, endedAt, exit: 0, lastLine: '', ...o });
    const { now, finished } = runningRows(body({ background: [mk('b1', NOW - 1000), mk('b2', NOW - 500, { exit: undefined, why: 'Reins stopped' })] as RunningBody['background'] }));
    expect(now).toEqual([]);
    expect(finished.map((r) => r.id)).toEqual(['b2', 'b1']);
    expect(finished[0]).toMatchObject({ words: 'Reins stopped' });
    expect(finished[1]).toMatchObject({ kind: 'finished', words: 'ended, exit 0', menu: ['log', 'open'] });
    expect(finished[1]!.meta[0]).toBe('1m 30s');
    expect(finished[1]!.meta[1]).toMatch(/^\d\d:\d\d$/);
  });
  it('a hold shows its own words and Take back control', () => {
    const [r] = runningRows(body({ holds: [{ name: 'computer', sessionId: 'a', title: 'Chat a', words: 'Using the computer', since: NOW - 300_000 }] })).now;
    expect(r).toMatchObject({ kind: 'hold', title: 'Using the computer', words: 'Chat a', meta: ['5m'], id: 'computer' });
    expect(menu(r!)).toEqual(['takeBack', 'open']);
  });
  it('rows are newest first', () => {
    const out = runningRows(body({ chats: [chat('old', { since: NOW - 9000 }), chat('new', { since: NOW - 1000 })] })).now;
    expect(out.map((r) => r.chat)).toEqual(['new', 'old']);
  });
  it('no em dash and no "session" in any text', () => {
    const all = runningRows(body({
      chats: [chat('a'), chat('b', { status: 'waiting', playbook: true }), chat('c', { job: { id: 'j', name: 'N' } })],
      queue: { slots: 1, running: [], waiting: [{ id: 'q', name: 'Q', weight: 1, since: NOW - 5000, why: 'machine busy (CPU 92 %, 1.2 GB free)' }] },
      background: [{ id: 'b1', sessionId: 'a', kind: 'shell', name: 'x', state: 'ended', startedAt: NOW - 5000, endedAt: NOW, exit: 1, lastLine: '' }] as RunningBody['background'],
      holds: [{ name: 'computer', sessionId: 'a', title: 'T', words: 'controlling the computer', since: NOW }],
    }));
    const text = JSON.stringify([...all.now, ...all.finished].map((r) => [r.title, r.words, r.detail, r.meta, r.menu]));
    expect(text).not.toMatch(/session/i);
    expect(text).not.toContain('\u2014');
  });
  it('span', () => { expect([span(45_000), span(130_000), span(240_000), span(12 * 60_000), span(65 * 60_000)]).toEqual(['45s', '2m 10s', '4m', '12m', '1h 5m']); });
});
