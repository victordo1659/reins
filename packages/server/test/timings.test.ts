// W1 T4: timings are a pure function over session_log rows.
import { describe, it, expect } from 'vitest';
import { sessionTimings, parallelTimings } from '../src/timings.js';
import type { LogRow } from '../src/store.js';

let seq = 0;
const row = (ts: number, type: string, data: unknown = {}, runId?: string, sessionId = 's1'): LogRow =>
  ({ sessionId, seq: ++seq, ts, type, data, ...(runId ? { runId } : {}) });
const status = (ts: number, s: string, sid = 's1') => row(ts, 'status', { status: s }, undefined, sid);

describe('groups', () => {
  it('walls the longest member and sums the member spans; a reused group id is a second entry', () => {
    const rows = [
      status(0, 'running'),
      row(0, 'run_started', {}, 'r1'),
      row(0, 'track_started', { track: 'a', group: 'g', title: 'a' }, 'r1'),
      row(0, 'track_started', { track: 'b', group: 'g', title: 'b' }, 'r1'),
      row(1000, 'track_started', { track: 'c', group: 'g', title: 'c' }, 'r1'),
      row(60_000, 'track_ended', { track: 'a' }, 'r1'),
      row(180_000, 'track_ended', { track: 'c' }, 'r1'),
      row(240_000, 'track_ended', { track: 'b' }, 'r1'),
      row(250_000, 'track_started', { track: 'd', group: 'g', title: 'd' }, 'r1'),
      row(260_000, 'track_ended', { track: 'd' }, 'r1'),
      row(270_000, 'run_finished', {}, 'r1'),
    ];
    const g = sessionTimings(rows, 300_000).runs[0]!.groups;
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ group: 'g', started: 0, ended: 240_000, wallMs: 240_000, workMs: 479_000 });
    expect(g[0]!.members.sort()).toEqual(['a', 'b', 'c']);
    expect(g[1]).toMatchObject({ members: ['d'], wallMs: 10_000, workMs: 10_000 });
  });
});

describe('queue', () => {
  const base = [
    status(0, 'running'),
    row(10, 'note', { text: 'Waiting for a free slot.', queued: true }),
  ];
  it('pairs the note with queue_ended and splits wait from work', () => {
    const t = sessionTimings([
      ...base,
      row(5000, 'queue_ended', { queued: false }),
      row(5100, 'run_started', {}, 'r1'),
      row(65_100, 'run_finished', {}, 'r1'),
      status(66_000, 'idle'),
    ], 70_000);
    expect(t.runs[0]).toMatchObject({ queuedMs: 4990, workMs: 60_000 });
    expect(t).toMatchObject({ queuedMs: 4990, workMs: 61_010, settled: 66_000 });
  });
  it('a clock that steps back never gives a negative wait', () => {
    const t = sessionTimings([
      status(0, 'running'),
      row(100, 'note', { text: 'Waiting for a free slot.', queued: true }),
      row(50, 'queue_ended', { queued: false }),
      row(60, 'run_started', {}, 'r1'),
      row(160, 'run_finished', {}, 'r1'),
    ], 200);
    expect(t.runs[0]!.queuedMs).toBe(0);
  });
  it('an unpaired wait ends at the next idle status', () => {
    const t = sessionTimings([...base, status(900, 'idle')], 5000);
    expect(t.queuedMs).toBe(890);
  });
});

describe('parallelTimings', () => {
  const one = (sid: string, from: number, to: number | undefined) => sessionTimings([
    status(from, 'running', sid),
    ...(to === undefined ? [] : [status(to, 'idle', sid)]),
  ], 1_000_000);
  it('walls less than the work, sums the wait, ends at the latest settle', () => {
    const p = parallelTimings([one('a', 0, 100_000), one('b', 0, 120_000), one('c', 1000, 90_000)], 1_000_000);
    expect(p.tasks).toBe(3);
    expect(p.ended).toBe(120_000);
    expect(p.wallMs).toBe(120_000);
    expect(p.wallMs).toBeLessThan(p.workMs);
    expect(p.workMs).toBe(100_000 + 120_000 + 89_000);
    expect(p.queuedMs).toBe(0);
  });
  it('has no end while one session has not settled', () => {
    expect(parallelTimings([one('a', 0, 10), one('b', 0, undefined)], 500).ended).toBeUndefined();
  });
  it('a parallel task session with no status row settles at its last row', () => {
    const t = sessionTimings([row(0, 'run_started', {}, 'r1'), row(7000, 'run_finished', {}, 'r1')], 99_000);
    expect(t.settled).toBe(7000);
  });
  it('a plain fix turn with no run still settles', () => {
    const t = sessionTimings([status(0, 'running'), row(5, 'turn_ended'), status(50, 'idle')], 99);
    expect(t.runs).toEqual([]);
    expect(t.settled).toBe(50);
  });
});

