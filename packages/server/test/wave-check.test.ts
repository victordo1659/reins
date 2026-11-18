// Pipeline speed S3 T8a: the lane saves the check result, the report lines, refreshTask and forTask.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createWave, waveReport } from '../src/parallel-wave.js';
import { addWorktrees, refreshTask, RUN_BRANCH } from '../src/parallel-run.js';
import { JobCancelled } from '../src/job-queue.js';
import type { ParallelJob, RunDeps } from '../src/parallel-run.js';
import type { Runner } from '../src/mods/types.js';
import { openStore } from '../src/store.js';
import type { ParallelRow } from '../src/store.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 60_000 });

const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const FIN = 'run_finished';

const bases: string[] = [];
afterEach(() => {
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A fake runner: the check prints `TOY-FAIL <file>` lines, and a file run alone passes. */
const toy: Runner = {
  failed: (out) => [...out.matchAll(/^TOY-FAIL (\S+)/gm)].map((m) => m[1]!),
  one: (file) => `${NODE} -e "process.exit(0)" ${file}`,
  jobs: (files) => files.map((file) => ({ file })),
};

/** The check: bad.txt prints a TOY-FAIL line, long.txt prints 30 long lines; both exit 1. */
const CHECK = 'import fs from "node:fs"; if (fs.existsSync("bad.txt")) { console.log("TOY-FAIL bad.txt"); process.exitCode = 1; } if (fs.existsSync("long.txt")) { for (let i = 0; i < 30; i++) console.log("L" + String(i).padStart(2, "0") + " " + "z".repeat(295)); process.exitCode = 1; }';

async function rig(names: string[], o: { gate?: boolean; install?: string; extra?: Partial<ParallelJob> } = {}) {
  const base = loopTmp('wave-check-');
  bases.push(base);
  const repo = path.join(base, 'repo'), folder = path.join(base, 'wt', 'r1');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'f.js'), 'export const a = 0;\n');
  fs.writeFileSync(path.join(repo, 'chk.mjs'), CHECK);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const head = g(repo, 'rev-parse', 'HEAD');
  const store = openStore(':memory:');
  const ac = new AbortController();
  const plain: RunDeps = { env: () => process.env, signal: ac.signal, save: () => {}, job: (j) => j.work(), runner: (id) => (id === 'toy' ? toy : undefined) };
  const made = await addWorktrees(repo, folder, 'r1', [...names.map((n) => ({ name: n, slug: n.toLowerCase(), playbook: '' })), RUN_BRANCH], [], plain);
  store.createParallel({
    id: 'r1', title: 't', phase: 'running',
    tasks: names.map((n) => ({ name: n, sessionId: `s${n}` })),
    job: { repo, branch: 'main', head, folder, words: '', merged: [], notMerged: [], gateResult: 'not run', tasks: made.slice(0, -1), runBranch: made.at(-1)!, ...(o.gate ? { gate: `${NODE} chk.mjs` } : {}), ...(o.install ? { install: o.install } : {}), ...o.extra },
  });
  const deps = (): RunDeps => ({ ...plain, save: (p) => store.patchParallel('r1', p) });
  const ends: Record<string, string | undefined> = {}, idle = new Set<string>(), spawned: Array<Promise<void>> = [];
  const wave = createWave({
    store, deps,
    endOf: (sid) => ends[sid], ended: (sid) => idle.has(sid), unstarted: () => [],
    claim: () => () => {},
    spawn: (_id, release, work) => { spawned.push(work().finally(release)); },
    poke: () => {},
  });
  const run = () => store.listParallel().find((r) => r.id === 'r1')!;
  const job = () => run().job!;
  const t = (n: string) => job().tasks.find((x) => x.name === n)!;
  const finish = (n: string, file = `${n.toLowerCase()}.txt`, text = 'x') => { fs.writeFileSync(path.join(t(n).dir, file), text); ends[`s${n}`] = FIN; idle.add(`s${n}`); };
  return {
    store, ac, deps, wave, run, job, t, finish,
    lane: async () => { const n = spawned.length; wave.kick('r1'); await spawned[n]; },
  };
}

describe('the lane saves the check result', () => {
  it('green with flaky and accepted: both saved, task merged', async () => {
    const r = await rig(['A', 'B'], { gate: true, extra: { runner: 'toy', expectFail: [{ file: 'bad.txt', reason: 'known' }] } });
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.job().merged).toEqual(['A']);
    expect(r.job().accepted).toEqual({ 'bad.txt': 'known' });
    expect(r.job().flaky).toBeUndefined();
    r.store.patchParallel('r1', { job: { expectFail: undefined } });
    r.finish('B', 'bad.txt');
    await r.lane();
    expect(r.job().merged).toEqual(['A', 'B']);
    expect(r.job().flaky).toEqual({ B: ['bad.txt'] });
    expect(r.job().accepted).toEqual({ 'bad.txt': 'known' });
  });

  it('red with 9,000 characters: the failure keeps 8,000, the report shows 20 lines', async () => {
    const r = await rig(['A'], { gate: true });
    r.finish('A', 'long.txt');
    await r.lane();
    const failure = r.job().failures!.A!;
    expect(failure.length).toBe(8000);
    expect(failure.trimEnd().endsWith('z'.repeat(295))).toBe(true);
    const words = r.job().words;
    expect(words.split('\n').filter((l) => l.startsWith('L')).length).toBe(20);
  });
});

