import { describe, it, expect } from 'vitest';
import { createJobQueue, JobCancelled, type Job, type JobQueue } from '../src/job-queue.js';
import type { JobSettings, MachineSample } from '../src/job-limits.js';

const limits = (): JobSettings => ({
  ceiling: { pct: 100, min: 3, max: 3 },
  cpuFree: { pct: 10, min: 1, max: 1 },
  ramFree: { pct: 10, min: 1, max: 1 },
  limited: { pct: 100, min: 1, max: 1 },
  limitApps: [],
  groups: {},
});
const idle = (): MachineSample => ({ cores: 8, ramGb: 16, freeGb: 16, busyCores: 0, apps: [], caseless: false });

function rig(o: { slots?: number; groups?: Record<string, number> } = {}) {
  const lim = limits();
  if (o.slots) lim.ceiling = { pct: 100, min: o.slots, max: o.slots };
  if (o.groups) lim.groups = o.groups;
  const m = { cur: lim, s: idle() };
  let tick: () => void = () => {};
  let cleared = false;
  const q = createJobQueue({
    limits: () => m.cur,
    sample: () => m.s,
    every: (_ms, f) => { tick = f; return () => { cleared = true; }; },
  });
  return { q, m, tick: () => tick(), cleared: () => cleared };
}

/** A job whose work is held until the test resolves or rejects it. */
function held(name: string, extra: Partial<Job<string>> = {}) {
  let go!: (v: string) => void;
  let fail!: (e: unknown) => void;
  let calls = 0;
  const job: Job<string> = {
    name,
    ...extra,
    work: () => { calls++; return new Promise<string>((a, b) => { go = a; fail = b; }); },
  };
  return { job, calls: () => calls, go: (v = 'ok') => go(v), fail: (e: unknown) => fail(e) };
}
const flush = () => new Promise<void>((r) => setImmediate(r));
const names = (v: { name: string }[]) => v.map((x) => x.name);
const busy = (m: { s: MachineSample }) => { m.s = { ...idle(), busyCores: 7.5, freeGb: 16 }; };

describe('job queue slots', () => {
  it('starts a fitting job before add returns', () => {
    const { q } = rig();
    const a = held('a');
    void q.add(a.job);
    expect(a.calls()).toBe(1);
    expect(names(q.state().running)).toEqual(['a']);
  });

  it('weight 2 of 3 slots: a third weight 2 waits, an end frees it', async () => {
    const { q } = rig();
    const a = held('a', { weight: 2 });
    const b = held('b', { weight: 2 });
    const pa = q.add(a.job);
    void q.add(b.job);
    expect(b.calls()).toBe(0);
    a.go();
    await pa;
    expect(b.calls()).toBe(1);
  });

  it('weight 5 of 2 slots runs alone, taking 2', () => {
    const { q } = rig({ slots: 2 });
    const a = held('a', { weight: 5 });
    const b = held('b');
    void q.add(a.job);
    void q.add(b.job);
    expect(a.calls()).toBe(1);
    expect(b.calls()).toBe(0);
  });

  it('the scan stops on weight: a weight 1 behind a blocked weight 3 waits', () => {
    const { q } = rig();
    const a = held('a');
    const b = held('b', { weight: 3 });
    const c = held('c');
    void q.add(a.job);
    void q.add(b.job);
    void q.add(c.job);
    expect(c.calls()).toBe(0);
    expect(names(q.state().waiting)).toEqual(['b', 'c']);
  });

  it('group cap 1: the second of the group waits, a job with no group passes', () => {
    const { q } = rig({ groups: { heavy: 1 } });
    const a = held('a', { group: 'heavy' });
    const b = held('b', { group: 'heavy' });
    const c = held('c');
    void q.add(a.job);
    void q.add(b.job);
    void q.add(c.job);
    expect([a.calls(), b.calls(), c.calls()]).toEqual([1, 0, 1]);
  });

  it('a group not in settings has no cap', () => {
    const { q } = rig({ groups: { heavy: 1 } });
    const a = held('a', { group: 'slow' });
    const b = held('b', { group: 'slow' });
    void q.add(a.job);
    void q.add(b.job);
    expect([a.calls(), b.calls()]).toEqual([1, 1]);
  });

  it('slots falling under used: running jobs go on, nothing new starts, later ticks start again', async () => {
    const { q, m, tick } = rig({ slots: 2 });
    const a = held('a');
    const b = held('b');
    const c = held('c');
    const pa = q.add(a.job);
    void q.add(b.job);
    m.cur = { ...m.cur, ceiling: { pct: 100, min: 1, max: 1 } };
    void q.add(c.job);
    expect(c.calls()).toBe(0);
    a.go();
    await pa;
    expect(c.calls()).toBe(0);
    m.cur = { ...m.cur, ceiling: { pct: 100, min: 2, max: 2 } };
    tick();
    expect(c.calls()).toBe(1);
  });

  it('work that calls add does not start anything twice', async () => {
    const { q } = rig();
    const inner = held('inner');
    let outerCalls = 0;
    const p = q.add({ name: 'outer', work: async () => { outerCalls++; void q.add(inner.job); return 'x'; } });
    await p;
    expect(outerCalls).toBe(1);
    expect(inner.calls()).toBe(1);
  });
});

