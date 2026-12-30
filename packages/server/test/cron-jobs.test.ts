import { existsSync, mkdtempSync, readdirSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addRun, checkJob, decide, problemOf, readJobs, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';

const at = (y: number, m: number, d: number, h = 0, mi = 0): number => new Date(y, m - 1, d, h, mi).getTime();
const T = at(2026, 12, 7, 12, 0);
const MIN = 60_000;
const job = (o: Partial<Job> = {}): Job => ({ id: 'j1', name: 'n', schedule: 'every 1h', prompt: 'hi', cwd: resolve('/x'), deliver: [], paused: false, by: 'user', nextAt: T, runs: [], ...o });
const home = (): string => mkdtempSync(join(tmpdir(), 'reins-cron-'));

describe('decide', () => {
  it('waits before nextAt', () => {
    expect(decide(job(), T - 1)).toMatchObject({ fire: false, nextAt: T });
  });
  it('fires late within grace, and steps past now', () => {
    const d = decide(job({ schedule: 'every 10m' }), T + 4 * MIN);
    expect(d).toMatchObject({ fire: true, nextAt: T + 10 * MIN, ended: false });
    expect(d.row).toBeUndefined();
  });
  it('a 3-hour gap on every 1h with catch-up gives one fire, next after now', () => {
    const d = decide(job(), T + 3 * 60 * MIN);
    expect(d.fire).toBe(true);
    expect(d.nextAt).toBe(T + 4 * 60 * MIN);
  });
  it('after a catch-up on every 1m the next fire is a period after the fire, not seconds later on the old anchor', () => {
    const now = T + 4.5 * MIN + 8000;
    const d = decide(job({ schedule: 'every 1m' }), now);
    expect(d.fire).toBe(true);
    expect(d.nextAt).toBe(now + MIN);
  });
  it('after a cron catch-up a slot within half a period is skipped', () => {
    const now = T + 28 * MIN; // 12:30 is 2 min away, under half of 10 min, so it is skipped
    const d = decide(job({ schedule: '*/10 * * * *' }), now);
    expect(d).toMatchObject({ fire: true, nextAt: T + 40 * MIN });
    expect(decide(job({ schedule: '*/10 * * * *' }), T + 21 * MIN).nextAt).toBe(T + 30 * MIN); // 9 min away stays
  });
  it('without catch-up books one missed row with the count', () => {
    const d = decide(job({ catchUp: false }), T + 150 * MIN);
    expect(d).toMatchObject({ fire: false, row: { status: 'missed', count: 3 }, nextAt: T + 180 * MIN });
  });
  it('counts missed cron slots', () => {
    const d = decide(job({ schedule: '*/10 * * * *', catchUp: false, nextAt: T }), T + 35 * MIN);
    expect(d.row).toEqual({ status: 'missed', count: 4 });
  });
  it('caps the missed count at 1000', () => {
    const d = decide(job({ schedule: 'every 1m', catchUp: false }), T + 5000 * MIN);
    expect(d.row?.count).toBe(1000);
  });
  it('a one-shot 3 hours late fires by default (and is marked caught up), and with catchUp false it is missed', () => {
    const one = '2026-12-07T12:00';
    expect(decide(job({ schedule: one }), T + 180 * MIN)).toMatchObject({ fire: true, caughtUp: true, ended: true });
    expect(decide(job({ schedule: one, catchUp: false }), T + 180 * MIN)).toMatchObject({ fire: false, row: { status: 'missed', count: 1 }, ended: true });
  });
  it('a fire within grace is not marked caught up', () => {
    expect(decide(job({ schedule: 'every 10m' }), T + 4 * MIN).caughtUp).toBeUndefined();
  });
  it('a late every-job fire is marked caught up', () => {
    expect(decide(job(), T + 3 * 60 * MIN).caughtUp).toBe(true);
  });
  it('a one-shot within grace fires and ends', () => {
    expect(decide(job({ schedule: '2026-12-07T12:00' }), T + MIN)).toMatchObject({ fire: true, ended: true });
  });
  it('repeat 2 ends after two fires', () => {
    const a = decide(job({ repeat: 2 }), T);
    expect(a).toMatchObject({ fire: true, repeat: 1, ended: false });
    const b = decide(job({ repeat: 1, nextAt: a.nextAt }), a.nextAt);
    expect(b).toMatchObject({ fire: true, repeat: 0, ended: true });
  });
  it('a paused or ended job does nothing', () => {
    expect(decide(job({ paused: true }), T + 1).fire).toBe(false);
    expect(decide(job({ ended: true }), T + 1).fire).toBe(false);
  });
});

describe('addRun', () => {
  it('keeps the last 20', () => {
    let j = job();
    for (let i = 0; i < 25; i++) j = addRun(j, { at: i, status: 'done' });
    expect(j.runs).toHaveLength(20);
    expect(j.runs[0].at).toBe(5);
  });
});

describe('jobs file', () => {
  it('round trips and leaves no temp file', () => {
    const dir = home();
    writeJobs(dir, [job()]);
    writeJobs(dir, [job({ name: 'two' })]);
    expect(readJobs(dir).jobs[0].name).toBe('two');
    expect(readdirSync(join(dir, 'cron'))).toEqual(['jobs.json']);
  });
  it('reads a missing file as empty', () => {
    expect(readJobs(home())).toEqual({ jobs: [] });
  });
  it('moves a file that does not parse and says so', () => {
    const dir = home();
    mkdirSync(join(dir, 'cron'));
    writeFileSync(join(dir, 'cron', 'jobs.json'), '{ nope');
    const r = readJobs(dir, 42);
    expect(r.jobs).toEqual([]);
    expect(problemOf(dir)).toContain('jobs.json.bad-42');
    expect(existsSync(join(dir, 'cron', 'jobs.json'))).toBe(false);
    expect(readFileSync(join(dir, 'cron', 'jobs.json.bad-42'), 'utf8')).toBe('{ nope');
  });
});

describe('checkJob', () => {
  const base = { name: 'n', schedule: 'every 1h', prompt: 'hi', cwd: resolve('/x') };
  const o = { has: (s: string) => s.includes('sk-secret'), capMax: 0 };
  const good = (raw: Record<string, unknown>, opt = o) => {
    const r = checkJob(raw, opt);
    if ('error' in r) throw new Error(r.error);
    return r.job;
  };
  const err = (raw: Record<string, unknown>, opt = o): string => {
    const r = checkJob(raw, opt);
    return 'error' in r ? r.error : '';
  };
  it('a job with no cap is valid', () => {
    expect(good(base).capUsd).toBeUndefined();
  });
  it('wants exactly one of prompt, playbook or script', () => {
    expect(err({ ...base, prompt: undefined })).toContain('a prompt, a playbook or a script');
    expect(err({ ...base, playbook: 'p' })).toContain('a prompt, a playbook or a script');
    expect(good({ ...base, prompt: undefined, playbook: 'p' }).playbook).toBe('p');
  });
  it('checks the cap', () => {
    expect(err({ ...base, capUsd: 0 })).toContain('over 0');
    expect(err({ ...base, capUsd: -1 })).toContain('over 0');
    expect(good({ ...base, capUsd: 0.5 }).capUsd).toBe(0.5);
  });
  it('clamps an agent cap only when capMax is set', () => {
    expect(good({ ...base, by: 'agent', capUsd: 9 }).capUsd).toBe(9);
    expect(good({ ...base, by: 'agent', capUsd: 9 }, { ...o, capMax: 1 }).capUsd).toBe(1);
    expect(good({ ...base, by: 'user', capUsd: 9 }, { ...o, capMax: 1 }).capUsd).toBe(9);
  });
  it('refuses model, effort and provider for the agent', () => {
    for (const k of ['model', 'effort', 'provider']) expect(err({ ...base, by: 'agent', [k]: 'x' })).toContain(`cannot set ${k}`);
    expect(good({ ...base, by: 'user', model: 'm' }).model).toBe('m');
  });
  it('refuses an approve field and any unknown one', () => {
    expect(err({ ...base, approve: 'fence' })).toContain('no approve field');
    expect(err({ ...base, colour: 'red' })).toContain('not a job field');
  });
  it('autoApprove is true or false, never the agent\'s, and a user job keeps it', () => {
    expect(err({ ...base, autoApprove: 'yes' })).toContain('autoApprove is true or false');
    expect(err({ ...base, by: 'agent', autoApprove: true })).toContain('cannot set autoApprove');
    expect(good({ ...base, autoApprove: true }).autoApprove).toBe(true);
    expect(good({ ...base, autoApprove: false }).autoApprove).toBe(false);
    expect(good(base)).not.toHaveProperty('autoApprove');
    expect(err({ ...base, approve: 'fence' })).toContain('Use autoApprove');
  });
  it('checks deliveries', () => {
    expect(good({ ...base, deliver: ['delivery-app', 'toy:#general'] }).deliver).toEqual(['delivery-app', 'toy:#general']);
    expect(err({ ...base, deliver: ['bad id'] })).toContain('<id>:<target>');
    expect(err({ ...base, deliver: ['a:' + 'x'.repeat(201)] })).toContain('<id>:<target>');
    expect(err({ ...base, deliver: ['a:b\nc'] })).toContain('<id>:<target>');
  });
  it('checks the name', () => {
    expect(err({ ...base, name: '' })).toContain('name');
    expect(err({ ...base, name: 'x'.repeat(81) })).toContain('name');
    expect(err({ ...base, name: 'a\nb' })).toContain('name');
  });
  it('refuses text with a saved key', () => {
    expect(err({ ...base, prompt: 'use sk-secret now' })).toContain('saved key');
    expect(err({ ...base, name: 'sk-secret' })).toContain('saved key');
  });
  it('wants a full folder path', () => {
    expect(err({ ...base, cwd: 'rel/dir' })).toContain('full path');
  });
});
