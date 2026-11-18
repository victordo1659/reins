// Pipeline speed S2 T7: the wave. Which task waits on what, the report words, and the merge lane that lands finished tasks into the run branch.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { canAutoLand, createWave, isWave, needMet, settled, waitsOn, waveReport } from '../src/parallel-wave.js';
import { addWorktrees, landRun, landTask, RUN_BRANCH, undoTask } from '../src/parallel-run.js';
import type { ParallelJob, ParallelPhase, RunDeps } from '../src/parallel-run.js';
import { openStore } from '../src/store.js';
import type { ParallelRow } from '../src/store.js';
import { loopTmp } from './loop-harness.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const fns = ['a', 'b', 'c'].map((n) => `export function ${n}() {\n  return 0;\n}\n`).join('\n// ----\n// ----\n// ----\n');
const FIN = 'run_finished';

const bases: string[] = [];
afterEach(() => {
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

describe('pure rules', () => {
  /** A run row with no git behind it. */
  const row = (o: { tasks: Array<{ name: string; needs?: string[]; files?: string[]; basedOn?: string[] }>; merged?: string[]; notMerged?: Array<{ name: string; why: string }>; failures?: Record<string, string>; extra?: Partial<ParallelJob>; approve?: 'fence'; phase?: ParallelPhase }): ParallelRow => ({
    id: 'r1', title: 't', createdAt: 0, ...(o.approve ? { approve: o.approve } : {}), phase: o.phase ?? 'running',
    tasks: o.tasks.map((t) => ({ name: t.name, sessionId: `s${t.name}` })),
    job: {
      repo: 'r', branch: 'main', head: 'h', folder: 'f', words: '', merged: o.merged ?? [], notMerged: o.notMerged ?? [], gateResult: 'not run',
      runBranch: { name: 'run branch', branch: 'b', dir: 'd', playbook: '' }, ...(o.failures ? { failures: o.failures } : {}), ...o.extra,
      tasks: o.tasks.map((t) => ({ branch: `b${t.name}`, dir: 'd', playbook: '', ...t })),
    },
  });
  const none = () => undefined;
  const ended = (...names: string[]) => (sid: string) => (names.some((n) => `s${n}` === sid) ? FIN : undefined);

  it('isWave is on for a needs or files key, even empty', () => {
    const t = { name: 'A', slug: 'a', playbook: '' };
    expect(isWave({ title: 't', copy: [], tasks: [t] })).toBe(false);
    expect(isWave({ title: 't', copy: [], tasks: [t, { ...t, needs: [] }] })).toBe(true);
    expect(isWave({ title: 't', copy: [], tasks: [{ ...t, files: [] }] })).toBe(true);
  });

  it('settled and needMet', () => {
    const j = row({ tasks: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], merged: ['A'], notMerged: [{ name: 'B', why: 'no changes' }, { name: 'C', why: 'conflict in x' }] }).job!;
    expect([settled(j, 'A'), settled(j, 'B'), settled(j, 'C'), settled(j, 'Z')]).toEqual([true, true, true, false]);
    expect([needMet(j, 'A'), needMet(j, 'B'), needMet(j, 'C')]).toEqual([true, true, false]);
  });

  it('a need not merged waits, then merged does not', () => {
    const tasks = [{ name: 'A' }, { name: 'B', needs: ['A'] }];
    expect(waitsOn(row({ tasks }), 'B', none)).toEqual(['A']);
    expect(waitsOn(row({ tasks, merged: ['A'] }), 'B', none)).toEqual([]);
  });

  it('a need with no changes is met; an undone need waits', () => {
    const tasks = [{ name: 'A' }, { name: 'B', needs: ['A'] }];
    expect(waitsOn(row({ tasks, notMerged: [{ name: 'A', why: 'no changes' }] }), 'B', none)).toEqual([]);
    expect(waitsOn(row({ tasks, notMerged: [{ name: 'A', why: 'check failed, undone' }] }), 'B', none)).toEqual(['A']);
  });

  it('waits on a sharer that is running or ended and not settled', () => {
    const mk = (a: { basedOn?: string[] }) => [{ name: 'A', files: ['x/a'], ...a }, { name: 'B', files: ['x/**'] }];
    expect(waitsOn(row({ tasks: mk({ basedOn: [] }) }), 'B', none)).toEqual(['A']);
    expect(waitsOn(row({ tasks: mk({}) }), 'B', ended('A'))).toEqual(['A']);
  });

  it('does not wait on a settled sharer, a sharer not started, or when already started', () => {
    const mk = (b: { basedOn?: string[] }) => [{ name: 'A', files: ['x/a'], basedOn: [] }, { name: 'B', files: ['x/**'], ...b }];
    expect(waitsOn(row({ tasks: mk({}), merged: ['A'] }), 'B', none)).toEqual([]);
    expect(waitsOn(row({ tasks: [{ name: 'A', files: ['x/a'] }, { name: 'B', files: ['x/**'] }] }), 'B', none)).toEqual([]);
    expect(waitsOn(row({ tasks: mk({ basedOn: [] }) }), 'B', none)).toEqual([]);
  });

  it('a task with no files shares with nothing; the list is unique and in order', () => {
    const tasks = [{ name: 'A', files: ['x'], basedOn: [] }, { name: 'B', basedOn: [] }, { name: 'C', files: ['x'], needs: ['A'] }];
    expect(waitsOn(row({ tasks }), 'C', none)).toEqual(['A']);
  });

  it('waveReport: undone, conflict, merge failed lines', () => {
    const r = row({ tasks: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], notMerged: [{ name: 'A', why: 'check failed, undone' }, { name: 'B', why: 'conflict in f.js' }, { name: 'C', why: 'merge failed: lock' }], failures: { A: 'red output' } });
    expect(waveReport(r.job!, [])).toBe('A: check failed, undone.\nred output\nB: conflict in f.js.\nC: merge failed: lock.');
  });

  it('waveReport: a task that started on an undone one, and a dependent that waits', () => {
    const r = row({ tasks: [{ name: 'A' }, { name: 'B', basedOn: ['A'] }, { name: 'C', needs: ['A'] }], notMerged: [{ name: 'A', why: 'check failed, undone' }] });
    const words = waveReport(r.job!, []);
    expect(words).toContain('B started on A, which was undone. B kept running; its own check decides.');
    expect(words).toContain('C waits on A, which did not merge. Stop all, then Merge lands the rest.');
    expect(words).not.toContain('A started on A');
  });

  it('waveReport: a task that did not start and its dependent', () => {
    const r = row({ tasks: [{ name: 'A' }, { name: 'C', needs: ['A'] }] });
    expect(waveReport(r.job!, ['A'])).toBe('A did not start. Resume all tries it again.\nC waits on A, which did not merge. Stop all, then Merge lands the rest.');
  });

  it('waveReport is empty when there is nothing to say, and a no-changes need does not block', () => {
    const r = row({ tasks: [{ name: 'A' }, { name: 'C', needs: ['A'] }], notMerged: [{ name: 'A', why: 'no changes' }] });
    expect(waveReport(r.job!, [])).toBe('');
  });

  it('canAutoLand: the four rules on the row', () => {
    const base = { tasks: [{ name: 'A' }, { name: 'B' }], merged: ['A'], notMerged: [{ name: 'B', why: 'no changes' }], approve: 'fence' as const, extra: { gate: 'g' } };
    expect(canAutoLand(row(base))).toBe(true);
    expect(canAutoLand(row({ ...base, approve: undefined }))).toBe(false);
    expect(canAutoLand(row({ ...base, extra: {} }))).toBe(false);
    expect(canAutoLand(row({ ...base, extra: { gate: 'g', checking: { task: 'A', before: 'x' } } }))).toBe(false);
    expect(canAutoLand(row({ ...base, notMerged: [{ name: 'B', why: 'conflict in f.js' }] }))).toBe(false);
    expect(canAutoLand(row({ ...base, notMerged: [] }))).toBe(false); // B has not ended
    expect(canAutoLand(row({ ...base, merged: [], notMerged: [{ name: 'A', why: 'no changes' }, { name: 'B', why: 'no changes' }] }))).toBe(false);
    expect(canAutoLand(row({ ...base, phase: 'failed' }))).toBe(false);
  });
});