describe('job queue aborts, failures', () => {
  it('abort while waiting rejects, never calls work, empties the list', async () => {
    const { q } = rig({ slots: 1 });
    const a = held('a');
    const ac = new AbortController();
    const b = held('b', { signal: ac.signal });
    void q.add(a.job);
    const pb = q.add(b.job);
    ac.abort();
    await expect(pb).rejects.toBeInstanceOf(JobCancelled);
    expect(b.calls()).toBe(0);
    expect(q.state().waiting).toEqual([]);
  });

  it('aborted before add rejects the same way', async () => {
    const { q } = rig();
    const ac = new AbortController();
    ac.abort();
    const a = held('a', { signal: ac.signal });
    await expect(q.add(a.job)).rejects.toBeInstanceOf(JobCancelled);
    expect(a.calls()).toBe(0);
  });

  it('abort after start does nothing', async () => {
    const { q } = rig();
    const ac = new AbortController();
    const a = held('a', { signal: ac.signal });
    const pa = q.add(a.job);
    ac.abort();
    expect(names(q.state().running)).toEqual(['a']);
    a.go('fine');
    await expect(pa).resolves.toBe('fine');
  });

  it('work that rejects rejects the promise and frees the slot', async () => {
    const { q } = rig({ slots: 1 });
    const a = held('a');
    const b = held('b');
    const pa = q.add(a.job);
    void q.add(b.job);
    a.fail(new Error('bad'));
    await expect(pa).rejects.toThrow('bad');
    expect(b.calls()).toBe(1);
  });

  it('work that throws synchronously does the same', async () => {
    const { q } = rig({ slots: 1 });
    const b = held('b');
    const pa = q.add({ name: 'a', work: () => { throw new Error('sync'); } });
    void q.add(b.job);
    await expect(pa).rejects.toThrow('sync');
    expect(b.calls()).toBe(1);
    expect(names(q.state().running)).toEqual(['b']);
  });
});

