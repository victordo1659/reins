import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { asked, clock, liveLines, stepSince, stepTurns } from '../src/liveLog.js';

let n = 0;
const row = (type: string, data: unknown, ts = 1000 + n): LogRow => ({ sessionId: 's', seq: ++n, ts, runId: 'r', type, data });
const eng = (data: Record<string, unknown>) => row('engine', data);
const of = (rows: LogRow[], id: string) => new Map(rows.map((r) => [r.seq, id] as [number, string]));

describe('liveLines', () => {
  it('draws a tool call, a command line, thinking, say and engine text', () => {
    const rows = [
      eng({ type: 'tool_call', tool: 'Read', input: { n: 3, file_path: 'a.ts' } }),
      row('command_output', { chunk: 'one\ntwo\n\n' }),
      eng({ type: 'thinking', tokens: 40 }),
      row('say', { text: 'first line\nsecond' }),
      eng({ type: 'text', text: 'hello\nworld' }),
    ];
    const got = liveLines(rows, of(rows, 'a'), 'a', 9);
    expect(got.map((l) => [l.kind, l.text])).toEqual([
      ['tool', '› Read a.ts'], ['out', 'two'], ['think', 'thinking…'], ['text', 'first line'], ['text', 'hello'],
    ]);
    expect(got.map((l) => l.seq)).toEqual(rows.map((r) => r.seq));
  });

  it('keeps the newest n, three by default, and only this step', () => {
    const rows = [1, 2, 3, 4].map((i) => eng({ type: 'text', text: `t${i}` }));
    const other = eng({ type: 'text', text: 'other' });
    const map = of(rows, 'a');
    map.set(other.seq, 'b');
    expect(liveLines([...rows, other], map, 'a').map((l) => l.text)).toEqual(['t2', 't3', 't4']);
    expect(liveLines([...rows, other], map, 'b').map((l) => l.text)).toEqual(['other']);
  });

  it('shows hidden characters instead of hiding them', () => {
    const rows = [eng({ type: 'text', text: 'a‮b' }), eng({ type: 'tool_call', tool: 'Bash', input: { command: 'x\ty' } })];
    expect(liveLines(rows, of(rows, 'a'), 'a').map((l) => l.text)).toEqual(['a<U+202E>b', '› Bash x\\ty']);
  });

  it('a burst of thinking rows is one line', () => {
    const rows = [eng({ type: 'thinking', tokens: 1 }), eng({ type: 'thinking', tokens: 2 }), eng({ type: 'thinking', tokens: 3 })];
    expect(liveLines(rows, of(rows, 'a'), 'a')).toHaveLength(1);
  });

  it('a track row belongs to its own step', () => {
    const t = row('engine', { type: 'text', text: 'on the track', track: 'k' });
    const m = row('engine', { type: 'text', text: 'on main' });
    const map = new Map([[t.seq, 'b'], [m.seq, 'a']]);
    expect(liveLines([t, m], map, 'b').map((l) => l.text)).toEqual(['on the track']);
  });

  it('is empty with no rows, no step rows, or rows that draw nothing', () => {
    expect(liveLines([], new Map(), 'a')).toEqual([]);
    const rows = [eng({ type: 'tool_call', tool: 'T', input: {} }), eng({ type: 'text', text: '' }), row('turn_ended', {})];
    expect(liveLines(rows, of(rows, 'a'), 'a').map((l) => l.text)).toEqual(['› T']);
    expect(liveLines(rows, new Map(), 'a')).toEqual([]);
  });
});

describe('stepSince', () => {
  it('is the ts of the newest step_started of the step', () => {
    const rows = [row('step_started', { step: 'a' }, 100), row('step_started', { step: 'b' }, 200), row('step_started', { step: 'a' }, 300)];
    expect(stepSince(rows, 'a')).toBe(300);
    expect(stepSince(rows, 'b')).toBe(200);
    expect(stepSince(rows, 'c')).toBeUndefined();
  });
});

describe('stepTurns', () => {
  it('counts the finished turns of the step', () => {
    const rows = [row('turn_ended', {}), row('turn_ended', {}), row('turn_ended', {}), row('turn_started', {})];
    const map = new Map([[rows[0]!.seq, 'a'], [rows[1]!.seq, 'b'], [rows[2]!.seq, 'a'], [rows[3]!.seq, 'a']]);
    expect(stepTurns(rows, map, 'a')).toBe(2);
    expect(stepTurns(rows, map, 'z')).toBe(0);
  });
});

describe('asked', () => {
  const q = (data: Record<string, unknown>) => row('question', { id: 'q', kind: 'tool', ...data });
  it('is the newest current step while a question with no owner is open', () => {
    expect(asked([q({})], ['loop', 'a'])).toBe('a');
    expect(asked([q({ owner: 'sub' }), q({})], ['a'])).toBe('a');
  });
  it('is nothing with no question, an owned question only, or no current step', () => {
    expect(asked([], ['a'])).toBeUndefined();
    expect(asked([q({ owner: 'sub' })], ['a'])).toBeUndefined();
    expect(asked([q({})], [])).toBeUndefined();
  });
});

describe('clock', () => {
  it('reads m:ss and never goes negative', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(44_400)).toBe('0:44');
    expect(clock(61_000)).toBe('1:01');
    expect(clock(3_725_000)).toBe('62:05');
    expect(clock(-5000)).toBe('0:00');
  });
});