/** A scratch repo, a real store, and a wave run on disk. The end rows, idle flags, claims and spawned lanes are the test's to set. */
async function rig(names: string[], o: { gate?: boolean; fence?: boolean; phase?: ParallelPhase; install?: string; spec?: Record<string, { needs?: string[]; files?: string[] }> } = {}) {
  const base = loopTmp('par-wave-');
  bases.push(base);
  const repo = path.join(base, 'repo'), folder = path.join(base, 'wt', 'r1'), hold = path.join(base, 'hold'), log = path.join(base, 'log.txt');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'f.js'), fns);
  // The merge check: logs the .txt files it sees, waits while `<hold>.hold` exists, fails when bad.txt is there.
  fs.writeFileSync(path.join(repo, 'chk.mjs'), 'import fs from "node:fs"; const [log, hold] = process.argv.slice(2); fs.appendFileSync(log, fs.readdirSync(".").filter((f) => f.endsWith(".txt")).sort().join(",") + "\\n"); const i = setInterval(() => { if (fs.existsSync(hold + ".hold")) return; clearInterval(i); if (fs.existsSync("bad.txt")) { console.log("red: bad.txt"); process.exitCode = 1; } }, 50);');
  fs.writeFileSync(path.join(repo, 'held.mjs'), 'import fs from "node:fs"; fs.writeFileSync("started", "x"); const i = setInterval(() => { if (fs.existsSync("go")) clearInterval(i); }, 50);');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const head = g(repo, 'rev-parse', 'HEAD');
  const store = openStore(':memory:');
  const ac = new AbortController();
  const plain: RunDeps = { env: () => process.env, signal: ac.signal, save: () => {}, job: (j) => j.work() };
  const made = await addWorktrees(repo, folder, 'r1', [...names.map((n) => ({ name: n, slug: n.toLowerCase(), playbook: '', ...o.spec?.[n] })), RUN_BRANCH], [], plain);
  store.createParallel({
    id: 'r1', title: 't', phase: o.phase ?? 'running', ...(o.fence ? { approve: 'fence' as const } : {}),
    tasks: names.map((n) => ({ name: n, sessionId: `s${n}` })),
    job: { repo, branch: 'main', head, folder, words: '', merged: [], notMerged: [], gateResult: 'not run', tasks: made.slice(0, -1), runBranch: made.at(-1)!, ...(o.gate ? { gate: `${NODE} chk.mjs "${log}" "${hold}"` } : {}), ...(o.install ? { install: o.install } : {}) },
  });
  const deps = (): RunDeps => ({ ...plain, save: (p) => store.patchParallel('r1', p) });
  const ends: Record<string, string | undefined> = {}, idle = new Set<string>(), taken = new Set<string>(), spawned: Array<Promise<void>> = [];
  let pokes = 0, unstarted: string[] = [];
  const wave = createWave({
    store, deps,
    endOf: (sid) => ends[sid], ended: (sid) => idle.has(sid), unstarted: () => unstarted,
    claim: (k) => { if (taken.has(k)) return undefined; taken.add(k); return () => { taken.delete(k); }; },
    spawn: (_id, release, work) => { spawned.push(work().finally(release)); },
    poke: () => { pokes++; },
  });
  const run = () => store.listParallel().find((r) => r.id === 'r1')!;
  const job = () => run().job!;
  const t = (n: string) => job().tasks.find((x) => x.name === n)!;
  /** The task ended: it left a file in its folder and its session is idle with a finish row. */
  const finish = (n: string, file = `${n.toLowerCase()}.txt`, text = 'x') => { fs.writeFileSync(path.join(t(n).dir, file), text); ends[`s${n}`] = FIN; idle.add(`s${n}`); };
  const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  const holdOn = () => fs.writeFileSync(`${hold}.hold`, 'x');
  const holdOff = () => fs.rmSync(`${hold}.hold`, { force: true });
  return {
    repo, head, store, ac, deps, wave, ends, idle, taken, spawned, run, job, t, finish, lines, holdOn, holdOff,
    pokes: () => pokes, setUnstarted: (u: string[]) => { unstarted = u; },
    /** One lane to its end. */
    lane: async () => { const n = spawned.length; wave.kick('r1'); expect(spawned.length).toBe(n + 1); await spawned[n]; },
    mergesOnRun: () => g(job().runBranch!.dir, 'log', '--merges', '--format=%s').split('\n').filter(Boolean),
  };
}