describe('job queue busy machine', () => {
  it('a busy machine with auto true starts the job', () => {
    const { q, m } = rig();
    busy(m);
    const a = held('a', { auto: () => true });
    void q.add(a.job);
    expect(a.calls()).toBe(1);
  });

  it('busy, no auto, 3 jobs: one ask with the exact words', () => {
    const { q, m } = rig();
    busy(m);
    void q.add(held('a').job);
    void q.add(held('b').job);
    void q.add(held('c').job);
    const s = q.state();
    expect(s.running).toEqual([]);
    expect(s.ask?.words).toBe('Machine busy (CPU 94 %, 16.0 GB free). Start a now?');
    expect(names(s.waiting)).toEqual(['a', 'b', 'c']);
  });

  it('an auto job behind a held one starts', () => {
    const { q, m } = rig();
    busy(m);
    const a = held('a');
    const b = held('b', { auto: () => true });
    void q.add(a.job);
    void q.add(b.job);
    expect([a.calls(), b.calls()]).toEqual([0, 1]);
  });

  it('an asked job aborted clears the ask; the next held job asks', async () => {
    const { q, m } = rig();
    busy(m);
    const ac = new AbortController();
    const pa = q.add(held('a', { signal: ac.signal }).job);
    void q.add(held('b').job);
    ac.abort();
    await expect(pa).rejects.toBeInstanceOf(JobCancelled);
    expect(q.state().ask?.words).toContain('Start b now?');
  });

  it('an asked job whose auto turns true: ask clears, it starts, the next asks', () => {
    const { q, m, tick } = rig();
    busy(m);
    let on = false;
    const a = held('a', { auto: () => on });
    void q.add(a.job);
    void q.add(held('b').job);
    expect(q.state().ask?.words).toContain('Start a now?');
    on = true;
    tick();
    expect(a.calls()).toBe(1);
    expect(q.state().ask?.words).toContain('Start b now?');
  });

  it('Start starts that job and the next job asks', () => {
    const { q, m } = rig();
    busy(m);
    const a = held('a');
    void q.add(a.job);
    void q.add(held('b').job);
    const id = q.state().ask!.id;
    expect(q.answer(id, 'start')).toBe(true);
    expect(a.calls()).toBe(1);
    expect(q.state().ask?.words).toContain('Start b now?');
  });

  it('Wait: no ask while busy; a tick under the line starts them with no ask', () => {
    const { q, m, tick } = rig();
    busy(m);
    const a = held('a');
    const b = held('b');
    void q.add(a.job);
    void q.add(b.job);
    expect(q.answer(q.state().ask!.id, 'wait')).toBe(true);
    expect(q.state().ask).toBeUndefined();
    tick();
    expect(q.state().ask).toBeUndefined();
    expect(a.calls() + b.calls()).toBe(0);
    m.s = idle();
    tick();
    expect([a.calls(), b.calls()]).toEqual([1, 1]);
    expect(q.state().ask).toBeUndefined();
  });

  it('no answer, under the line: the ask goes and the job starts', () => {
    const { q, m, tick } = rig();
    busy(m);
    const a = held('a');
    void q.add(a.job);
    expect(q.state().ask).toBeDefined();
    m.s = idle();
    tick();
    expect(a.calls()).toBe(1);
    expect(q.state().ask).toBeUndefined();
  });

  it('answer on a wrong id is false', () => {
    const { q, m } = rig();
    busy(m);
    void q.add(held('a').job);
    expect(q.answer('nope', 'start')).toBe(false);
  });
});

describe('job queue state and close', () => {
  it('state reads fresh limits and sample with no pump', () => {
    const { q, m } = rig();
    expect(q.state().slots).toBe(3);
    expect(q.state().busy).toBeUndefined();
    m.cur = { ...m.cur, ceiling: { pct: 100, min: 2, max: 2 } };
    busy(m);
    const s = q.state();
    expect(s.slots).toBe(2);
    expect(s.busy).toEqual({ cpuPct: 94, freeGb: 16 });
  });

  it('close clears the timer and rejects waiting jobs', async () => {
    const { q, cleared } = rig({ slots: 1 });
    void q.add(held('a').job);
    const pb = q.add(held('b').job);
    q.close();
    expect(cleared()).toBe(true);
    await expect(pb).rejects.toBeInstanceOf(JobCancelled);
  });

  it('a running job ending after close starts nothing', async () => {
    const { q, tick } = rig({ slots: 1 });
    const a = held('a');
    const pa = q.add(a.job);
    const pb = q.add(held('b').job);
    q.close();
    await expect(pb).rejects.toBeInstanceOf(JobCancelled);
    a.go();
    await pa;
    await flush();
    tick();
    expect(q.state().running).toEqual([]);
  });

  it('add after close rejects with JobCancelled', async () => {
    const { q } = rig();
    q.close();
    const a = held('a');
    await expect((q as JobQueue).add(a.job)).rejects.toBeInstanceOf(JobCancelled);
    expect(a.calls()).toBe(0);
  });

  it('poke after close starts nothing', () => {
    const { q } = rig({ slots: 1 });
    q.close();
    expect(() => q.poke()).not.toThrow();
    expect(q.state().running).toEqual([]);
  });
});

