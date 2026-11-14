// W6 B3a: the job notes lane (stub store, stub memory, fake clock).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAutoJobs, jobTask } from '../src/auto-jobs.js';
import type { AutoIdle, AutoJobRow, LedgerRow } from '../src/growth-types.js';
import type { PointChoice, PointFile, PointRow } from '../src/safety-types.js';
import type { LogRow } from '../src/store.js';

const NOON = new Date(2026, 10, 11, 12, 0, 0).getTime();
const HOUR = 3_600_000;
const NOT_OPEN = 'cwd must be the folder of an open session.';
const FILE: PointFile = { path: 'src/a.ts', was: 'changed', add: 2, del: 1 };
const PID = 'r_aaaa1111';

const msg = (seq: number, text: string, extra: object = {}, ts = NOON): LogRow => ({ sessionId: 's1', seq, ts, type: 'message', data: { role: 'user', text, ...extra } });
const point = (seq: number, id = PID, extra: Partial<PointRow> = {}, ts = NOON): LogRow => ({
  sessionId: 's1', seq, ts, type: 'point',
  data: { id, at: NOON, ms: 5, ended: NOON, before: 'c1', after: 'c2', files: [FILE], ...extra } satisfies PointRow,
});
const choice = (seq: number, to: PointChoice['to'], id = PID): LogRow => ({ sessionId: 's1', seq, ts: NOON, type: 'point_choice', data: { id, to, at: NOON } satisfies PointChoice });

function setup(o: { log?: LogRow[]; seen?: number; on?: boolean; core?: { on?: boolean; storeChats?: boolean }; ledger?: LedgerRow[]; remember?: (w: unknown) => unknown; start?: number } = {}) {
  const log = o.log ?? [];
  let seen = o.seen;
  const put = vi.fn((_id: string, _lane: 'job' | 'said', seq: number) => { seen = seq; });
  const remembered: Array<{ cwd: string; w: Record<string, unknown>; by: Record<string, unknown> }> = [];
  const hidden: unknown[][] = [];
  const logged: Array<{ type: string; data: AutoJobRow }> = [];
  const memory = {
    on: () => o.on ?? true,
    remember: vi.fn(async (cwd: string, w: never, by: never) => {
      remembered.push({ cwd, w, by });
      return (o.remember?.(w) ?? { id: `m${remembered.length}`, kind: 'outcome', seq: 100 + remembered.length }) as never;
    }),
    hide: vi.fn(async (...a: unknown[]) => { hidden.push(a); return undefined; }),
    ledger: vi.fn(async () => o.ledger ?? []),
  };
  const lane = createAutoJobs({
    store: { readLog: (_id, after = 0) => log.filter((r) => r.seq > after), autoSeen: () => seen, putAutoSeen: put },
    memory,
    core: () => ({ on: true, storeChats: true, ...o.core }) as never,
    red: (s) => s.replace(/sk-[a-z0-9-]+/g, '[key]'),
    clock: () => o.start ?? NOON,
  });
  const idle: AutoIdle = { sessionId: 's1', cwd: '/proj', provider: 'p', fenced: false, log: (type, data) => { logged.push({ type, data: data as AutoJobRow }); } };
  return { log, lane, idle, put, remembered, hidden, logged, memory, seen: () => seen };
}

afterEach(() => { vi.useRealTimers(); });

