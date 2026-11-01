import { describe, it, expect } from 'vitest';
import { clampPct, resolveJobs, sameApp, slotsNow, type JobSettings, type MachineSample } from '../src/job-limits.js';

const base: JobSettings = {
  ceiling: { pct: 50, min: 2, max: 16 },
  cpuFree: { pct: 10, min: 1, max: 4 },
  ramFree: { pct: 10, min: 0.5, max: 8 },
  limited: { pct: 10, min: 1, max: 2 },
  limitApps: [],
  groups: {},
};
const sample = (m: Partial<MachineSample> = {}): MachineSample => ({ cores: 12, ramGb: 16, freeGb: 16, busyCores: 0, apps: [], caseless: true, ...m });
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 2);

describe('resolveJobs', () => {
  it('matches the spec columns and this machine', () => {
    expect(resolveJobs(base, { cores: 8, ramGb: 16 })).toEqual({ ceiling: 4, cpuFree: 1, ramFree: 1.6, limited: 1 });
    const b = resolveJobs(base, { cores: 24, ramGb: 64 });
    expect([b.ceiling, b.limited]).toEqual([12, 2]);
    near(b.cpuFree, 2.4);
    near(b.ramFree, 6.4);
    const c = resolveJobs(base, { cores: 12, ramGb: 15.73 });
    expect([c.ceiling, c.limited]).toEqual([6, 1]);
    near(c.cpuFree, 1.2);
    near(c.ramFree, 1.573);
  });
  it('small machine: min wins', () => {
    const r = resolveJobs(base, { cores: 1, ramGb: 2 });
    expect([r.ceiling, r.limited]).toEqual([2, 1]);
  });
  it('big machine: max wins', () => {
    const r = resolveJobs(base, { cores: 64, ramGb: 256 });
    expect(r).toEqual({ ceiling: 16, cpuFree: 4, ramFree: 8, limited: 2 });
  });
  it('floors the ceiling', () => {
    expect(resolveJobs({ ...base, ceiling: { pct: 25, min: 1, max: 16 } }, { cores: 10, ramGb: 16 }).ceiling).toBe(2);
  });
  it('limited above ceiling resolves to ceiling', () => {
    const s = { ...base, limited: { pct: 100, min: 8, max: 8 }, ceiling: { pct: 50, min: 1, max: 4 } };
    expect(resolveJobs(s, { cores: 64, ramGb: 16 })).toMatchObject({ ceiling: 4, limited: 4 });
  });
  it('clampPct is the clamp', () => {
    expect(clampPct({ pct: 50, min: 2, max: 16 }, 1)).toBe(2);
  });
});

describe('sameApp', () => {
  it('caseless drops case and a final .exe on both', () => {
    expect(sameApp('Game', 'GAME.EXE', true)).toBe(true);
    expect(sameApp('game.exe', 'Game', true)).toBe(true);
    expect(sameApp('Game', 'GAME.EXE', false)).toBe(false);
  });
  it('takes the base name of both', () => {
    expect(sameApp('C:\\apps\\game.exe', 'game.exe', true)).toBe(true);
    expect(sameApp('/usr/bin/editor', 'editor', false)).toBe(true);
  });
  it('long name matches its first 15 characters when not caseless', () => {
    const long = 'a-very-long-name-here';
    expect(long.length).toBe(21);
    expect(sameApp(long, long.slice(0, 15), false)).toBe(true);
    expect(sameApp(long, long.slice(0, 14), false)).toBe(false);
    expect(sameApp(long, long.slice(0, 15), true)).toBe(false);
  });
});

describe('slotsNow', () => {
  const s: JobSettings = { ...base, limitApps: ['game.exe'] };
  it('normal: ceiling, no busy', () => {
    expect(slotsNow(s, sample())).toEqual({ slots: 6 });
  });
  it('listed app running: limited, limiting set', () => {
    const r = slotsNow(s, sample({ apps: ['game.exe'] }));
    expect(r.slots).toBe(1);
    expect(r.limiting).toBe('game.exe');
    expect(r.busy).toBeUndefined();
  });
  it('unlisted app and empty list keep the ceiling', () => {
    expect(slotsNow(s, sample({ apps: ['other.exe'] })).slots).toBe(6);
    expect(slotsNow(base, sample({ apps: ['game.exe'] })).slots).toBe(6);
  });
  it('CPU over the line is busy and slots stay', () => {
    const r = slotsNow(s, sample({ busyCores: 11 }));
    expect(r.slots).toBe(6);
    expect(r.busy).toEqual({ cpuPct: 92, freeGb: 16 });
  });
  it('CPU exactly on the line is not busy', () => {
    expect(slotsNow(s, sample({ cores: 10, busyCores: 9 })).busy).toBeUndefined();
  });
  it('RAM over the line is busy, on the line is not', () => {
    expect(slotsNow(s, sample({ ramGb: 16, freeGb: 1.5 })).busy).toEqual({ cpuPct: 0, freeGb: 1.5 });
    expect(slotsNow(s, sample({ ramGb: 16, freeGb: 1.6 })).busy).toBeUndefined();
  });
  it('first reading: CPU is not over, RAM still counts', () => {
    const none = sample({ busyCores: undefined });
    expect(slotsNow(s, none).busy).toBeUndefined();
    expect(slotsNow(s, { ...none, freeGb: 0.1 }).busy).toEqual({ cpuPct: 0, freeGb: 0.1 });
  });
  it('busy and listed app together', () => {
    const r = slotsNow(s, sample({ apps: ['game.exe'], busyCores: 12 }));
    expect(r.slots).toBe(1);
    expect(r.busy).toBeDefined();
  });
});