describe('the lane', () => {
  it('lands tasks in spec order when two end together, the second first', async () => {
    const r = await rig(['A', 'B']);
    r.finish('B'); r.finish('A');
    await r.lane();
    expect(r.mergesOnRun()).toEqual(['parallel: merge B', 'parallel: merge A']);
    expect(r.job().merged).toEqual(['A', 'B']);
    expect(r.job().checking).toBeUndefined();
  });

  it('a kick during a check starts no second lane, and the task that ended meanwhile lands after', async () => {
    const r = await rig(['A', 'B'], { gate: true });
    r.holdOn();
    r.finish('A');
    r.wave.kick('r1');
    await until(() => r.lines().length === 1);
    r.finish('B');
    r.wave.kick('r1');
    expect(r.spawned.length).toBe(1);
    r.holdOff();
    await r.spawned[0];
    expect(r.job().merged).toEqual(['A', 'B']);
    expect(r.spawned.length).toBe(1);
  });

  it('merges and pokes before the check resolves', async () => {
    const r = await rig(['A'], { gate: true });
    r.holdOn();
    r.finish('A');
    r.wave.kick('r1');
    await until(() => r.lines().length === 1);
    expect(r.job().merged).toEqual(['A']);
    expect(r.job().checking?.task).toBe('A');
    expect(r.pokes()).toBeGreaterThanOrEqual(1);
    r.holdOff();
    await r.spawned[0];
    expect(r.job().checking).toBeUndefined();
  });

  it('red: undoes that merge, keeps the output, lands the next task', async () => {
    const r = await rig(['A', 'B'], { gate: true });
    r.finish('A', 'bad.txt'); r.finish('B');
    await r.lane();
    const j = r.job();
    expect(j.merged).toEqual(['B']);
    expect(j.notMerged).toEqual([{ name: 'A', why: 'check failed, undone' }]);
    expect(j.failures?.A).toContain('red: bad.txt');
    expect(j.words).toContain('A: check failed, undone.\nred: bad.txt');
    expect(fs.existsSync(path.join(j.runBranch!.dir, 'bad.txt'))).toBe(false);
    expect(fs.existsSync(path.join(j.runBranch!.dir, 'b.txt'))).toBe(true);
    expect(r.lines()).toEqual(['bad.txt', 'bad.txt', 'b.txt']);
  });

  it('red: a task that started on the undone one is named in the words', async () => {
    const r = await rig(['A', 'B'], { gate: true });
    r.store.patchParallel('r1', { job: { tasks: r.job().tasks.map((x) => (x.name === 'B' ? { ...x, basedOn: ['A'] } : x)) } });
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.job().words).toContain('B started on A, which was undone. B kept running; its own check decides.');
  });

  it('red: a task that needs the undone one waits, in the words', async () => {
    const r = await rig(['A', 'C'], { gate: true, spec: { C: { needs: ['A'] } } });
    r.finish('A', 'bad.txt');
    await r.lane();
    expect(r.job().words).toContain('C waits on A, which did not merge. Stop all, then Merge lands the rest.');
  });

  it('a conflict keeps that task out and the lane goes on', async () => {
    const r = await rig(['A', 'B', 'C']);
    r.finish('A', 'f.js', fns.replace('return 0;', 'return 1;'));
    r.finish('B', 'f.js', fns.replace('return 0;', 'return 2;'));
    r.finish('C');
    await r.lane();
    expect(r.job().merged).toEqual(['A', 'C']);
    expect(r.job().notMerged).toEqual([{ name: 'B', why: 'check failed, undone' }]);
    expect(r.job().words).toContain('Merge conflict with the other tasks');
    expect(r.job().words).toContain('f.js');
  });

  it('no gate: merges in order and leaves no checking', async () => {
    const r = await rig(['A', 'B']);
    r.finish('A'); r.finish('B');
    await r.lane();
    expect(r.job().merged).toEqual(['A', 'B']);
    expect(r.job().checking).toBeUndefined();
    expect(r.lines()).toEqual([]);
  });

  it('a task with no changes is kept out', async () => {
    const r = await rig(['A']);
    r.ends.sA = FIN; r.idle.add('sA');
    await r.lane();
    expect(r.job().notMerged).toEqual([{ name: 'A', why: 'no changes' }]);
  });

  describe('seeded by a kill', () => {
    /** The merge happened and `checking` was saved. */
    const merged = async () => {
      const r = await rig(['A'], { gate: true });
      r.finish('A');
      await landTask(r.job(), r.t('A'), FIN, r.deps());
      return r;
    };

    it('checking, tip past before, name in merged: the check runs on the tip, no second merge', async () => {
      const r = await merged();
      await r.lane();
      expect(r.lines()).toEqual(['a.txt']);
      expect(r.mergesOnRun()).toEqual(['parallel: merge A']);
      expect(r.job().merged).toEqual(['A']);
      expect(r.job().checking).toBeUndefined();
    });

    it('checking, tip past before, name not in merged: name added, check runs, not "no changes"', async () => {
      const r = await merged();
      r.store.patchParallel('r1', { job: { merged: [] } });
      await r.lane();
      expect(r.job().merged).toEqual(['A']);
      expect(r.job().notMerged).toEqual([]);
      expect(r.lines()).toEqual(['a.txt']);
    });

    it('checking, tip at before, name in merged: name dropped, the task lands again and is checked', async () => {
      const r = await rig(['A'], { gate: true });
      r.finish('A');
      r.store.patchParallel('r1', { job: { merged: ['A'], checking: { task: 'A', before: g(r.job().runBranch!.dir, 'rev-parse', 'HEAD') } } });
      await r.lane();
      expect(r.job().merged).toEqual(['A']);
      expect(r.mergesOnRun()).toEqual(['parallel: merge A']);
      expect(r.lines()).toEqual(['a.txt']);
      expect(r.job().checking).toBeUndefined();
    });

    it('checking, tip at before, name not in merged: the task lands', async () => {
      const r = await rig(['A'], { gate: true });
      r.finish('A');
      r.store.patchParallel('r1', { job: { checking: { task: 'A', before: g(r.job().runBranch!.dir, 'rev-parse', 'HEAD') } } });
      await r.lane();
      expect(r.job().merged).toEqual(['A']);
      expect(r.lines()).toEqual(['a.txt']);
    });
  });

  it('a step that throws costs that task, not the wave', async () => {
    const r = await rig(['A', 'B']);
    r.finish('A'); r.finish('B');
    fs.writeFileSync(path.join(g(r.t('A').dir, 'rev-parse', '--absolute-git-dir'), 'index.lock'), '');
    await r.lane();
    expect(r.job().notMerged).toHaveLength(1);
    expect(r.job().notMerged[0]).toMatchObject({ name: 'A' });
    expect(r.job().notMerged[0]!.why).toMatch(/^merge failed: /);
    expect(r.job().merged).toEqual(['B']);
    expect(r.job().checking).toBeUndefined();
  });

  it('an undo that throws with the tip on the merge rejects, keeps checking, and a later kick retries', async () => {
    const r = await rig(['A', 'B'], { gate: true });
    r.holdOn();
    r.finish('A', 'bad.txt'); r.finish('B');
    const before = g(r.job().runBranch!.dir, 'rev-parse', 'HEAD');
    r.wave.kick('r1');
    await until(() => r.lines().length === 1);
    const lock = path.join(g(r.job().runBranch!.dir, 'rev-parse', '--absolute-git-dir'), 'index.lock');
    fs.writeFileSync(lock, '');
    r.holdOff();
    await expect(r.spawned[0]).rejects.toThrow();
    expect(r.job().checking?.task).toBe('A');
    expect(r.job().merged).toEqual(['A']);
    expect(r.mergesOnRun()).toEqual(['parallel: merge A']);
    fs.rmSync(lock);
    await r.lane();
    expect(g(r.job().runBranch!.dir, 'rev-parse', 'HEAD')).not.toBe(before); // B landed on top of the restored tip
    expect(r.job().notMerged).toEqual([{ name: 'A', why: 'check failed, undone' }]);
    expect(r.job().merged).toEqual(['B']);
  });

  it.each(['failed', 'interrupted'] as const)('drains in %s and keeps the words of a failure', async (phase) => {
    const r = await rig(['A'], { phase });
    r.store.patchParallel('r1', { job: { words: 'the reason' } });
    r.finish('A');
    await r.lane();
    expect(r.job().merged).toEqual(['A']);
    expect(r.job().words).toBe('the reason');
    expect(r.run().phase).toBe(phase);
  });

  it.each(['done', 'merging', 'gating'] as const)('does not drain in %s', async (phase) => {
    const r = await rig(['A'], { phase });
    r.finish('A');
    r.wave.kick('r1');
    expect(r.spawned.length).toBe(0);
  });

  it('does not drain a run with no run branch, or a missing run', async () => {
    const r = await rig(['A']);
    r.finish('A');
    r.store.patchParallel('r1', { job: { runBranch: undefined } });
    r.wave.kick('r1');
    r.wave.kick('nope');
    expect(r.spawned.length).toBe(0);
  });

  it('an abort during the check saves nothing after it', async () => {
    const r = await rig(['A'], { gate: true });
    r.holdOn();
    r.finish('A');
    r.wave.kick('r1');
    await until(() => r.lines().length === 1);
    r.ac.abort();
    r.holdOff();
    await r.spawned[0];
    expect(r.job().checking?.task).toBe('A');
    expect(r.job().merged).toEqual(['A']);
    expect(r.job().notMerged).toEqual([]);
  });

  it('the words are the report while the run is running', async () => {
    const r = await rig(['A', 'C'], { spec: { C: { needs: ['A'] } } });
    r.setUnstarted(['A']);
    r.ends.sA = 'run_stopped'; r.idle.add('sA');
    await r.lane();
    expect(r.job().notMerged).toEqual([{ name: 'A', why: 'run_stopped' }]);
    expect(r.job().words).toContain('A did not start. Resume all tries it again.');
    expect(r.job().words).toContain('C waits on A, which did not merge.');
  });
});

