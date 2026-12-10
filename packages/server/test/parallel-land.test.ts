// Pipeline speed S2 T5: catching a wave task up to the run branch, and landing or undoing one task in the run branch.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { addWorktrees, autoLand, catchUp, landRun, landTask, mergeInOrder, RUN_BRANCH, tidyRun, undoTask } from '../src/parallel-run.js';
import type { ParallelJob, ParallelJobTask, ParallelPatch, RunDeps } from '../src/parallel-run.js';
import { JobCancelled } from '../src/job-queue.js';
import { loopTmp } from './loop-harness.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const fns = ['a', 'b', 'c'].map((n) => `export function ${n}() {\n  return 0;\n}\n`).join('\n// ----\n// ----\n// ----\n');

const bases: string[] = [];
afterEach(() => {
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo with one tracked file and small scripts. */
function repo() {
  const base = loopTmp('par-land-');
  bases.push(base);
  const r = path.join(base, 'repo'), wt = path.join(base, 'wt');
  execFileSync('git', ['init', '-q', '-b', 'main', r]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(r, 'config', k!, v!);
  fs.writeFileSync(path.join(r, 'f.js'), fns);
  fs.writeFileSync(path.join(r, 'nomark.mjs'), 'process.exitCode = 3; console.log("install broke");');
  // Writes `started`, then lives until a file named `go` shows up.
  fs.writeFileSync(path.join(r, 'held.mjs'), 'import fs from "node:fs"; fs.writeFileSync("started", "x"); const i = setInterval(() => { if (fs.existsSync("go")) clearInterval(i); }, 50);');
  // The merge check: logs a line to the file in argv[2], exits with argv[3].
  fs.writeFileSync(path.join(r, 'gate.mjs'), 'import fs from "node:fs"; fs.appendFileSync(process.argv[2], "x"); process.exitCode = Number(process.argv[3]);');
  g(r, 'add', '-A'); g(r, 'commit', '-q', '-m', 'init');
  return { base, repo: r, wt, head: g(r, 'rev-parse', 'HEAD') };
}

/** A wave run on disk: the named tasks and the run branch, and a job that the saves update, like the store does. */
async function wave(names: string[], extra: Partial<ParallelJob> = {}) {
  const R = repo();
  const saved: ParallelPatch[] = [];
  const ac = new AbortController();
  const job = { repo: R.repo, branch: 'main', head: R.head, folder: path.join(R.wt, 'r1'), tasks: [] as ParallelJobTask[], words: '', merged: [], notMerged: [], gateResult: 'not run', ...extra } as ParallelJob;
  const d: RunDeps = { env: () => process.env, signal: ac.signal, save: (p) => { saved.push(p); Object.assign(job, p.job); }, job: (j) => j.work() };
  const made = await addWorktrees(R.repo, job.folder, 'r1', [...names.map((n) => ({ name: n, slug: n.toLowerCase(), playbook: '' })), RUN_BRANCH], [], d);
  job.tasks = made.slice(0, -1);
  job.runBranch = made.at(-1)!;
  return { R, job, d, saved, ac, run: job.runBranch, t: (n: string) => job.tasks.find((x) => x.name === n)! };
}
type W = Awaited<ReturnType<typeof wave>>;

const head = (dir: string) => g(dir, 'rev-parse', 'HEAD');
const write = (dir: string, f: string, text = 'x') => fs.writeFileSync(path.join(dir, f), text);
const has = (dir: string, f: string) => fs.existsSync(path.join(dir, f));
/** A commit in a worktree. */
const commit = (dir: string, f: string, text = 'x') => { write(dir, f, text); g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', f); };
const FIN = 'run_finished';
const fresh = (w: W) => ({ ...w.job });

describe('catchUp', () => {
  it('brings the run branch tip into the task worktree', async () => {
    const w = await wave(['A']);
    commit(w.run.dir, 'new.txt');
    const based = await catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    expect(has(w.t('A').dir, 'new.txt')).toBe(true);
    expect(head(w.t('A').dir)).toBe(head(w.run.dir));
    expect(based).toEqual([]);
  });

  it('runs the install in the task dir after the merge', async () => {
    const w = await wave(['A'], { install: `${NODE} inst.mjs` });
    commit(w.run.dir, 'new.txt');
    commit(w.run.dir, 'inst.mjs', 'import fs from "node:fs"; fs.writeFileSync("seen", String(fs.existsSync("new.txt")));');
    await catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    expect(fs.readFileSync(path.join(w.t('A').dir, 'seen'), 'utf8')).toBe('true');
  });

  /** A wave whose install writes `inst.log` and whose task A was installed at its tip. */
  async function installed() {
    const w = await wave(['A']);
    const mark = path.join(w.R.base, 'inst.log');
    w.job.install = `${NODE} gate.mjs "${mark}" 0`;
    w.job.installed = { A: head(w.t('A').dir) };
    return { w, mark };
  }

  it('skips the install when the folder is installed at the tip', async () => {
    const { w, mark } = await installed();
    await catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    expect(fs.existsSync(mark)).toBe(false);
  });

  it('installs when the run branch moved past the installed commit', async () => {
    const { w, mark } = await installed();
    commit(w.run.dir, 'new.txt');
    await catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    expect(fs.existsSync(mark)).toBe(true);
  });

  it('is cancelled when the signal aborted and the folder is installed at the tip', async () => {
    const { w } = await installed();
    w.ac.abort();
    await expect(catchUp(() => w.job, w.t('A'), w.ac.signal, w.d)).rejects.toBeInstanceOf(JobCancelled);
  });

  it('throws with the task name when the install fails', async () => {
    const w = await wave(['A'], { install: `${NODE} nomark.mjs` });
    await expect(catchUp(() => w.job, w.t('A'), w.ac.signal, w.d)).rejects.toThrow(/task A: install failed:\ninstall broke/);
  });

  it('is cancelled when the signal aborts during the install', async () => {
    const w = await wave(['A'], { install: `${NODE} held.mjs` });
    const p = catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    await until(() => has(w.t('A').dir, 'started'));
    w.ac.abort();
    await expect(p).rejects.toBeInstanceOf(JobCancelled);
  });

  it('is cancelled after the ff merge when the signal aborted and there is no install', async () => {
    const w = await wave(['A']);
    commit(w.run.dir, 'new.txt');
    w.ac.abort();
    await expect(catchUp(() => w.job, w.t('A'), w.ac.signal, w.d)).rejects.toBeInstanceOf(JobCancelled);
    expect(has(w.t('A').dir, 'new.txt')).toBe(true);
  });

  it('returns the merged list read right after the ff merge, not after a held install', async () => {
    const w = await wave(['A'], { install: `${NODE} held.mjs`, merged: ['M1'] });
    const p = catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    await until(() => has(w.t('A').dir, 'started'));
    w.job.merged = ['M1', 'M2'];
    write(w.t('A').dir, 'go');
    expect(await p).toEqual(['M1']);
  });

  it('resets to the run branch when a retry diverged', async () => {
    const w = await wave(['A']);
    commit(w.t('A').dir, 'own.txt');
    commit(w.run.dir, 'new.txt');
    await catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    expect(head(w.t('A').dir)).toBe(head(w.run.dir));
    expect(has(w.t('A').dir, 'own.txt')).toBe(false);
  });
});

describe('mergeInOrder guard', () => {
  it('reports a merge that never started as a conflict with no files, without throwing', async () => {
    const w = await wave(['A']);
    commit(w.t('A').dir, 'x.txt', 'from task');
    write(w.run.dir, 'x.txt', 'untracked here');
    const r = await mergeInOrder(w.run.dir, [w.t('A')], w.d);
    expect(r.merged).toEqual([]);
    expect(r.conflict?.files).toEqual([]);
    expect(r.conflict?.why).toMatch(/x\.txt/);
  });
});

describe('landTask', () => {
  it('commits what the task left and merges it, with checking.before at the old tip', async () => {
    const w = await wave(['A']);
    const before = head(w.run.dir);
    write(w.t('A').dir, 'a.txt');
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('merged');
    expect(w.job.merged).toEqual(['A']);
    expect(w.job.checking).toEqual({ task: 'A', before });
    expect(has(w.run.dir, 'a.txt')).toBe(true);
    expect(head(w.run.dir)).not.toBe(before);
  });

  it('saves checking before the merge commit exists', async () => {
    const w = await wave(['A']);
    const tips: string[] = [];
    const save = w.d.save;
    w.d.save = (p) => { if (p.job?.checking) tips.push(head(w.run.dir)); save(p); };
    write(w.t('A').dir, 'a.txt');
    const before = head(w.run.dir);
    await landTask(fresh(w), w.t('A'), FIN, w.d);
    expect(tips).toEqual([before]);
  });

  it('stops when the signal aborts before the merge, and keeps checking', async () => {
    const w = await wave(['A']);
    const save = w.d.save;
    w.d.save = (p) => { save(p); if (p.job?.checking) w.ac.abort(); };
    write(w.t('A').dir, 'a.txt');
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('stopped');
    expect(w.job.merged).toEqual([]);
    expect(w.job.checking?.task).toBe('A');
  });

  it('clears an untracked file in the run branch that has the merged file name', async () => {
    const w = await wave(['A']);
    write(w.t('A').dir, 'a.txt', 'from task');
    write(w.run.dir, 'a.txt', 'litter');
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('merged');
    expect(fs.readFileSync(path.join(w.run.dir, 'a.txt'), 'utf8')).toBe('from task');
  });

  it('lands over an IGNORED file with the merged file name: the tip wins', async () => {
    const w = await wave(['A']);
    fs.appendFileSync(path.join(w.R.repo, '.git', 'info', 'exclude'), 'a.txt\n');
    write(w.t('A').dir, 'a.txt', 'from task');
    g(w.t('A').dir, 'add', '-f', 'a.txt'); g(w.t('A').dir, 'commit', '-q', '-m', 'a');
    write(w.run.dir, 'a.txt', 'ignored litter');
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('merged');
    expect(fs.readFileSync(path.join(w.run.dir, 'a.txt'), 'utf8')).toBe('from task');
  });

  it('keeps out a task whose end is not a finish, and leaves the tip', async () => {
    const w = await wave(['A']);
    const before = head(w.run.dir);
    expect(await landTask(fresh(w), w.t('A'), 'run_stopped', w.d)).toBe('kept out');
    expect(w.job.notMerged).toEqual([{ name: 'A', why: 'run_stopped' }]);
    expect(head(w.run.dir)).toBe(before);
  });

  it('says never ran when there is no end', async () => {
    const w = await wave(['A']);
    expect(await landTask(fresh(w), w.t('A'), undefined, w.d)).toBe('kept out');
    expect(w.job.notMerged).toEqual([{ name: 'A', why: 'never ran' }]);
  });

  it('keeps out a task with no edits', async () => {
    const w = await wave(['A']);
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('kept out');
    expect(w.job.notMerged).toEqual([{ name: 'A', why: 'no changes' }]);
  });

  it('keeps out a caught up task with no edits', async () => {
    const w = await wave(['A']);
    commit(w.run.dir, 'new.txt');
    await catchUp(() => w.job, w.t('A'), w.ac.signal, w.d);
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('kept out');
    expect(w.job.notMerged).toEqual([{ name: 'A', why: 'no changes' }]);
  });

  it('names the files of a conflict, leaves no merge, a clean run branch and the old tip', async () => {
    const w = await wave(['A']);
    commit(w.run.dir, 'f.js', fns.replace('return 0;', 'return 1;'));
    const tip = head(w.run.dir);
    w.job.tip = tip; // the fixture moves the run branch by hand; the lane would have saved this tip (P2b)
    write(w.t('A').dir, 'f.js', fns.replace('return 0;', 'return 2;'));
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('kept out');
    expect(w.job.notMerged).toEqual([{ name: 'A', why: 'check failed, undone' }]); // a clash goes back to the task as a fix, not dropped
    expect(w.job.failures!.A).toContain('f.js');
    expect(w.job.checking).toBeUndefined();
    expect(g(w.run.dir, 'status', '--porcelain')).toBe('');
    expect(head(w.run.dir)).toBe(tip);
  });

  it('clears a half merge left in the run branch and lands', async () => {
    const w = await wave(['A', 'B']);
    commit(w.run.dir, 'f.js', fns.replace('return 0;', 'return 1;'));
    commit(w.t('B').dir, 'f.js', fns.replace('return 0;', 'return 2;'));
    w.job.tip = head(w.run.dir); // the fixture moves the run branch by hand; the lane would have saved this tip (P2b)
    expect(() => g(w.run.dir, 'merge', '--no-ff', '-q', '-m', 'half', w.t('B').branch)).toThrow();
    write(w.t('A').dir, 'a.txt');
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('merged');
    expect(g(w.run.dir, 'status', '--porcelain')).toBe('');
  });
});

describe('tidyRun', () => {
  it('drops tracked edits and untracked files', async () => {
    const w = await wave(['A']);
    write(w.run.dir, 'f.js', 'edited');
    write(w.run.dir, 'litter.txt');
    await tidyRun(fresh(w), w.d);
    expect(g(w.run.dir, 'status', '--porcelain')).toBe('');
  });
});

describe('undoTask', () => {
  it('puts the tip back and moves the task to notMerged with its failure', async () => {
    const w = await wave(['A']);
    const before = head(w.run.dir);
    write(w.t('A').dir, 'a.txt');
    await landTask(fresh(w), w.t('A'), FIN, w.d);
    await undoTask(fresh(w), w.t('A'), 'boom', w.d);
    expect(head(w.run.dir)).toBe(before);
    expect(w.job.merged).toEqual([]);
    expect(w.job.notMerged).toEqual([{ name: 'A', why: 'check failed, undone' }]);
    expect(w.job.failures).toEqual({ A: 'boom' });
    expect(w.job.checking).toBeUndefined();
  });

  it('brings the undone code back through a task that caught up on it', async () => {
    const w = await wave(['A', 'B']);
    write(w.t('A').dir, 'a.txt');
    await landTask(fresh(w), w.t('A'), FIN, w.d);
    await catchUp(() => w.job, w.t('B'), w.ac.signal, w.d);
    await undoTask(fresh(w), w.t('A'), 'boom', w.d);
    expect(has(w.run.dir, 'a.txt')).toBe(false);
    write(w.t('B').dir, 'b.txt');
    expect(await landTask(fresh(w), w.t('B'), FIN, w.d)).toBe('merged');
    expect(has(w.run.dir, 'a.txt')).toBe(true);
  });

  it('lets the same task land again after the undo with one more commit, holding both changes', async () => {
    const w = await wave(['A']);
    write(w.t('A').dir, 'a1.txt');
    await landTask(fresh(w), w.t('A'), FIN, w.d);
    await undoTask(fresh(w), w.t('A'), 'boom', w.d);
    write(w.t('A').dir, 'a2.txt');
    w.job.notMerged = [];
    expect(await landTask(fresh(w), w.t('A'), FIN, w.d)).toBe('merged');
    expect(has(w.run.dir, 'a1.txt')).toBe(true);
    expect(has(w.run.dir, 'a2.txt')).toBe(true);
  });
});

/** Writes a file in each named task and lands it in the run branch. */
async function landed(w: W, ...names: string[]) {
  for (const n of names) { write(w.t(n).dir, `${n.toLowerCase()}.txt`); await landTask(fresh(w), w.t(n), FIN, w.d); }
}
const log = (w: W) => path.join(w.R.base, 'ran.log');
const gateOf = (w: W, code: number) => { w.job.gate = `${NODE} gate.mjs "${log(w)}" ${code}`; };
const gateRuns = (w: W) => (fs.existsSync(log(w)) ? fs.readFileSync(log(w), 'utf8').length : 0);
const phases = (w: W) => w.saved.map((p) => p.phase).filter(Boolean);
const ENDS = { A: FIN, B: FIN };

describe('landRun', () => {
  it('lands the run branch with the tip already checked: no gate run', async () => {
    const w = await wave(['A', 'B']);
    gateOf(w, 0);
    await landed(w, 'A', 'B');
    w.job.checking = undefined; // the lane's check passed
    await landRun(fresh(w), ENDS, w.d);
    expect(phases(w)).toEqual(['merging', 'done']);
    expect(w.job.gateResult).toBe('pass');
    expect(gateRuns(w)).toBe(0);
    expect(has(w.R.repo, 'a.txt') && has(w.R.repo, 'b.txt')).toBe(true);
  });

  it('runs the gate in the repo when main moved', async () => {
    const w = await wave(['A']);
    gateOf(w, 0);
    await landed(w, 'A');
    commit(w.R.repo, 'm.txt');
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(gateRuns(w)).toBe(1);
    expect(phases(w).at(-1)).toBe('done');
    expect(w.job.gateResult).toBe('pass');
  });

  it('fails when the gate is red twice and leaves the main branch where it is', async () => {
    const w = await wave(['A']);
    gateOf(w, 1);
    await landed(w, 'A');
    commit(w.R.repo, 'm.txt');
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(phases(w).at(-1)).toBe('failed');
    expect(w.job.gateResult).toBe('fail');
    expect(gateRuns(w)).toBe(2);
    expect(has(w.R.repo, 'a.txt')).toBe(true);
  });

  it('fails on a conflict with the moved main, naming the run branch, with a clean tree', async () => {
    const w = await wave(['A']);
    write(w.t('A').dir, 'f.js', fns.replace('return 0;', 'return 1;'));
    await landTask(fresh(w), w.t('A'), FIN, w.d);
    commit(w.R.repo, 'f.js', fns.replace('return 0;', 'return 2;'));
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(phases(w).at(-1)).toBe('failed');
    expect(w.job.conflict?.task).toBe('run branch');
    expect(w.job.gateResult).toBe('not run');
    expect(g(w.R.repo, 'status', '--porcelain')).toBe('');
  });

  it('is done with no merge when nothing was merged', async () => {
    const w = await wave(['A']);
    gateOf(w, 0);
    const tip = head(w.R.repo);
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(phases(w).at(-1)).toBe('done');
    expect(w.job.gateResult).toBe('not run');
    expect(head(w.R.repo)).toBe(tip);
  });

  it('throws the two mergeRun errors for a dirty main folder or another branch, saving nothing', async () => {
    const w = await wave(['A']);
    await landed(w, 'A');
    const n = w.saved.length;
    write(w.R.repo, 'dirty.txt');
    await expect(landRun(fresh(w), { A: FIN }, w.d)).rejects.toThrow(/The main tree changed while merging/);
    fs.rmSync(path.join(w.R.repo, 'dirty.txt'));
    g(w.R.repo, 'checkout', '-q', '-b', 'other');
    await expect(landRun(fresh(w), { A: FIN }, w.d)).rejects.toThrow(/no longer on branch main/);
    expect(w.saved.length).toBe(n);
  });

  it('keeps out a task that never ended', async () => {
    const w = await wave(['A', 'B']);
    await landed(w, 'A');
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(w.job.notMerged).toEqual([{ name: 'B', why: 'never ran' }]);
  });

  it('does not list a settled task twice', async () => {
    const w = await wave(['A', 'B']);
    await landed(w, 'A');
    await landTask(fresh(w), w.t('B'), FIN, w.d);
    await landRun(fresh(w), ENDS, w.d);
    expect(w.job.notMerged).toEqual([{ name: 'B', why: 'no changes' }]);
  });

  it('runs the gate again on a second Merge after a red', async () => {
    const w = await wave(['A']);
    gateOf(w, 1);
    await landed(w, 'A');
    commit(w.R.repo, 'm.txt');
    await landRun(fresh(w), { A: FIN }, w.d);
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(gateRuns(w)).toBe(4);
  });

  it('checks the repo when a merge was under check, and clears checking on green', async () => {
    const w = await wave(['A']);
    gateOf(w, 0);
    await landed(w, 'A');
    expect(w.job.checking?.task).toBe('A');
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(gateRuns(w)).toBe(1);
    expect(w.job.checking).toBeUndefined();
    expect(w.job.gateResult).toBe('pass');
  });

  it('clears a stale conflict from an earlier land', async () => {
    const w = await wave(['A'], { conflict: { task: 'run branch', files: ['f.js'], why: '' } });
    await landed(w, 'A');
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(w.job.conflict).toBeUndefined();
  });

  it('says so when a merged task has an edit after its merge', async () => {
    const w = await wave(['A']);
    await landed(w, 'A');
    write(w.t('A').dir, 'late.txt');
    await landRun(fresh(w), { A: FIN }, w.d);
    expect(w.job.words).toContain('A has edits after its merge. They did not land.');
    expect(has(w.R.repo, 'late.txt')).toBe(false);
  });
});

describe('autoLand', () => {
  it('lands at once when main is at the start commit and clean: true, pass, no gate run', async () => {
    const w = await wave(['A']);
    gateOf(w, 0);
    await landed(w, 'A');
    w.job.checking = undefined;
    expect(await autoLand(fresh(w), { A: FIN }, w.d)).toBe(true);
    expect(phases(w).at(-1)).toBe('done');
    expect(w.job.gateResult).toBe('pass');
    expect(gateRuns(w)).toBe(0);
  });

  it('does nothing when main moved, is dirty, or is on another branch', async () => {
    const w = await wave(['A']);
    await landed(w, 'A');
    const n = w.saved.length, tip = head(w.R.repo);
    commit(w.R.repo, 'm.txt');
    const moved = head(w.R.repo);
    expect(await autoLand(fresh(w), { A: FIN }, w.d)).toBe(false);
    write(w.R.repo, 'dirty.txt');
    expect(await autoLand(fresh(w), { A: FIN }, w.d)).toBe(false);
    fs.rmSync(path.join(w.R.repo, 'dirty.txt'));
    g(w.R.repo, 'checkout', '-q', '-b', 'other');
    expect(await autoLand(fresh(w), { A: FIN }, w.d)).toBe(false);
    expect(w.saved.length).toBe(n);
    expect(head(w.R.repo)).toBe(moved);
    expect(moved).not.toBe(tip);
  });
});