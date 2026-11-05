import { describe, expect, it } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import type { Sess } from '../src/state.js';
import { editResults } from '../src/cursors.js';
import { nodeLive } from '../src/nodeLive.js';
import { fileState } from '../src/NodeWindow.js';

let seq = 0;
const row = (type: string, data: Record<string, unknown> = {}, runId: string | undefined = 'r1'): LogRow => ({ sessionId: 's', seq: ++seq, ts: seq * 1000, ...(runId ? { runId } : {}), type, data });
const sess = (rows: LogRow[]): Sess => ({ id: 's', cwd: '/w', autoApprove: false, status: 'running', rows, lastSeq: seq, lastTs: seq * 1000, cost: 0, open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [] });
const edit = (file: string, added: number, removed: number, more: Record<string, unknown> = {}) => row('agent_edit', { agent: 'main', file, kind: 'edit', added, removed, ...more });

describe('nodeLive', () => {
  it('a subagent step maps to its agent_started agent, a main-line step to the main-line agent', () => {
    seq = 0;
    const rows = [
      row('run_started', { workflow: 'p' }),
      row('agent_started', { agent: 'main', name: 'Sonnet', colour: 'c0' }),
      row('step_started', { step: 'plan' }),
      row('agent_started', { agent: 'sub', name: 'Haiku', colour: 'c1', step: 'review' }),
      row('step_started', { step: 'review' }),
    ];
    expect(nodeLive(sess(rows), 'review').agent).toEqual({ key: 'sub', name: 'Haiku', colour: 'c1' });
    expect(nodeLive(sess(rows), 'plan').agent).toEqual({ key: 'main', name: 'Sonnet', colour: 'c0' });
  });

  it('a main-line edit maps by the step it happened in, a subagent edit by its step', () => {
    seq = 0;
    const rows = [
      row('run_started', { workflow: 'p' }),
      row('agent_started', { agent: 'main', name: 'Sonnet' }),
      row('step_started', { step: 'plan' }),
      edit('a.ts', 3, 1, { call: 'c1' }),
      row('step_started', { step: 'fix' }),
      edit('b.ts', 2, 0),
      row('agent_started', { agent: 'sub', name: 'Haiku', step: 'review' }),
      edit('c.ts', 5, 0, { agent: 'sub', step: 'review' }),
    ];
    expect(nodeLive(sess(rows), 'plan').files).toEqual([{ file: 'a.ts', added: 3, removed: 1, call: 'c1' }]);
    expect(nodeLive(sess(rows), 'fix').files.map((f) => f.file)).toEqual(['b.ts']);
    expect(nodeLive(sess(rows), 'review').files).toEqual([{ file: 'c.ts', added: 5, removed: 0 }]);
  });

  it('a branch edit with track a maps to node a', () => {
    seq = 0;
    const rows = [
      row('run_started', { workflow: 'p' }),
      row('step_started', { step: 'fork' }),
      edit('a.ts', 4, 0, { track: 'a' }),
      edit('b.ts', 1, 0, { track: 'b' }),
    ];
    expect(nodeLive(sess(rows), 'a').files.map((f) => f.file)).toEqual(['a.ts']);
    expect(nodeLive(sess(rows), 'b').files.map((f) => f.file)).toEqual(['b.ts']);
    expect(nodeLive(sess(rows), 'fork').files).toEqual([]);
  });

  it('files are newest first, a file edited twice is one entry that adds up', () => {
    seq = 0;
    const rows = [
      row('run_started', { workflow: 'p' }),
      row('step_started', { step: 'plan' }),
      edit('a.ts', 1, 0),
      edit('b.ts', 2, 0),
      edit('a.ts', 4, 2),
    ];
    expect(nodeLive(sess(rows), 'plan').files).toEqual([{ file: 'a.ts', added: 5, removed: 2 }, { file: 'b.ts', added: 2, removed: 0 }]);
  });

  it('a file row shows ok, failed or asked from the result of its call', () => {
    seq = 0;
    const result = (id: string, error?: true) => row('engine', { type: 'tool_result', tool: 'Edit', output: '', id, ...(error ? { error } : {}) });
    const rows = [row('run_started', { workflow: 'p' }), row('step_started', { step: 'plan' }), edit('a.ts', 1, 0, { call: 'c1' }), edit('b.ts', 1, 0, { call: 'c2' }), edit('c.ts', 1, 0, { call: 'c3' }), edit('d.ts', 1, 0), result('c1'), result('c2', true)];
    const got = editResults(rows);
    expect(nodeLive(sess(rows), 'plan').files.map((f) => [f.file, fileState(f, got)])).toEqual([['d.ts', 'asked'], ['c.ts', 'asked'], ['b.ts', 'failed'], ['a.ts', 'ok']]);
  });

  it('memory: a recall that found notes counts, a skipped one does not; a track row maps to its node; no memory key when none', () => {
    seq = 0;
    const rows = [
      row('run_started', { workflow: 'p' }),
      row('step_started', { step: 'implement' }),
      row('memory', { op: 'recall', backend: 'b', step: 'implement', items: [{ id: 'n1', kind: 'k', title: 'T' }], tokens: 410, ms: 3 }),
      row('memory', { op: 'recall', backend: 'b', step: 'implement', skipped: 'Memory is starting.' }),
      row('step_started', { step: 'fork' }),
      row('memory', { op: 'recall', backend: 'b', track: 'a', items: [{ id: 'n2', kind: 'k', title: 'U' }], tokens: 100, ms: 1 }),
    ];
    expect(nodeLive(sess(rows), 'implement').memory).toEqual({ recalls: 1, tokens: 410 });
    expect(nodeLive(sess(rows), 'a').memory).toEqual({ recalls: 1, tokens: 100 });
    expect(nodeLive(sess(rows), 'fork')).not.toHaveProperty('memory');
  });

  it('a step with nothing yet has no agent, no files and no cost', () => {
    seq = 0;
    expect(nodeLive(sess([row('run_started', { workflow: 'p' })]), 'plan')).toEqual({ files: [], cost: 0 });
  });
});