describe('forTask', () => {
  it('is empty for a settled task, files only for a started one, ready and before for a fresh one', async () => {
    const r = await rig(['A', 'B', 'C'], { spec: { A: { files: ['a/**'] }, B: { files: ['b/**'] }, C: { files: ['c/**'] } } });
    r.store.patchParallel('r1', { job: { notMerged: [{ name: 'A', why: 'no changes' }], tasks: r.job().tasks.map((x) => (x.name === 'B' ? { ...x, basedOn: [] } : x)) } });
    expect(r.wave.forTask(r.run(), 'A', r.ac.signal)).toEqual({});
    expect(r.wave.forTask(r.run(), 'B', r.ac.signal)).toEqual({ files: ['b/**'] });
    const c = r.wave.forTask(r.run(), 'C', r.ac.signal);
    expect(c.files).toEqual(['c/**']);
    expect(typeof c.ready).toBe('function');
    expect(typeof c.before).toBe('function');
    expect(r.wave.forTask(r.run(), 'Z', r.ac.signal)).toEqual({});
  });

  it('is empty when the run has no run branch', async () => {
    const r = await rig(['A']);
    const run = r.run();
    expect(r.wave.forTask({ ...run, job: { ...run.job!, runBranch: undefined } }, 'A', r.ac.signal)).toEqual({});
  });

  it('ready follows the needs, and is false, without a throw, after the row is deleted', async () => {
    const r = await rig(['A', 'B'], { spec: { B: { needs: ['A'] } } });
    const b = r.wave.forTask(r.run(), 'B', r.ac.signal);
    expect(b.ready!()).toBe(false);
    r.store.patchParallel('r1', { job: { merged: ['A'] } });
    expect(b.ready!()).toBe(true);
    r.store.deleteParallel('r1');
    expect(b.ready!()).toBe(false);
  });

  it('before catches up on the run branch and saves basedOn', async () => {
    const r = await rig(['A', 'B']);
    r.finish('A');
    await landTask(r.job(), r.t('A'), FIN, r.deps());
    await r.wave.forTask(r.run(), 'B', r.ac.signal).before!();
    expect(r.t('B').basedOn).toEqual(['A']);
    expect(fs.existsSync(path.join(r.t('B').dir, 'a.txt'))).toBe(true);
  });

  it('an undo while before holds a task in its install: basedOn still names the undone task', async () => {
    const r = await rig(['A', 'B'], { install: `${NODE} held.mjs` });
    r.finish('A');
    await landTask(r.job(), r.t('A'), FIN, r.deps());
    const p = r.wave.forTask(r.run(), 'B', r.ac.signal).before!();
    await until(() => fs.existsSync(path.join(r.t('B').dir, 'started')));
    await undoTask(r.job(), r.t('A'), 'boom', r.deps());
    fs.writeFileSync(path.join(r.t('B').dir, 'go'), 'x');
    await p;
    expect(r.t('B').basedOn).toEqual(['A']);
    expect(waveReport(r.job(), [])).toContain('B started on A, which was undone. B kept running; its own check decides.');
  });

  it('a stop during before is a cancel, with basedOn unset', async () => {
    const r = await rig(['A'], { install: `${NODE} held.mjs` });
    const stop = new AbortController();
    const p = r.wave.forTask(r.run(), 'A', stop.signal).before!();
    await until(() => fs.existsSync(path.join(r.t('A').dir, 'started')));
    stop.abort();
    await expect(p).rejects.toThrow();
    expect(r.t('A').basedOn).toBeUndefined();
  });

  it('the server signal also cancels before', async () => {
    const r = await rig(['A'], { install: `${NODE} held.mjs` });
    const p = r.wave.forTask(r.run(), 'A', new AbortController().signal).before!();
    await until(() => fs.existsSync(path.join(r.t('A').dir, 'started')));
    r.ac.abort();
    await expect(p).rejects.toThrow();
  });
});

