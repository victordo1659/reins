import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { sessionTimings, type RunTiming, type SessionTiming } from '../../server/src/timings.js';
import { groupChip, runWords, stepChip, subscribeTick } from '../src/timeChips.js';

const run = (over: Partial<RunTiming> = {}): RunTiming => ({ runId: 'r1', started: 0, workMs: 0, queuedMs: 0, pausedMs: 0, steps: [], agents: [], groups: [], ...over });
const sess = (...runs: RunTiming[]): SessionTiming => ({ sessionId: 's', started: 0, workMs: 0, queuedMs: 0, runs });

afterEach(() => vi.useRealTimers());

describe('stepChip', () => {
  it('a step that started twice says x2 and adds the two spans', () => {
    const t = sess(run({ steps: [{ step: 'fix', started: 0, ended: 65_000, workMs: 65_000 }, { step: 'fix', started: 70_000, ended: 75_000, workMs: 5_000 }] }));
    expect(stepChip(t, 'r1', 'fix', 100_000)).toEqual({ text: '1:10 x2', open: false, times: 2 });
  });
  const log = (...rs: Array<[string, number, unknown?]>): LogRow[] => rs.map(([type, ts, data], seq) => ({ sessionId: 's', seq, ts, runId: 'r1', type, data: data ?? {} }));
  it('an open span grows with the clock the timings were made at', () => {
    const rows = log(['run_started', 0], ['step_started', 10_000, { step: 'fix' }]);
    expect(stepChip(sessionTimings(rows, 11_000), 'r1', 'fix', 11_000)).toEqual({ text: '0:01', open: true, times: 1 });
    expect(stepChip(sessionTimings(rows, 12_000), 'r1', 'fix', 12_000)!.text).toBe('0:02');
  });
  it('a run cut off by a detach stops its chip at the detach', () => {
    const rows = log(['run_started', 0], ['step_started', 10_000, { step: 'fix' }], ['run_detached', 15_000]);
    expect(stepChip(sessionTimings(rows, 15_000), 'r1', 'fix', 15_000)!.text).toBe('0:05');
    expect(stepChip(sessionTimings(rows, 900_000), 'r1', 'fix', 900_000)!.text).toBe('0:05');
  });
  it('a stopped run keeps the time it had', () => {
    const rows = log(['run_started', 0], ['step_started', 10_000, { step: 'fix' }], ['run_stopped', 14_000]);
    const chip = stepChip(sessionTimings(rows, 900_000), 'r1', 'fix', 900_000)!;
    expect(chip.text).toBe('0:04');
  });
  it('a step that never ran, or in a run that is not there, has no chip', () => {
    const t = sess(run({ steps: [{ step: 'fix', started: 0, ended: 1_000, workMs: 1_000 }] }));
    expect(stepChip(t, 'r1', 'plan', 5_000)).toBeUndefined();
    expect(stepChip(t, 'other', 'fix', 5_000)).toBeUndefined();
    expect(stepChip(sess(), undefined, 'fix', 5_000)).toBeUndefined();
  });
  it('without a run id it reads the newest run', () => {
    const t = sess(run({ steps: [{ step: 'fix', started: 0, ended: 1_000, workMs: 1_000 }] }), run({ runId: 'r2', steps: [{ step: 'fix', started: 0, ended: 3_000, workMs: 3_000 }] }));
    expect(stepChip(t, undefined, 'fix', 9_000)!.text).toBe('0:03');
  });
});

describe('fork and run words', () => {
  it('a fork shows wall time below work time, found by its branches', () => {
    const t = sess(run({ groups: [{ group: 'g', members: ['a', 'b'], started: 0, ended: 240_000, wallMs: 240_000, workMs: 660_000 }] }));
    expect(groupChip(t, 'r1', ['b', 'c'], 300_000)).toEqual({ wall: '4:00', work: '11:00' });
    expect(groupChip(t, 'r1', ['z'], 300_000)).toBeUndefined();
  });
  it('an open group grows with the clock', () => {
    const t = sess(run({ groups: [{ group: 'g', members: ['a'], started: 1_000, wallMs: 0, workMs: 0 }] }));
    expect(groupChip(t, 'r1', ['a'], 4_000)).toEqual({ wall: '0:03', work: '0:03' });
  });
  it('the run bar says paused and the wait for a free slot, and nothing when there were none', () => {
    expect(runWords(run())).toEqual([]);
    expect(runWords(run({ pausedMs: 12_000, queuedMs: 5_000 }))).toEqual(['paused 0:12', 'waited 5 s for a free slot']);
  });
});

describe('subscribeTick', () => {
  it('two subscribers share one interval, and the last one out stops it', () => {
    vi.useFakeTimers();
    const a = vi.fn(), b = vi.fn();
    expect(vi.getTimerCount()).toBe(0);
    const offA = subscribeTick(a), offB = subscribeTick(b);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offA();
    expect(vi.getTimerCount()).toBe(1);
    offB();
    expect(vi.getTimerCount()).toBe(0);
  });
});