describe('pauses', () => {
  it('a main-line pause counts; a track pause does not', () => {
    const r = sessionTimings([
      row(0, 'run_started', {}, 'r1'),
      row(10_000, 'run_paused', {}, 'r1'),
      row(20_000, 'run_resumed', {}, 'r1'),
      row(30_000, 'run_paused', { track: 't' }, 'r1'),
      row(40_000, 'run_resumed', { track: 't' }, 'r1'),
      row(50_000, 'run_finished', {}, 'r1'),
    ], 60_000).runs[0]!;
    expect(r).toMatchObject({ pausedMs: 10_000, workMs: 40_000, ended: 50_000 });
  });
  it('a detach is a pause up to the next row of the run', () => {
    const r = sessionTimings([
      row(0, 'run_started', {}, 'r1'),
      row(10_000, 'run_detached', {}, 'r1'),
      row(100_000, 'turn_started', {}, 'r1'),
      row(130_000, 'run_finished', {}, 'r1'),
    ], 200_000).runs[0]!;
    expect(r).toMatchObject({ ended: 130_000, pausedMs: 90_000, workMs: 40_000 });
  });
  it('a detach with nothing after it stops the clock at that row', () => {
    const r = sessionTimings([row(0, 'run_started', {}, 'r1'), row(10, 'run_detached', {}, 'r1')], 100).runs[0]!;
    expect(r).toMatchObject({ pausedMs: 0, workMs: 10 });
    expect(r.ended).toBeUndefined();
  });
  it('a run whose last row is a detach measures every span to that row, whatever the clock says', () => {
    const rows = [
      row(0, 'run_started', {}, 'r1'),
      row(0, 'step_started', { step: 'A', parents: [] }, 'r1'),
      row(0, 'agent_started', { agent: 'main-1' }, 'r1'),
      row(0, 'track_started', { track: 'a', group: 'g', title: 'a' }, 'r1'),
      row(10_000, 'run_detached', {}, 'r1'),
    ];
    const early = sessionTimings(rows, 100_000).runs[0]!, late = sessionTimings(rows, 900_000).runs[0]!;
    expect(late).toEqual(early);
    expect(early.steps[0]!.workMs).toBe(10_000);
    expect(early.steps.find((x) => x.step === 'A')!.ended).toBeUndefined();
    expect(early.agents[0]!.workMs).toBe(10_000);
    expect(early.groups[0]).toMatchObject({ wallMs: 10_000, workMs: 10_000 });
    expect(early.workMs).toBe(10_000);
  });
});

describe('steps', () => {
  it('nested starts and a repeated step give one span per start; an open run measures to the clock', () => {
    const r = sessionTimings([
      row(0, 'run_started', {}, 'r1'),
      row(0, 'step_started', { step: 'A', parents: [] }, 'r1'),
      row(10, 'step_started', { step: 'B', parents: ['A'] }, 'r1'),
      row(100, 'step_started', { step: 'C', parents: [] }, 'r1'),
      row(150, 'step_started', { step: 'A', parents: [] }, 'r1'),
      row(20, 'step_started', { step: 'T1', parents: [], track: 't' }, 'r1'),
      row(70, 'track_ended', { track: 't' }, 'r1'),
    ], 400).runs[0]!;
    const s = (name: string) => r.steps.filter((x) => x.step === name).map((x) => [x.started, x.ended, x.workMs]);
    expect(s('A')).toEqual([[0, 100, 100], [150, undefined, 250]]);
    expect(s('B')).toEqual([[10, 100, 90]]);
    expect(s('C')).toEqual([[100, 150, 50]]);
    expect(r.steps.find((x) => x.step === 'T1')).toMatchObject({ track: 't', ended: 70, workMs: 50 });
    expect(r.ended).toBeUndefined();
  });
});

describe('agents', () => {
  const ag = (ts: number, agent: string, step?: string) => row(ts, 'agent_started', { agent, ...(step ? { step } : {}) }, 'r1');
  it('main ends at the run end; a helper gets a span per start; one with no start row gets one span', () => {
    const r = sessionTimings([
      row(0, 'run_started', {}, 'r1'),
      ag(0, 'sonnet-5-5-1'),
      ag(100, 'm1-1', 's1'),
      row(100, 'subagent_started', { step: 's1' }, 'r1'),
      row(200, 'subagent_result', { step: 's1' }, 'r1'),
      row(300, 'subagent_started', { step: 's1' }, 'r1'),
      row(450, 'subagent_result', { step: 's1' }, 'r1'),
      ag(500, 'm2-1', 's2'),
      row(900, 'run_finished', {}, 'r1'),
    ], 1000).runs[0]!;
    expect(r.agents).toEqual([
      { agent: 'sonnet-5-5-1', started: 0, ended: 900, workMs: 900 },
      { agent: 'm1-1', step: 's1', started: 100, ended: 200, workMs: 100 },
      { agent: 'm1-1', step: 's1', started: 300, ended: 450, workMs: 150 },
      { agent: 'm2-1', step: 's2', started: 500, ended: 900, workMs: 400 },
    ]);
  });
  it('old runs without agent rows keep every other field', () => {
    const r = sessionTimings([row(0, 'run_started', {}, 'r1'), row(50, 'run_finished', {}, 'r1')], 60).runs[0]!;
    expect(r).toEqual({ runId: 'r1', started: 0, ended: 50, workMs: 50, queuedMs: 0, pausedMs: 0, steps: [], agents: [], groups: [] });
  });
});