describe('auto-land', () => {
  const mainMerges = (r: { repo: string }) => g(r.repo, 'log', '--first-parent', '--format=%s').split('\n').filter(Boolean);

  it('fence, gate, all merged, repo claim free: lands with no press', async () => {
    const r = await rig(['A', 'B'], { gate: true, fence: true });
    r.finish('A'); r.finish('B');
    await r.lane();
    expect(r.run().phase).toBe('done');
    expect(r.job().gateResult).toBe('pass');
    expect(mainMerges(r)).toEqual(['parallel: merge run branch', 'init']);
    expect(r.taken.size).toBe(0);
  });

  it('lands with a task that changed nothing beside the merged ones', async () => {
    const r = await rig(['A', 'B'], { gate: true, fence: true });
    r.finish('A');
    r.ends.sB = FIN; r.idle.add('sB');
    await r.lane();
    expect(r.run().phase).toBe('done');
  });

  it.each([
    ['no fence', { fence: false, gate: true }, ['A', 'B']],
    ['no gate', { fence: true, gate: false }, ['A', 'B']],
    ['an undone task', { fence: true, gate: true }, ['bad', 'B']],
    ['a conflicted task', { fence: true, gate: true }, ['conflict', 'B']],
  ] as const)('stays running with %s', async (_n, o, how) => {
    const r = await rig(['A', 'B'], o);
    if (how[0] === 'bad') r.finish('A', 'bad.txt');
    else if (how[0] === 'conflict') { r.finish('A', 'f.js', fns.replace('return 0;', 'return 1;')); r.finish('B', 'f.js', fns.replace('return 0;', 'return 2;')); }
    else r.finish('A');
    if (how[0] !== 'conflict') r.finish('B');
    await r.lane();
    expect(r.run().phase).toBe('running');
    expect(mainMerges(r)).toEqual(['init']);
    expect(canAutoLand(r.run())).toBe(false);
  });

  it('keeps the press when the repo claim is taken, and Merge then lands it', async () => {
    const r = await rig(['A'], { gate: true, fence: true });
    r.finish('A');
    r.taken.add(r.repo);
    await r.lane();
    expect(r.run().phase).toBe('running');
    expect(mainMerges(r)).toEqual(['init']);
    await landRun({ ...r.job(), words: waveReport(r.job(), []) }, { sA: FIN, A: FIN }, r.deps());
    expect(r.run().phase).toBe('done');
    expect(mainMerges(r)).toEqual(['parallel: merge run branch', 'init']);
  });

  it('keeps the press when main moved, and Merge then lands it with a check', async () => {
    const r = await rig(['A'], { gate: true, fence: true });
    r.finish('A');
    fs.writeFileSync(path.join(r.repo, 'm.txt'), 'x'); g(r.repo, 'add', '-A'); g(r.repo, 'commit', '-q', '-m', 'moved');
    await r.lane();
    expect(r.run().phase).toBe('running');
    expect(r.lines()).toEqual(['a.txt']); // only the lane's check, in the run branch
    await landRun({ ...r.job(), words: '' }, { A: FIN }, r.deps());
    expect(r.run().phase).toBe('done');
    expect(r.job().gateResult).toBe('pass');
    expect(r.lines()).toEqual(['a.txt', 'a.txt,m.txt']); // the second check ran in the owner folder
  });
});