describe('job queue why and since', () => {
  const whyOf = (q: JobQueue, name: string) => q.state().waiting.find((w) => w.name === name)?.why;

  it('same files: the second waits for the first', () => {
    const { q } = rig();
    void q.add(held('a', { files: ['src/**'] }).job);
    void q.add(held('b', { files: ['src/x.ts'] }).job);
    expect(whyOf(q, 'b')).toBe('for a (same files)');
  });

  it('a group cap of 1', () => {
    const { q } = rig({ groups: { heavy: 1 } });
    void q.add(held('a', { group: 'heavy' }).job);
    void q.add(held('b', { group: 'heavy' }).job);
    expect(whyOf(q, 'b')).toBe('heavy runs 1 at a time');
  });

  it('full slots: every entry behind the break gets the why', () => {
    const { q } = rig({ slots: 2 });
    void q.add(held('a').job);
    void q.add(held('b').job);
    void q.add(held('c').job);
    void q.add(held('d').job);
    expect(whyOf(q, 'c')).toBe('for a free slot (2 of 2 in use)');
    expect(whyOf(q, 'd')).toBe('for a free slot (2 of 2 in use)');
  });

  it('ready false says what it needs, and the why is gone once it starts', () => {
    const { q } = rig();
    let ok = false;
    void q.add(held('a', { ready: () => ok }).job);
    expect(whyOf(q, 'a')).toBe('for the tasks it needs');
    ok = true;
    q.poke();
    expect(q.state().running[0]!.why).toBeUndefined();
  });

  it('a started entry has no why, and every entry has since', () => {
    const { q } = rig();
    const t = Date.now();
    void q.add(held('a').job);
    const v = q.state().running[0]!;
    expect(v.why).toBeUndefined();
    expect(v.since).toBeGreaterThanOrEqual(t);
  });
});

describe('job queue files, ready, ahead', () => {
  it('overlapping files: the second waits until the first ends', async () => {
    const { q } = rig();
    const a = held('a', { files: ['src/**'] });
    const b = held('b', { files: ['src/x.ts'] });
    const pa = q.add(a.job);
    void q.add(b.job);
    expect(b.calls()).toBe(0);
    a.go();
    await pa;
    expect(b.calls()).toBe(1);
  });

  it('disjoint files both run, and a job with no files runs beside one with', () => {
    const { q } = rig();
    const a = held('a', { files: ['src/**'] });
    const b = held('b', { files: ['lib/**'] });
    const c = held('c');
    void q.add(a.job);
    void q.add(b.job);
    void q.add(c.job);
    expect([a.calls(), b.calls(), c.calls()]).toEqual([1, 1, 1]);
  });

  it('a job blocked by files lets a later fitting job pass', () => {
    const { q } = rig();
    const a = held('a', { files: ['src/**'] });
    const b = held('b', { files: ['src/x.ts'] });
    const c = held('c', { files: ['lib/**'] });
    void q.add(a.job);
    void q.add(b.job);
    void q.add(c.job);
    expect([b.calls(), c.calls()]).toEqual([0, 1]);
  });

  it('ready false is skipped with no ask, and poke starts it once true', () => {
    const { q, m } = rig();
    busy(m);
    let ok = false;
    const a = held('a', { ready: () => ok });
    void q.add(a.job);
    expect(q.state().ask).toBeUndefined();
    expect(a.calls()).toBe(0);
    ok = true;
    q.poke();
    expect(q.state().ask?.words).toContain('Start a now?');
  });

  it('poke starts a job whose ready turned true', () => {
    const { q } = rig();
    let ok = false;
    const a = held('a', { ready: () => ok });
    void q.add(a.job);
    expect(a.calls()).toBe(0);
    ok = true;
    q.poke();
    expect(a.calls()).toBe(1);
  });

  it('an ahead job runs before three waiting ones', async () => {
    const { q } = rig({ slots: 1 });
    const a = held('a');
    const pa = q.add(a.job);
    const w = [held('w1'), held('w2'), held('w3')];
    for (const x of w) void q.add(x.job);
    expect(names(q.state().waiting)[0]).toBe('w1');
    const ahead = held('ahead');
    void q.add({ ...ahead.job, ahead: true });
    expect(names(q.state().waiting)[0]).toBe('ahead');
    a.go();
    await pa;
    expect(ahead.calls()).toBe(1);
    expect(w[0].calls()).toBe(0);
  });

  it('an ahead job too heavy for the free slots waits and blocks the scan', () => {
    const { q } = rig();
    const a = held('a');
    const big = held('big', { weight: 3, ahead: true });
    const c = held('c');
    void q.add(a.job);
    void q.add(big.job);
    void q.add(c.job);
    expect([big.calls(), c.calls()]).toEqual([0, 0]);
  });
});
