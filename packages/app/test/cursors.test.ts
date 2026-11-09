import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { cursorsOf, editResults } from '../src/cursors.js';

let n = 0;
const row = (type: string, data: unknown, runId = 'r'): LogRow => ({ sessionId: 's', seq: ++n, ts: 1000 + n, runId, type, data });
const started = (agent: string, name: string, colour: string, shape: string) => row('agent_started', { agent, slug: agent, name, provider: 'p', modelId: 'm', colour, cursor: { shape, label: `${name} (edit)` } });
const edit = (agent: string, file: string, from: number | undefined, call?: string, added = 2) =>
  row('agent_edit', { agent, file, kind: 'edit', ...(from === undefined ? {} : { from, to: from + added - 1 }), added, ...(call ? { call } : {}) });
const result = (id: string, error?: true) => row('engine', { type: 'tool_result', tool: 'Edit', output: 'x', id, ...(error ? { error } : {}) });

describe('cursorsOf', () => {
  it('gives one cursor per agent on the file, with the name and style of agent_started', () => {
    const rows = [started('a1', 'Ann', '#111', 'M3 2L3 19Z'), started('a2', 'Bob', '#222', 'M1 1L5 5Z'), edit('a1', 'x.ts', 3), edit('a2', 'x.ts', 9), edit('a2', 'y.ts', 1)];
    const got = cursorsOf(rows, 'x.ts');
    expect(got.map((c) => [c.agent, c.name, c.colour, c.shape, c.label, c.line])).toEqual([['a1', 'Ann', '#111', 'M3 2L3 19Z', 'Ann (edit)', 3], ['a2', 'Bob', '#222', 'M1 1L5 5Z', 'Bob (edit)', 9]]);
  });

  it('a row without a cursor object still gives a cursor, with no shape and no label', () => {
    const rows = [row('agent_started', { agent: 'a1', name: 'Ann', colour: '#111' }), row('agent_started', { agent: 'a2', name: 'Bob', cursor: 'bar' }), edit('a1', 'x.ts', 3), edit('a2', 'x.ts', 4)];
    const got = cursorsOf(rows, 'x.ts');
    expect(got.map((c) => [c.name, 'shape' in c, 'label' in c])).toEqual([['Ann', false, false], ['Bob', false, false]]);
  });

  it('is hollow when it was only asked, and when the edit has no call', () => {
    const rows = [started('a1', 'Ann', '#111', 'bar'), edit('a1', 'x.ts', 3, 'c1'), edit('a1', 'z.ts', 4)];
    expect(cursorsOf(rows, 'x.ts')[0]).toMatchObject({ solid: false, line: 3 });
    expect(cursorsOf(rows, 'z.ts')[0]).toMatchObject({ solid: false });
  });

  it('turns solid after a tool_result with the same id and no error', () => {
    const rows = [started('a1', 'Ann', '#111', 'bar'), edit('a1', 'x.ts', 3, 'c1'), result('other'), result('c1')];
    expect(cursorsOf(rows, 'x.ts')[0]).toMatchObject({ solid: true, line: 4 });
    expect(cursorsOf(rows.slice(0, 3), 'x.ts')[0]!.solid).toBe(false);
  });

  it('goes back to its last solid line when the result is an error', () => {
    const rows = [started('a1', 'Ann', '#111', 'bar'), edit('a1', 'x.ts', 3, 'c1'), result('c1'), edit('a1', 'x.ts', 20, 'c2'), result('c2', true)];
    expect(cursorsOf(rows, 'x.ts')[0]).toMatchObject({ solid: true, line: 4 });
    const first = [started('a1', 'Ann', '#111', 'bar'), edit('a1', 'x.ts', 20, 'c2'), result('c2', true)];
    const c = cursorsOf(first, 'x.ts')[0]!;
    expect(c.solid).toBe(false);
    expect(c.line).toBeUndefined();
  });

  it('has no line without a range, and no cursor once the run has finished', () => {
    const rows = [started('a1', 'Ann', '#111', 'bar'), edit('a1', 'x.ts', undefined, 'c1'), result('c1')];
    expect(cursorsOf(rows, 'x.ts')[0]!.line).toBeUndefined();
    expect(cursorsOf([...rows, row('run_finished', {})], 'x.ts')).toEqual([]);
    expect(cursorsOf([...rows, row('run_finished', {}, 'other')], 'x.ts')).toHaveLength(1);
  });
});

describe('editResults', () => {
  it('maps a call id to ok or failed', () => {
    const rows = [result('c1'), result('c2', true), row('engine', { type: 'text', text: 'hi' })];
    expect([...editResults(rows)]).toEqual([['c1', 'ok'], ['c2', 'failed']]);
  });
});
