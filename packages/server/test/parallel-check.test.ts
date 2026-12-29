import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ opts: undefined as any }));
vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  return { ...real, execFile: (_f: string, _a: string[], o: any, cb: (e: null, r: { stdout: string; stderr: string }) => void) => { seen.opts = o; cb(null, { stdout: 'ok\n', stderr: '' }); } };
});

import type { Runner } from '../src/mods/types.js';
import { checkIn, git } from '../src/parallel-run.js';
import type { RunDeps } from '../src/parallel-run.js';
import type { ParallelJob } from '../src/store.js';

let dir = '';
const q = (f: string) => `"${path.join(dir, f).replace(/\\/g, '/')}"`;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-check-'));
  // red.js prints what the env var asks and fails; one.js fails for a file whose name holds `hard`.
  fs.writeFileSync(path.join(dir, 'red.js'), "for (let i = 0; i < Number(process.env.EXTRA || 0); i++) console.log('line ' + i); console.log(process.env.OUT || ''); process.exitCode = process.env.GREEN ? 0 : 1;\n"); // not exit(): it can drop output still on its way
  fs.writeFileSync(path.join(dir, 'one.js'), "console.log('ran ' + process.argv[2]); process.exit(process.argv[2].includes('hard') ? 1 : 0);\n");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

interface Call { name: string; weight?: number; group?: string; ahead?: boolean }
function setup(over: Partial<Runner> = {}, o: { env?: Record<string, string>; runner?: boolean; job?: Partial<ParallelJob>; timeoutMs?: number; abortOnAlone?: boolean } = {}) {
  const calls: Call[] = [];
  const ctl = new AbortController();
  const saw: string[] = [];
  const runner: Runner = {
    failed: (out) => { saw.push(out); return out.split('\n').filter((l) => l.startsWith('FAIL ')).map((l) => l.slice(5).trim()); },
    one: (f) => `node ${q('one.js')} ${f}`,
    jobs: (files) => files.map((file) => ({ file })),
    ...over,
  };
  const d: RunDeps = {
    env: () => ({ ...process.env, ...(o.env ?? {}) }),
    signal: ctl.signal,
    save: () => {},
    timeoutMs: o.timeoutMs,
    runner: o.runner === false ? () => undefined : (id) => (id === 'toy' ? runner : undefined),
    job: (j) => {
      calls.push({ name: j.name, weight: j.weight, group: j.group, ahead: j.ahead });
      if (o.abortOnAlone && j.name.includes('alone')) ctl.abort();
      return j.work();
    },
  };
  const job = { gate: `node ${q('red.js')}`, runner: 'toy', ...(o.job ?? {}) } as ParallelJob;
  return { calls, saw, d, job };
}
const names = (c: Call[]) => c.map((x) => x.name);