describe('waveReport lines', () => {
  const job = (extra: Partial<ParallelJob>): ParallelJob => ({
    repo: 'r', branch: 'main', head: 'h', folder: 'f', words: '', merged: [], notMerged: [], gateResult: 'not run',
    runBranch: { name: 'run branch', branch: 'b', dir: 'd', playbook: '' },
    tasks: [{ name: 'A', branch: 'bA', dir: 'd', playbook: '' }], ...extra,
  });

  it('prints failed, flaky and accepted failure lines', () => {
    const lines = waveReport(job({
      notMerged: [{ name: 'A', why: 'failed: stopped by you' }], failures: { A: 'one\ntwo' },
      flaky: { B: ['x.test'] }, accepted: { 'y.test': 'known' },
    }), []).split('\n');
    expect(lines).toEqual([
      'A: failed: stopped by you. Tasks that need it wait; the rest goes on.', 'one', 'two',
      'flaky: x.test (B)', 'accepted failure: y.test: known',
    ]);
  });

  it('prints none of them when absent', () => {
    expect(waveReport(job({ notMerged: [{ name: 'A', why: 'no changes' }] }), [])).toBe('');
  });
});

describe('refreshTask', () => {
  /** A has uncommitted work; B lands a file in the run branch. */
  async function landed(o: { install?: string } = {}) {
    const r = await rig(['A', 'B'], o);
    r.finish('B');
    await r.lane();
    fs.writeFileSync(path.join(r.t('A').dir, 'a.txt'), 'mine');
    return r;
  }

  it('tip moved: the task branch holds the tip and its own work', async () => {
    const r = await landed();
    await refreshTask(r.job, r.t('A'), r.ac.signal, r.deps());
    const dir = r.t('A').dir;
    expect(fs.existsSync(path.join(dir, 'b.txt'))).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('mine');
    expect(g(dir, 'status', '--porcelain')).toBe('');
  });

  it('checking set: merges checking.before, not the tip under check', async () => {
    const r = await landed();
    const before = g(r.job().runBranch!.dir, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(r.job().runBranch!.dir, 'c.txt'), 'c');
    g(r.job().runBranch!.dir, 'add', '-A'); g(r.job().runBranch!.dir, 'commit', '-q', '-m', 'under check');
    r.store.patchParallel('r1', { job: { checking: { task: 'B', before } } });
    await refreshTask(r.job, r.t('A'), r.ac.signal, r.deps());
    const dir = r.t('A').dir;
    expect(fs.existsSync(path.join(dir, 'b.txt'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'c.txt'))).toBe(false);
  });

  it('conflict: the clash is left in the folder as conflict markers for the fix turn, no throw', async () => {
    const r = await rig(['A', 'B']);
    r.finish('B', 'same.txt', 'from B');
    await r.lane();
    fs.writeFileSync(path.join(r.t('A').dir, 'same.txt'), 'from A');
    await refreshTask(r.job, r.t('A'), r.ac.signal, r.deps());
    const dir = r.t('A').dir;
    expect(g(dir, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')).not.toBe('');   // a merge is in progress
    const text = fs.readFileSync(path.join(dir, 'same.txt'), 'utf8');
    expect(text).toContain('<<<<<<<');
    expect(text).toContain('from A');
    expect(text).toContain('from B');
  });

  it('runs the install after the merge, and an abort throws JobCancelled', async () => {
    const r = await landed({ install: `${NODE} -e "require('node:fs').writeFileSync('installed.txt', require('node:fs').existsSync('b.txt') ? 'after' : 'before')"` });
    await refreshTask(r.job, r.t('A'), r.ac.signal, r.deps());
    expect(fs.readFileSync(path.join(r.t('A').dir, 'installed.txt'), 'utf8')).toBe('after');
    const stop = new AbortController();
    stop.abort();
    fs.rmSync(path.join(r.t('A').dir, 'installed.txt'));
    await expect(refreshTask(r.job, r.t('A'), stop.signal, r.deps())).rejects.toBeInstanceOf(JobCancelled);
    expect(fs.existsSync(path.join(r.t('A').dir, 'installed.txt'))).toBe(false);
  });
});

describe('forTask while fixing', () => {
  const based = (r: Awaited<ReturnType<typeof rig>>, state?: 'fixing') => {
    r.store.patchParallel('r1', { job: { tasks: r.job().tasks.map((x) => (x.name === 'A' ? { ...x, basedOn: [] } : x)), ...(state ? { fix: { A: { tries: 1, redirects: 0, limit: { tries: 2, redirects: 2 }, state } } } : {}) } });
    return r.wave.forTask(r.run() as ParallelRow, 'A', r.ac.signal);
  };

  it('a started task in state fixing gets a before; otherwise only its files', async () => {
    const r = await rig(['A']);
    expect(Object.keys(based(r))).toEqual([]);
    expect(Object.keys(based(r, 'fixing'))).toEqual(['before']);
  });

  it('that before refreshes the task branch', async () => {
    const r = await rig(['A', 'B']);
    r.finish('B');
    await r.lane();
    fs.writeFileSync(path.join(r.t('A').dir, 'a.txt'), 'mine');
    await based(r, 'fixing').before!();
    expect(fs.existsSync(path.join(r.t('A').dir, 'b.txt'))).toBe(true);
    expect(fs.readFileSync(path.join(r.t('A').dir, 'a.txt'), 'utf8')).toBe('mine');
  });
});
