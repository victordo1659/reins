// Scheduled jobs over many ticks: the rows that hold a live run and the day's money, a job edited or deleted, and a run cut by a restart.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cronApi } from '../src/mods/scheduler/api.js';
import { readJobs, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';
import { createRunner } from '../src/mods/scheduler/run.js';
import type { SchedulerHost } from '../src/scheduler-host.js';

vi.mock('../src/mods/scheduler/deliver.js', () => ({ deliver: vi.fn(async () => undefined) }));
vi.setConfig({ testTimeout: 60_000 });
const MIN = 60_000;
const T0 = new Date(2026, 5, 10, 8, 0).getTime();
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function rig(t0: number, settings: Record<string, unknown> = {}, o: Partial<Job> = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-cron-rows-')));
  dirs.push(dir);
  const cwd = path.join(dir, 'proj');
  fs.mkdirSync(cwd);
  const h = { t: t0, started: 0, stops: [] as string[], released: [] as string[], chats: new Map<string, ReturnType<SchedulerHost['chatState']>>() };
  const host = {
    dir, now: () => h.t, every: () => () => undefined, setting: (k: string) => settings[k],
    startChat: async () => { const id = `c${++h.started}`; h.chats.set(id, { status: 'running' }); return { sessionId: id }; },
    chatState: (id: string) => h.chats.get(id), stop: (id: string) => { h.stops.push(id); }, release: (id: string) => { h.released.push(id); }, note: () => undefined,
  } as unknown as SchedulerHost;
  const book = { read: () => readJobs(dir).jobs, write: (j: Job[]) => writeJobs(dir, j) };
  book.write([{ id: 'j1', name: 'probe', schedule: 'every 10m', prompt: 'hello', cwd, deliver: [], paused: false, by: 'user', nextAt: t0, runs: [], ...o } as Job]);
  const runner = createRunner(host, book);
  return { h, book, runner, job: () => book.read()[0]!, api: cronApi(host, book, runner.runNow) };
}

describe('what a job shows and spends (W64)', () => {
  it('a run ended by the time limit stays in the list, and the skipped slots beside it are one row', async () => {
    const r = rig(T0, { 'cron.maxMinutes': 240 });
    for (let i = 0; i < 26; i++) { await r.runner.tick(); r.h.t += 10 * MIN; }
    expect(r.job().runs.map((x) => [x.status, x.count])).toEqual([['stopped', undefined], ['skipped', 24], ['running', undefined]]);
    expect(r.h.stops).toEqual(['c1']);
  });
  it('ten runs of $0.10 use up $1 a day', async () => {
    const r = rig(new Date(2026, 5, 10, 0, 5).getTime(), { 'cron.dayUsd': 1 });
    for (let i = 0; i < 20; i++) {
      await r.runner.tick();
      for (const [id, c] of r.h.chats) if (c?.status === 'running') r.h.chats.set(id, { status: 'idle', costUsd: 0.1 });
      r.h.t += 5000; r.runner.watch(); r.h.t += 10 * MIN - 5000;
    }
    expect(r.h.started).toBe(10);
  });
});

describe('a run longer than 20 slots', () => {
  it('is never joined by a second one', async () => {
    const r = rig(T0);
    for (let i = 0; i < 30; i++) { await r.runner.tick(); r.h.t += 10 * MIN; }
    expect(r.h.started).toBe(1);
    expect(r.job().runs.length).toBeLessThanOrEqual(21);
  });

  it('is still ended by cron.maxMinutes', async () => {
    const r = rig(T0, { 'cron.maxMinutes': 240 });
    for (let i = 0; i < 26; i++) { await r.runner.tick(); r.h.t += 10 * MIN; }
    expect(r.h.stops).toContain('c1');
  });
});

describe('cron.dayUsd', () => {
  it.each([[1, 10], [3, 30]])('$%i a day with $0.10 runs gives %i runs, however many slots are skipped', async (usd, runs) => {
    const r = rig(new Date(2026, 5, 10, 0, 5).getTime(), { 'cron.dayUsd': usd });
    for (let i = 0; i < 140; i++) {
      await r.runner.tick();
      for (const [id, c] of r.h.chats) if (c?.status === 'running') r.h.chats.set(id, { status: 'idle', costUsd: 0.1 });
      r.h.t += 5000; r.runner.watch(); r.h.t += 10 * MIN - 5000;
    }
    expect(r.h.started).toBeGreaterThanOrEqual(runs);
    expect(r.h.started).toBeLessThanOrEqual(runs + 1);   // ten times 0.1 is a hair under 1
  });

  it('counts a run that a restart closed out', async () => {
    const r = rig(T0, { 'cron.dayUsd': 1 }, { schedule: 'every 1h', runs: [{ at: T0 - 60 * MIN, status: 'running', sessionId: 'old' }] });
    r.h.chats.set('old', { status: 'idle', costUsd: 2 });
    r.runner.recover();
    expect(r.job().runs[0]).toMatchObject({ status: 'failed', costUsd: 2 });
    await r.runner.tick();
    expect(r.h.started).toBe(0);
  });
});

describe('changing a job', () => {
  it('a job whose repeats are used up can get a new schedule, and runs once more', async () => {
    const r = rig(T0, {}, { repeat: 1 });
    await r.runner.tick();
    expect(r.job()).toMatchObject({ ended: true, repeat: 0 });
    expect((await r.api({ method: 'PUT', sub: 'j1', body: { schedule: 'every 2h' } })).status).toBe(200);
    expect(r.job()).toMatchObject({ repeat: 1 });
    expect(r.job().ended).toBeFalsy();
  });

  it('deleting one stops its run and drops the rule that run had', async () => {
    const r = rig(T0);
    await r.runner.tick();
    expect((await r.api({ method: 'DELETE', sub: 'j1', body: {} })).status).toBe(200);
    expect([r.h.stops, r.h.released, r.book.read()]).toEqual([['c1'], ['c1'], []]);
  });

  it('a run that deletes its own job is not cut off', async () => {
    const r = rig(T0);
    await r.runner.tick();
    await r.api({ method: 'DELETE', sub: 'j1', body: {}, by: 'agent', from: 'c1' });
    expect([r.h.stops, r.h.released]).toEqual([[], ['c1']]);
  });
});