describe('checkIn', () => {
  it('exit 0 is one job and no flaky', async () => {
    const s = setup({}, { env: { GREEN: '1' } });
    const r = await checkIn(s.job, dir, 'check', s.d);
    expect(r?.exitCode).toBe(0);
    expect(r?.flaky).toBeUndefined();
    expect(names(s.calls)).toEqual(['check']);
  });

  it('red with no runner is the whole retry', async () => {
    const s = setup({}, { env: { OUT: 'FAIL a.test.ts' } });
    delete (s.job as any).runner;
    const r = await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls)).toEqual(['check', 'check retry']);
    expect(r?.exitCode).toBe(1);
  });

  it('failed [] is the whole retry', async () => {
    const s = setup({}, { env: { OUT: 'nothing here' } });
    await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls)).toEqual(['check', 'check retry']);
  });

  it.each(['a b.test.ts', '../x', '--config=x'])('an unsafe file %s is the whole retry', async (file) => {
    const s = setup({ failed: () => [file] }, { env: { OUT: 'x' } });
    await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls)).toEqual(['check', 'check retry']);
  });

  it.each(['failed', 'jobs', 'one', 'tests'] as const)('a throw from %s is the whole retry', async (k) => {
    const boom = () => { throw new Error('boom'); };
    const s = setup({ failed: () => ['a.test.ts'], [k]: boom } as Partial<Runner>, { env: { OUT: 'x' } });
    s.job.expectFail = [{ test: 't', reason: 'r' }];
    await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls)).toEqual(['check', 'check retry']);
  });

  it('a runner that is not installed is the whole retry', async () => {
    const s = setup({}, { env: { OUT: 'FAIL a.test.ts' }, runner: false });
    await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls)).toEqual(['check', 'check retry']);
  });

  it('a timed out check is the whole retry even when its output parses', async () => {
    const s = setup({ failed: () => ['a.test.ts'] }, { timeoutMs: 1 });
    await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls)).toEqual(['check', 'check retry']);
  });

  it('one file that passes alone is flaky', async () => {
    const s = setup({}, { env: { OUT: 'FAIL a.test.ts' } });
    const r = await checkIn(s.job, dir, 'check', s.d);
    expect(r?.exitCode).toBe(0);
    expect(r?.flaky).toEqual(['a.test.ts']);
    expect(names(s.calls)).toEqual(['check', 'check alone a.test.ts']);
  });

  it('two files, one hard: exit 1, the hard file named, the other flaky', async () => {
    const s = setup({}, { env: { OUT: 'FAIL a.test.ts\nFAIL hard.test.ts' } });
    const r = await checkIn(s.job, dir, 'check', s.d);
    expect(r?.exitCode).toBe(1);
    expect(r?.stdout).toContain('hard.test.ts:');
    expect(r?.stdout).toContain('ran hard.test.ts');
    expect(r?.flaky).toEqual(['a.test.ts']);
  });

  it('weight and group from jobs reach d.job, with ahead', async () => {
    const s = setup({ jobs: (files) => files.map((file) => ({ file, weight: 3, group: 'heavy' })) }, { env: { OUT: 'FAIL a.test.ts' } });
    await checkIn(s.job, dir, 'check', s.d, { ahead: true });
    expect(s.calls[1]).toEqual({ name: 'check alone a.test.ts', weight: 3, group: 'heavy', ahead: true });
  });

  it('a file jobs skips still runs', async () => {
    const s = setup({ jobs: (files) => files.slice(0, 1).map((file) => ({ file })) }, { env: { OUT: 'FAIL a.test.ts\nFAIL b.test.ts' } });
    await checkIn(s.job, dir, 'check', s.d);
    expect(names(s.calls).sort()).toEqual(['check', 'check alone a.test.ts', 'check alone b.test.ts']);
  });

  it('an abort during an alone job gives undefined', async () => {
    const s = setup({}, { env: { OUT: 'FAIL a.test.ts' }, abortOnAlone: true });
    expect(await checkIn(s.job, dir, 'check', s.d)).toBeUndefined();
  });

  it('failed sees a FAIL line that is 300 lines back', async () => {
    const s = setup({}, { env: { OUT: 'FAIL a.test.ts', EXTRA: '300' } });
    s.job.gate = `node ${q('red.js')}`;
    await checkIn(s.job, dir, 'check', s.d);
    expect(s.saw[0]).toContain('line 0');
    expect(names(s.calls)).toContain('check alone a.test.ts');
  });

  describe('expectFail', () => {
    it('by file, and by suffix: accepted, no alone job, exit 0', async () => {
      const s = setup({}, { env: { OUT: 'FAIL pkg/a.test.ts\nFAIL b.test.ts' } });
      s.job.expectFail = [{ file: 'a.test.ts', reason: 'known a' }, { file: 'x/b.test.ts', reason: 'known b' }];
      const r = await checkIn(s.job, dir, 'check', s.d);
      expect(r?.exitCode).toBe(0);
      expect(r?.accepted).toEqual({ 'pkg/a.test.ts': 'known a', 'b.test.ts': 'known b' });
      expect(names(s.calls)).toEqual(['check']);
    });

    it('by test, all listed: accepted; one not listed: the alone job runs', async () => {
      const s = setup({ tests: (_o, f) => (f === 'a.test.ts' ? ['t1', 't2'] : ['t1', 't9']) }, { env: { OUT: 'FAIL a.test.ts\nFAIL b.test.ts' } });
      s.job.expectFail = [{ test: 't1', reason: 'r1' }, { test: 't2', reason: 'r2' }];
      const r = await checkIn(s.job, dir, 'check', s.d);
      expect(r?.exitCode).toBe(0);
      expect(Object.keys(r?.accepted ?? {})).toEqual(['a.test.ts']);
      expect(names(s.calls)).toEqual(['check', 'check alone b.test.ts']);
    });

    it('by test, a runner with no tests: not accepted', async () => {
      const s = setup({}, { env: { OUT: 'FAIL a.test.ts' } });
      s.job.expectFail = [{ test: 't1', reason: 'r' }];
      const r = await checkIn(s.job, dir, 'check', s.d);
      expect(r?.accepted).toEqual({});
      expect(names(s.calls)).toEqual(['check', 'check alone a.test.ts']);
    });

    it('accepted plus a hard file: exit 1 and accepted is still returned', async () => {
      const s = setup({}, { env: { OUT: 'FAIL a.test.ts\nFAIL hard.test.ts' } });
      s.job.expectFail = [{ file: 'a.test.ts', reason: 'known' }];
      const r = await checkIn(s.job, dir, 'check', s.d);
      expect(r?.exitCode).toBe(1);
      expect(r?.accepted).toEqual({ 'a.test.ts': 'known' });
    });
  });
});

describe('git', () => {
  it('passes maxBuffer to execFile', async () => {
    const out = await git(dir, ['status'], { env: () => ({}), signal: new AbortController().signal }, { maxBuffer: 1234 });
    expect(out).toBe('ok');
    expect(seen.opts.maxBuffer).toBe(1234);
  });
});
