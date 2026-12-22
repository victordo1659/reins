import { describe, it, expect } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { initial, reduceAll } from '../src/state.js';
import { setQuestions } from '../src/questions.js';
import { runLineOf, runView, showStop, waitsForPerson } from '../src/runState.js';

let seq = 0;
const row = (type: string, data?: unknown, runId = 'r1'): LogRow => ({
  sessionId: 's1', seq: ++seq, ts: 1000 + seq * 1000, type, data, ...(runId ? { runId } : {}),
});
const plain = (type: string, data?: unknown): LogRow => row(type, data, '');
const status = (s: string) => plain('status', { status: s });
const STEPS = [{ id: 'plan', kind: 'phase', title: 'Plan' }, { id: 'fix', kind: 'phase', title: 'Fix' }, { id: 'gate-1', kind: 'gate' }];
const started = (extra: object = {}) => row('run_started', { workflow: 'wf', steps: STEPS, budget: { turns: 40, minutes: 30, usd: 4 }, ...extra });
const ss = (step: string, parents: string[] = []) => row('step_started', { step, kind: 'phase', parents });
const turn = (cost: number) => row('turn_ended', { cost });
const sess = (rows: LogRow[]) => reduceAll(initial(), rows, 0).sessions.s1!;
const view = (rows: LogRow[]) => runView(sess(rows));
const ask = (id: string, kind: string) => row('question', { id, kind, prompt: 'p' });
const NOW = 1000 + 60_000;

