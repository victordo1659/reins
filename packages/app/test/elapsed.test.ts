import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { duration } from '../src/elapsed.js';
import { subscribeTick } from '../src/timeChips.js';
import { busySince, statusItems, withElapsed } from '../src/shell.js';
import { knotParts, type Knot } from '../src/feed.js';

const turn = (o: Partial<Knot> = {}): Knot => ({
  key: 'turn:1', type: 'turn', title: 'Reply 1', depth: 0, pass: 1, state: 'running', asking: false, running: true, start: 1000, cost: 0, tools: { count: 0 }, beads: [], first: 1, ...o,
});

describe('elapsed time', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('writes a span as short words', () => {
    expect(duration(400)).toBe('<1 s');
    expect(duration(12_000)).toBe('12 s');
    expect(duration(80_000)).toBe('1m 20s');
    expect(duration(65_000)).toBe('1m 05s');
    expect(duration(7_380_000)).toBe('2h 03m');
  });

  it('the shared tick moves a running turn row and the status bar on every second, and stops at the end', () => {
    vi.setSystemTime(1000);
    const row = turn();
    const sess = { status: 'running', cost: 0, costUnknown: false } as never;
    const words: string[] = [];
    const stop = subscribeTick((at) => words.push(`${knotParts(row, at).state} | ${withElapsed(statusItems(sess, false, {}).left, 1000, at)[0]!.text}`));
    vi.advanceTimersByTime(80_000);
    expect(words).toHaveLength(80);
    expect(words[0]).toBe(' · running · 1 s | Running · 1 s');
    expect(words[79]).toBe(' · running · 1m 20s | Running · 1m 20s');
    stop();
    vi.advanceTimersByTime(5000);
    expect(words).toHaveLength(80);
    expect(knotParts({ ...row, state: 'done', end: 81_000 }, 200_000).state).toBe(' · done · 1m 20s');
  });

  it('the status bar counts from the status row that started the busy stretch, and only while it runs', () => {
    const st = (status: string, ts: number) => ({ type: 'status', ts, seq: ts, sessionId: 's', data: { status } }) as never;
    expect(busySince([st('idle', 1), st('running', 5), st('waiting', 8), st('running', 9)])).toBe(5);
    expect(busySince([st('running', 5), st('idle', 9)])).toBeUndefined();
    expect(busySince([])).toBeUndefined();
    const sess = (status: string) => ({ status, cost: 0, costUnknown: false }) as never;
    const word = (status: string, since: number | undefined) => withElapsed(statusItems(sess(status), false, {}).left, since, 85_000)[0]!.text;
    expect(word('running', 5000)).toBe('Running · 1m 20s');
    expect(word('running', undefined)).toBe('Running');
    expect(word('waiting', 5000)).toBe('Waiting for you');
    expect(word('idle', 5000)).toBe('Idle');
  });
});
