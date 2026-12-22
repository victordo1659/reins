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
    expect(r).toMatchObject({ kind: 'chat', title: 'Chat a', words: 'working 2m 10s', meta: ['$0.040'], chat: 'a' });
    expect(menu(r!)).toEqual(['open', 'stop']);
  });
  it('a cost of nothing is not said, a tiny one is not rounded to nothing', () => {
    const of = (usd: number) => runningRows(body({ chats: [chat('a', { cost: { usd, unknown: false } })] })).now[0]!.meta;
    expect([of(0), of(0.0001)]).toEqual([[], ['<$0.001']]);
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
    expect(out[0]).toMatchObject({ kind: 'parallel', title: 'Big job', words: '1 of 2 tasks running', id: 'r', meta: ['$0.140'] });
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
    expect(r).toMatchObject({ kind: 'background', title: 'watch', words: 'running 12m', detail: 'ready', meta: ['$0.500'], id: 'b1', chat: 'a' });
    expect(menu(r!)).toEqual(['log', 'open', 'stop']);
  });
  it('a background job that ended is not on this page (the Inbox has it)', () => {
    expect(runningRows(body({ background: [{ id: 'b1', sessionId: 'a', kind: 'shell', name: 'x', state: 'ended', startedAt: NOW - 5000, endedAt: NOW, exit: 0, lastLine: '' }] as RunningBody['background'] }))).toEqual({ now: [] });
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
      background: [{ id: 'b1', sessionId: 'a', kind: 'shell', name: 'x', state: 'running', startedAt: NOW - 5000, lastLine: '' }] as RunningBody['background'],
      holds: [{ name: 'computer', sessionId: 'a', title: 'T', words: 'controlling the computer', since: NOW }],
    }));
    const text = JSON.stringify(all.now.map((r) => [r.title, r.words, r.detail, r.meta, r.menu]));
    expect(text).not.toMatch(/session/i);
    expect(text).not.toContain('\u2014');
  });
  it('span', () => { expect([span(45_000), span(130_000), span(240_000), span(12 * 60_000), span(65 * 60_000)]).toEqual(['45s', '2m 10s', '4m', '12m', '1h 5m']); });
});