describe('the run line', () => {
  it('a running step: its title, step n of m, turns, clock, dollars of the budget, progress', () => {
    seq = 0;
    const v = view([status('running'), started(), ss('fix'), turn(0.1), turn(0.2)]);
    const l = runLineOf(v, v.startedAt! + 250_000)!;
    expect(l.head).toBe('Fix');
    expect(l.pos).toBe('step 2 of 3');
    expect(l.tail).toBe('2 turns · 4m 10s · $0.3000 of $4');
    expect(l.progress).toBeCloseTo(2 / 3);
    expect(l.attempt).toBeUndefined();
    expect(l.cue).toBeUndefined();
  });
  it('a nested step: the position is the step in the flat list; the attempt is the loop around it', () => {
    seq = 0;
    const v = view([status('running'), started({ steps: [{ id: 'plan', kind: 'phase' }, { id: 'loop', kind: 'repeat' }, { id: 'fix', kind: 'phase', title: 'Fix' }] }),
      ss('loop'), row('loop_iteration', { step: 'loop', attempts: 2 }), ss('fix', ['loop'])]);
    const l = runLineOf(v, NOW)!;
    expect(l.head).toBe('Fix');
    expect(l.pos).toBe('step 3 of 3');
    expect(l.attempt).toBe('attempt 2');
  });
  it('no budget (an old run): no "of", no meter, no cue', () => {
    seq = 0;
    const v = view([status('running'), row('run_started', { workflow: 'wf', steps: STEPS }), ss('plan'), turn(0.5)]);
    const l = runLineOf(v, NOW)!;
    expect(l.tail).toMatch(/^1 turn · \d+s · \$0\.5000$/);
    expect(l.tail).not.toContain(' of ');
    expect(l.cue).toBeUndefined();
  });
  it('a budget nearly used is a cue', () => {
    seq = 0;
    const v = view([status('running'), started({ budget: { turns: 2, minutes: 30 } }), ss('plan'), turn(0), turn(0)]);
    expect(runLineOf(v, NOW)!.cue).toMatchObject({ key: 'turns', level: 'over' });
  });
  it('a waiting run says so and asks; the step stays', () => {
    seq = 0;
    const v = view([status('waiting'), started(), ss('gate-1'), ask('q1', 'gate')]);
    const l = runLineOf(v, NOW)!;
    expect(l.head).toBe('Waiting for you · gate question');
    expect(l.asking).toBe(true);
    expect(l.title).toBe('gate-1'); // W57: the Chat tab shows this in place of the words
  });
  it('a waiting step with a title gives the title; with no run there is none', () => {
    seq = 0;
    expect(runLineOf(view([status('waiting'), started(), ss('fix'), ask('q1', 'tool')]), NOW)!.title).toBe('Fix');
    seq = 0;
    expect(runLineOf(view([status('waiting'), plain('question', { id: 't1', kind: 'trust', prompt: 'p' })]), NOW)!.title).toBeUndefined();
  });
  it('the chat\'s own turn waits for the person, unless only a background helper asks', () => {
    seq = 0;
    const q = (data: object, runId = '') => row('question', { id: 'q', kind: 'tool', prompt: 'p', ...data }, runId);
    const call = plain('engine', { type: 'tool_call', id: 'h', tool: 'reins_helpers', input: {} });
    const done = plain('engine', { type: 'tool_result', id: 'h', tool: 'reins_helpers', output: 'Started' });
    const waits = (rows: LogRow[]) => waitsForPerson(sess([...rows, status('waiting')]));
    expect(waits([])).toBe(false);
    expect(waits([q({})])).toBe(true);
    expect(waits([q({ owner: 'helper-1' }, 'r1')])).toBe(true);                 // a run's own helper
    expect(waits([call, q({ owner: 'helper-1' })])).toBe(true);                 // the turn holds on its helpers
    expect(waits([call, done, q({ owner: 'helper-1' })])).toBe(false);          // a background helper
  });
  it('tracks: the words say how many run at once', () => {
    seq = 0;
    const v = view([status('running'), started(), ss('plan'), row('track_started', { track: 'a', title: 'A' }), row('track_started', { track: 'b', title: 'B' })]);
    expect(runLineOf(v, NOW)!.head).toBe('Running 2 at once: A, B');
  });
  it('a trust question with no run: the words and the question, nothing else', () => {
    seq = 0;
    const v = view([status('waiting'), plain('question', { id: 't1', kind: 'trust', prompt: 'p' })]);
    expect(v.phase).toBe('busy');
    const l = runLineOf(v, NOW)!;
    expect(l.head).toBe('Waiting for you · trust question');
    expect(l.asking).toBe(true);
    expect(l.pos).toBeUndefined();
    expect(l.tail).toBe('');
  });
  it('shows for a live run or an open question, and for nothing else', () => {
    seq = 0;
    expect(runLineOf(view([status('idle')]), NOW)).toBeUndefined();
    expect(runLineOf(view([status('running')]), NOW)).toBeUndefined();   // a plain turn: the feed says it
    const ended = view([started(), ss('plan'), row('run_finished', {}), row('receipt', {})]);
    expect(runLineOf(ended, NOW)).toBeUndefined();
  });
});

describe('Stop', () => {
  setQuestions([
    { kind: 'gate', actions: [{ label: 'Approve', answer: 'y', primary: true }, { label: 'Stop', answer: 'stop' }] },
    { kind: 'tool', actions: [{ label: 'Allow once', answer: 'y', primary: true }, { label: 'Deny', answer: 'n' }] },
  ]);
  const open = (...kinds: string[]) => ({ open: kinds.map((kind) => ({ data: { kind } }) as LogRow) }) as any;
  it('shows while the session works and no open card offers Stop', () => {
    expect(showStop(open(), { status: 'running' } as any)).toBe(true);
    expect(showStop(open('tool'), { status: 'waiting' } as any)).toBe(true);
  });
  it('is the card when one offers it: a gate has its own Stop', () => {
    expect(showStop(open('gate'), { status: 'waiting' } as any)).toBe(false);
  });
  it('hides when the session is not working (the run ended)', () => {
    expect(showStop(open(), { status: 'idle' } as any)).toBe(false);
    expect(showStop(open(), { status: 'closed' } as any)).toBe(false);
  });
});
