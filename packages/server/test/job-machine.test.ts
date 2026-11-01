import { describe, it, expect } from 'vitest';
import { busyCores, createSampler, type CpuTimes } from '../src/job-machine.js';

const GB = 2 ** 30;
const cores = (n: number, idle: number, total: number): CpuTimes[] => Array.from({ length: n }, () => ({ idle, total }));

function rig(over: { want?: boolean; list?: () => Promise<string[]> } = {}) {
  const s = { now: 0, cpus: cores(4, 0, 0), free: 8 * GB, calls: 0, cpuReads: 0, want: over.want ?? true };
  const held: { res: (l: string[]) => void; rej: (e: Error) => void }[] = [];
  const sampler = createSampler({
    clock: () => s.now,
    cpus: () => { s.cpuReads++; return s.cpus; },
    freeBytes: () => s.free,
    totalBytes: () => 16 * GB,
    listApps: over.list ?? (() => { s.calls++; return new Promise((res, rej) => held.push({ res, rej })); }),
    wantApps: () => s.want,
    caseless: true,
  });
  return { s, held, sampler };
}
const flush = () => Promise.resolve().then(() => Promise.resolve()).then(() => Promise.resolve());

describe('busyCores', () => {
  it('sums the busy share over all cores', () => {
    expect(busyCores(cores(4, 0, 0), cores(4, 50, 100))).toBeCloseTo(2);
  });
  it('is undefined for different lengths or no time passed', () => {
    expect(busyCores(cores(2, 0, 0), cores(4, 5, 10))).toBeUndefined();
    expect(busyCores(cores(4, 5, 10), cores(4, 5, 10))).toBeUndefined();
  });
});

describe('createSampler', () => {
  it('first read has no busyCores and converts bytes to GB', () => {
    const { sampler } = rig();
    const m = sampler.read();
    expect(m.busyCores).toBeUndefined();
    expect(m.cores).toBe(4);
    expect(m.ramGb).toBe(16);
    expect(m.freeGb).toBe(8);
    expect(m.caseless).toBe(true);
  });

  it('returns the cached object at 4 s and recomputes at 4.5 s', () => {
    const { s, sampler } = rig();
    const a = sampler.read();
    const reads = s.cpuReads;
    s.now = 4000;
    s.cpus = cores(4, 50, 100);
    expect(sampler.read()).toBe(a);
    expect(s.cpuReads).toBe(reads);
    s.now = 4500;
    const b = sampler.read();
    expect(b).not.toBe(a);
    expect(b.busyCores).toBeCloseTo(2);
  });

  it('never lists apps when wantApps is false', () => {
    const { s, sampler } = rig({ want: false });
    sampler.read();
    s.now = 60000;
    expect(sampler.read().apps).toEqual([]);
    expect(s.calls).toBe(0);
  });

  it('does not call listApps twice while one is pending, and lands the list on the next read', async () => {
    const { s, held, sampler } = rig();
    expect(sampler.read().apps).toEqual([]);
    s.now = 1000;
    sampler.read();
    s.now = 40000;
    sampler.read();
    expect(s.calls).toBe(1);
    held[0].res(['game.exe']);
    await flush();
    expect(sampler.read().apps).toEqual(['game.exe']);
  });

  it('waits APPS_MS - 500 between list calls', async () => {
    const { s, held, sampler } = rig();
    sampler.read();
    held[0].res(['a']);
    await flush();
    s.now = 29000;
    sampler.read();
    expect(s.calls).toBe(1);
    s.now = 29500;
    sampler.read();
    expect(s.calls).toBe(2);
  });

  it('keeps the last good list when a call rejects', async () => {
    const { s, held, sampler } = rig();
    sampler.read();
    held[0].res(['game.exe']);
    await flush();
    s.now = 30000;
    sampler.read();
    held[1].rej(new Error('timeout'));
    await flush();
    s.now = 35000;
    expect(sampler.read().apps).toEqual(['game.exe']);
  });

  it('a rejected first call gives [] and the next success fills it', async () => {
    const { s, held, sampler } = rig();
    sampler.read();
    held[0].rej(new Error('timeout'));
    await flush();
    s.now = 5000;
    expect(sampler.read().apps).toEqual([]);
    s.now = 30000;
    sampler.read();
    held[1].res(['editor']);
    await flush();
    expect(sampler.read().apps).toEqual(['editor']);
  });
});