describe('auto-jobs', () => {
  it('a job that changed files writes one keyed job note', async () => {
    const t = setup({ log: [msg(1, 'Fix the login'), point(2, PID, { check: { command: 'npm test', exitCode: 0, passed: true, ms: 12000, tail: '' } })] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(1);
    const { cwd, w, by } = t.remembered[0]!;
    expect(cwd).toBe('/proj');
    expect(w).toMatchObject({ purpose: 'outcome', title: 'Job finished: Fix the login', paths: ['src/a.ts'], inferred: false, key: `job-${PID}`, by: { session: 's1' } });
    expect(w.text).toBe('Task: Fix the login\nChanged: src/a.ts +2 -1\nCheck: npm test passed in 12 s');
    expect(by).toEqual({ by: 'auto', from: { sessionId: 's1', seq: 2 }, what: 'job' });
    expect(t.logged).toEqual([{ type: 'auto_job', data: { at: NOON, point: PID, seq: 101 } }]);
    expect(t.seen()).toBe(2);
  });

  it('a point inside a playbook job writes none', async () => {
    const t = setup({ log: [msg(1, 'Run the playbook'), { sessionId: 's1', seq: 2, ts: NOON, type: 'receipt', data: {} }, point(3)] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(0);
    expect(t.seen()).toBe(3);
    // the same rows without the receipt are noted
    const u = setup({ log: [msg(1, 'Run the playbook'), point(3)] });
    u.lane.idle(u.idle);
    await u.lane.settle();
    expect(u.remembered).toHaveLength(1);
  });

  it('jobTask finds the task and tells a run', () => {
    const task = msg(1, 'Fix the login');
    const reins = msg(2, 'by reins', { by: 'reins' });
    const cards = msg(3, 'from a card', { fromCards: true });
    const p = point(9);
    expect(jobTask([task, reins, cards, p], p)).toEqual({ task, fromRun: false });
    expect(jobTask([p], p)).toEqual({ fromRun: false });
    const receipt: LogRow = { sessionId: 's1', seq: 4, ts: NOON, type: 'receipt', data: {} };
    expect(jobTask([task, receipt, p], p)).toEqual({ task, fromRun: true });
    const detached: LogRow = { sessionId: 's1', seq: 4, ts: NOON, type: 'run_detached', runId: 'r1', data: {} };
    expect(jobTask([task, detached, p], p)).toEqual({ task, fromRun: true });
    // a run before the task does not make the job a run
    expect(jobTask([receipt, { ...task, seq: 5 }, p], p).fromRun).toBe(false);
  });

  it('a detached run writes no job note', async () => {
    const t = setup({ log: [msg(1, 'Run the playbook'), { sessionId: 's1', seq: 2, ts: NOON, type: 'run_detached', runId: 'r1', data: {} }, point(3)] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(0);
  });
  it('no point, no note', async () => {
    const t = setup({ log: [msg(1, 'What does this do?'), { sessionId: 's1', seq: 2, ts: NOON, type: 'message', data: { role: 'assistant', text: 'It parses.' } }, point(3, 'r_bbbb2222', { before: undefined, why: 'no shadow' }), point(4, 'r_cccc3333', { files: [] })] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(0);
    expect(t.logged).toEqual([]);
    expect(t.seen()).toBe(4);
  });

  it('a restored point hides its note', async () => {
    const note: LedgerRow = { seq: 7, at: NOON, store: 'k' as never, op: 'write', id: 'm1', title: 'Job finished: Fix the login', by: 'auto', what: 'job', from: { sessionId: 's1', seq: 2 } };
    const t = setup({ log: [msg(1, 'Fix the login'), point(2), choice(3, 'kept')], ledger: [note] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.hidden).toHaveLength(0);
    t.log.push(choice(4, 'restored'));
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.hidden).toEqual([['/proj', 'm1', true, { by: 'auto', what: 'job', from: { sessionId: 's1', seq: 2 } }]]);
    expect(t.logged.at(-1)).toEqual({ type: 'auto_job', data: { at: NOON, point: PID, hid: true } });
    expect(t.seen()).toBe(4);
  });

  it('the same title the same day is skipped', async () => {
    const same = (at: number): LedgerRow => ({ seq: 5, at, store: 'k' as never, op: 'write', id: 'm0', title: 'Job finished: Fix the login', by: 'auto', what: 'job' });
    const t = setup({ log: [msg(1, 'Fix the login'), point(2)], ledger: [same(NOON - HOUR)] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(0);
    expect(t.seen()).toBe(2);
    const u = setup({ log: [msg(1, 'Fix the login'), point(2)], ledger: [same(NOON - 24 * HOUR)] });
    u.lane.idle(u.idle);
    await u.lane.settle();
    expect(u.remembered).toHaveLength(1);
  });

  it('memory off or storeChats off writes nothing and moves the watermark', async () => {
    const log = (): LogRow[] => [msg(1, 'Fix the login'), point(2)];
    for (const o of [{ on: false }, { core: { on: false } }, { core: { storeChats: false } }]) {
      const t = setup({ log: log(), ...o });
      t.lane.idle(t.idle);
      await t.lane.settle();
      expect(t.remembered).toHaveLength(0);
      expect(t.seen()).toBe(2);
    }
    const t = setup({ log: log() });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(1);
  });

  it('first sight reads only the job that just ended, by log order (a clock that stepped back does not drop it)', async () => {
    const idleAt = (seq: number): LogRow => ({ sessionId: 's1', seq, ts: NOON, type: 'status', data: { status: 'idle' } });
    const old = [msg(1, 'Old task'), point(2, 'r_dddd4444'), idleAt(3)];
    // the new job's rows read an hour earlier than the lane's start: the clock stepped back
    const fresh = [msg(4, 'New task', {}, NOON - HOUR), point(5, 'r_eeee5555', {}, NOON - HOUR), idleAt(6)];
    const t = setup({ log: [...old, ...fresh] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered.map((r) => r.w.key)).toEqual(['job-r_eeee5555']);
    expect(t.remembered[0]!.w.title).toBe('Job finished: New task');
    expect(t.seen()).toBe(6);
    // with a watermark below them, every later row is read
    const u = setup({ log: [...old, ...fresh], seen: 0 });
    u.lane.idle(u.idle);
    await u.lane.settle();
    expect(u.remembered.map((r) => r.w.key)).toEqual(['job-r_dddd4444', 'job-r_eeee5555']);
  });

  it('a closed folder leaves the watermark', async () => {
    let open = false;
    const t = setup({ log: [msg(1, 'Fix the login'), point(2)], remember: () => (open ? undefined : { error: NOT_OPEN }) });
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(1);
    expect(t.put).not.toHaveBeenCalled();
    expect(t.seen()).toBeUndefined();
    open = true;
    t.lane.idle(t.idle);
    await t.lane.settle();
    expect(t.remembered).toHaveLength(2);
    expect(t.seen()).toBe(2);
  });

  it('the task line is redacted before it is cut', async () => {
    const t = setup({ log: [msg(1, `${'x'.repeat(290)} sk-secret-value-here`), point(2)] });
    t.lane.idle(t.idle);
    await t.lane.settle();
    const w = t.remembered[0]!.w;
    expect(String(w.text)).toContain('[key]');
    expect(String(w.text)).not.toContain('sk-');
    expect(String(w.title)).not.toContain('sk-');
  });

  it('idle never throws', async () => {
    const t = setup({ log: [msg(1, 'Fix the login'), point(2)], remember: () => { throw new Error('boom'); } });
    expect(() => t.lane.idle(t.idle)).not.toThrow();
    await expect(t.lane.settle()).resolves.toBeUndefined();
    expect(t.remembered).toHaveLength(1);
    expect(t.put).not.toHaveBeenCalled();
    const bad = createAutoJobs({
      store: { readLog: () => { throw new Error('db'); }, autoSeen: () => undefined, putAutoSeen: () => undefined },
      memory: t.memory, core: () => ({ on: true, storeChats: true }) as never, red: (s) => s,
    });
    expect(() => bad.idle(t.idle)).not.toThrow();
    await expect(bad.settle()).resolves.toBeUndefined();
  });

  it('settle gives up after 5 seconds', async () => {
    vi.useFakeTimers();
    const t = setup({ log: [msg(1, 'Fix the login'), point(2)], remember: () => new Promise(() => undefined) });
    t.lane.idle(t.idle);
    let done = false;
    void t.lane.settle().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(4900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
  });
});
