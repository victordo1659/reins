// W66: a skipped time is not a run, a PC asleep is not a run going on, and 29 February is a day.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJobs, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';
import { createRunner } from '../src/mods/scheduler/run.js';
import { nextAfter, parseSchedule, type Good } from '../src/mods/scheduler/schedule.js';
import type { SchedulerHost } from '../src/scheduler-host.js';
import { cleanup, tmpDir } from './http-helpers.js';

vi.mock('../src/mods/scheduler/deliver.js', () => ({ deliver: vi.fn(async () => undefined) }));
afterEach(async () => { await cleanup(); });

const T0 = new Date(2026, 5, 10, 12, 0).getTime();
const MIN = 60_000;
function rig(o: Partial<Job>, settings: Record<string, unknown> = {}) {
  const dir = tmpDir();
  const h = { t: T0, started: 0, stops: [] as string[], chats: new Map<string, ReturnType<SchedulerHost['chatState']>>() };
  const host = {
    dir, now: () => h.t, every: () => () => undefined, setting: (k: string) => settings[k],
    startChat: async () => { const id = `c${++h.started}`; h.chats.set(id, { status: 'running' }); return { sessionId: id }; },
    chatState: (id: string) => h.chats.get(id), stop: (id: string) => { h.stops.push(id); }, note: () => undefined,
  } as unknown as SchedulerHost;
  writeJobs(dir, [{ id: 'j1', name: 'probe', schedule: 'every 10m', prompt: 'hello', cwd: tmpDir(), deliver: [], paused: false, by: 'user', nextAt: T0, runs: [], ...o }]);
  const runner = createRunner(host, { read: () => readJobs(dir).jobs, write: (j: Job[]) => writeJobs(dir, j) });
  return { h, runner, settings, job: () => readJobs(dir).jobs[0]! };
}
const spent = { at: T0 - MIN, endedAt: T0, status: 'done' as const, costUsd: 5 };
const idle = (x: ReturnType<typeof rig>) => { for (const k of x.h.chats.keys()) x.h.chats.set(k, { status: 'idle', costUsd: 0 }); };

describe('skipped times', () => {
  it('do not use up repeat', async () => {
    const x = rig({ repeat: 3 });
    await x.runner.tick();
    for (let i = 0; i < 2; i++) { x.h.t += 10 * MIN; await x.runner.tick(); }
    idle(x);
    for (let i = 0; i < 6; i++) { x.h.t += 10 * MIN; await x.runner.tick(); idle(x); }
    expect(x.h.started).toBe(3);
    expect(x.job()).toMatchObject({ ended: true, repeat: 0 });
  });

  it.each([true, false])('a one-time job over the day limit waits, says why, and runs the next day once (catchUp %s)', async (catchUp) => {
    const x = rig({ schedule: '2026-06-10T12:00', runs: [spent], catchUp }, { 'cron.dayUsd': 1 });
    await x.runner.tick();
    x.h.t += 30 * MIN;
    await x.runner.tick();
    expect(x.job().ended).toBeFalsy();
    expect(x.job().runs.slice(1)).toMatchObject([{ status: 'skipped', why: 'today\'s $1 for scheduled runs is used, so it runs when the limit allows' }]);
    expect(x.job().runs[1]!.count).toBeUndefined();
    x.h.t += 24 * 60 * MIN;
    await x.runner.tick();
    idle(x);
    x.h.t += MIN;
    await x.runner.tick();
    await x.runner.tick();
    expect(x.h.started).toBe(1);
    expect(x.job().ended).toBe(true);
  });

  it('a waiting one-time job started by Run now does not run a second time', async () => {
    const x = rig({ schedule: '2026-06-10T12:00', runs: [spent] }, { 'cron.dayUsd': 1 });
    await x.runner.tick();
    await x.runner.runNow('j1');
    idle(x);
    x.h.t += 24 * 60 * MIN;
    await x.runner.tick();
    await x.runner.tick();
    expect(x.h.started).toBe(1);
  });
});

describe('cron.maxMinutes and a PC that sleeps', () => {
  it.each(['watch', 'tick'] as const)('time asleep is not counted (first look after wake: %s)', async (first) => {
    const x = rig({ schedule: '0 12 * * *' }, { 'cron.maxMinutes': 30 });
    await x.runner.tick();
    const awake = (min: number) => { for (let i = 0; i < min * 30; i++) { x.h.t += 2000; x.runner.watch(); } };
    awake(5);
    x.h.t += 8 * 60 * MIN;
    if (first === 'watch') x.runner.watch(); else await x.runner.tick();
    awake(20);
    expect(x.h.stops).toEqual([]);
    awake(6);
    expect(x.h.stops).toEqual(['c1']);
  });
});

describe('29 February', () => {
  const next = (line: string, y: number, m: number): number | undefined => nextAfter(parseSchedule(line, T0) as Good, new Date(y, m, 1).getTime());
  it('is found, also over the years with no leap day', () => {
    expect(next('0 9 29 2 *', 2026, 5)).toBe(new Date(2028, 1, 29, 9).getTime());
    expect(next('0 9 29 2 *', 2096, 2)).toBe(new Date(2104, 1, 29, 9).getTime());
  });
  it('a date that never comes is still none', () => { expect(next('0 9 30 2 *', 2026, 0)).toBeUndefined(); });
});
