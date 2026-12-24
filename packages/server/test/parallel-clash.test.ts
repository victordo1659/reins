// A clash or a refused merge in a parallel run: conflict markers never land, a solved clash always can, and an undone merge leaves the folder as it was.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { addWorktrees, landRun, landTask, mergeRun, refreshTask, RUN_BRANCH } from '../src/parallel-run.js';
import type { ParallelJob, ParallelJobTask, ParallelPatch, RunDeps } from '../src/parallel-run.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 120_000 });

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const FIN = 'run_finished';
const bases: string[] = [];
afterEach(() => { for (const d of bases.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ } } });

const DOC = '# Merges\n\n<<<<<<< HEAD\nyours\n=======\ntheirs\n>>>>>>> branch\n\nend\n';

async function rig(names: string[], o: { wave?: boolean } = {}) {
  const base = loopTmp('par-clash-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'f.txt'), 'one\nline\nthree\n');
  fs.writeFileSync(path.join(repo, 'other.txt'), 'other\n');
  fs.writeFileSync(path.join(repo, 'doc.md'), DOC);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const job = { repo, branch: 'main', head: g(repo, 'rev-parse', 'HEAD'), folder: path.join(base, 'wt'), tasks: [] as ParallelJobTask[], words: '', merged: [], notMerged: [], gateResult: 'not run' } as ParallelJob;
  let phase = '';
  const d: RunDeps = { env: () => process.env, signal: new AbortController().signal, save: (p: ParallelPatch) => { if (p.phase) phase = p.phase; Object.assign(job, p.job); }, job: (j) => j.work() };
  const made = await addWorktrees(repo, job.folder, 'r1', [...names.map((n) => ({ name: n, slug: n.toLowerCase(), playbook: '' })), ...(o.wave ? [RUN_BRANCH] : [])], [], d);
  job.tasks = o.wave ? made.slice(0, -1) : made;
  if (o.wave) job.runBranch = made.at(-1)!;
  const t = (n: string) => job.tasks.find((x) => x.name === n)!;
  return {
    repo, job, d, t, phase: () => phase,
    put: (n: string, f: string, text: string) => fs.writeFileSync(path.join(t(n).dir, f), text),
    read: (n: string, f: string) => fs.readFileSync(path.join(t(n).dir, f), 'utf8'),
    /** One lane step with no check, as the wave does it. */
    land: async (n: string) => {
      job.notMerged = job.notMerged.filter((x) => x.name !== n);
      const r = await landTask({ ...job }, t(n), FIN, d);
      job.checking = undefined;
      return r;
    },
    refresh: (n: string) => refreshTask(() => job, t(n), new AbortController().signal, d),
    open: (dir = repo) => { try { g(dir, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'); return true; } catch { return false; } },
    hook: (name: string, text: string) => fs.writeFileSync(path.join(repo, '.git', 'hooks', name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }),
  };
}

/** A and B change the same line, A is in, B was sent back and its folder holds the markers. */
async function clash(more?: (r: Awaited<ReturnType<typeof rig>>) => void) {
  const r = await rig(['A', 'B'], { wave: true });
  r.put('A', 'f.txt', 'one\nA\nthree\n');
  r.put('B', 'f.txt', 'one\nA and B\nthree\n');
  more?.(r);
  expect(await r.land('A')).toBe('merged');
  expect(await r.land('B')).toBe('kept out');
  await r.refresh('B');
  expect(r.read('B', 'f.txt')).toContain('<<<<<<<');
  return r;
}

describe('a clash sent back to its task', () => {
  it('does not land while the markers are left, says which file, and lands once they are out', async () => {
    const r = await clash();
    const tip = g(r.job.runBranch!.dir, 'rev-parse', 'HEAD');
    for (let i = 0; i < 2; i++) { // the second round finds the markers committed, not staged
      expect(await r.land('B')).toBe('kept out');
      expect(r.job.failures!.B).toContain('still in: f.txt');
      expect(r.job.notMerged).toEqual([{ name: 'B', why: 'check failed, undone' }]);
      await r.refresh('B');
    }
    expect(g(r.job.runBranch!.dir, 'rev-parse', 'HEAD')).toBe(tip);
    r.put('B', 'f.txt', 'one\nA and B, solved\nthree\n');
    expect(await r.land('B')).toBe('merged');
    await landRun(r.job, { A: FIN, B: FIN }, r.d);
    expect(fs.readFileSync(path.join(r.repo, 'f.txt'), 'utf8')).toBe('one\nA and B, solved\nthree\n');
  });

  it('markers the task committed itself do not land either', async () => {
    const r = await clash();
    g(r.t('B').dir, 'add', '-A'); g(r.t('B').dir, 'commit', '-q', '-m', 'solved, I think');
    expect(await r.land('B')).toBe('kept out');
    expect(r.job.failures!.B).toContain('still in: f.txt');
  });

  it('lands with marker lines that belong to a file: a new doc, and a doc both sides changed', async () => {
    const r = await clash((x) => {
      x.put('A', 'doc.md', DOC.replace('# Merges', '# Merges by A'));
      x.put('B', 'doc.md', DOC.replace('end', 'end by B'));
      x.put('B', 'new.md', DOC);
    });
    r.put('B', 'f.txt', 'one\nboth\nthree\n');
    expect(await r.land('B')).toBe('merged');
  });

  it('a heading underlined with ======= is no marker', async () => {
    const r = await clash();
    r.put('B', 'f.txt', 'Title\n=======\nA and B\n');
    expect(await r.land('B')).toBe('merged');
  });

  it('plain run: a task with markers left does not end the run as done, and Merge works once they are out', async () => {
    const r = await clash();
    g(r.t('B').dir, 'add', '-A'); g(r.t('B').dir, 'commit', '-q', '-m', 'solved, I think');
    delete r.job.runBranch;
    const ends = { A: FIN, B: FIN };
    await mergeRun(r.job, ends, r.d);
    expect(r.phase()).toBe('failed');
    expect(r.job.words).toContain('Conflict markers are still in the work of B');
    r.put('B', 'f.txt', 'one\nA and B, solved\nthree\n');
    await mergeRun(r.job, ends, r.d);
    expect(r.phase()).toBe('done');
    expect(fs.readFileSync(path.join(r.repo, 'f.txt'), 'utf8')).toBe('one\nA and B, solved\nthree\n');
  });

  it('solved by keeping the task\'s own text: the merge is finished and lands', async () => {
    const r = await clash();
    r.put('B', 'f.txt', 'one\nA and B\nthree\n');
    expect(await r.land('B')).toBe('merged');
    expect(r.open(r.t('B').dir)).toBe(false);
    expect(fs.readFileSync(path.join(r.job.runBranch!.dir, 'f.txt'), 'utf8')).toBe('one\nA and B\nthree\n');
  });
});

describe('a merge commit that a hook refuses', () => {
  const REFUSE = 'echo "commit message must be conventional" >&2; exit 1';

  it('plain run: the folder is as before, and the words give the reason of the hook', async () => {
    const r = await rig(['A']);
    r.put('A', 'a.txt', 'a');
    g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'a');
    r.hook('commit-msg', REFUSE);
    await mergeRun(r.job, { A: FIN }, r.d);
    expect(r.phase()).toBe('failed');
    expect(r.open()).toBe(false);
    expect(g(r.repo, 'status', '--porcelain')).toBe('');
    expect(g(r.repo, 'rev-parse', 'HEAD')).toBe(r.job.head);
    expect(r.job.words).toBe('A was not merged. Git said: commit message must be conventional. The folder is as it was.');
    fs.rmSync(path.join(r.repo, '.git', 'hooks', 'commit-msg'));
    await mergeRun(r.job, { A: FIN }, r.d);   // the hook is out of the way: Merge again works
    expect(r.job.merged).toEqual(['A']);
  });

  it('wave run: the same when the run lands', async () => {
    const r = await rig(['A'], { wave: true });
    r.put('A', 'a.txt', 'a');
    expect(await r.land('A')).toBe('merged');
    r.hook('commit-msg', REFUSE);
    await landRun(r.job, { A: FIN }, r.d);
    expect(r.open()).toBe(false);
    expect(g(r.repo, 'status', '--porcelain')).toBe('');
    expect(r.job.words).toContain('Git said: commit message must be conventional. The folder is as it was.');
  });

  it('keeps the work a person saved in the folder meanwhile, staged or not', async () => {
    const r = await rig(['A']);
    r.put('A', 'a.txt', 'a');
    g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'a');
    r.hook('commit-msg', `echo mine > mine.txt; git add mine.txt; echo edit >> other.txt; ${REFUSE}`);
    await mergeRun(r.job, { A: FIN }, r.d);
    expect(r.open()).toBe(false);
    expect(fs.readFileSync(path.join(r.repo, 'mine.txt'), 'utf8')).toBe('mine\n');
    expect(fs.readFileSync(path.join(r.repo, 'other.txt'), 'utf8')).toBe('other\nedit\n');
    expect(fs.existsSync(path.join(r.repo, 'a.txt'))).toBe(false);
  });

  it('an edit in a file of the merge: nothing is thrown away, and the words do not claim an abort', async () => {
    const r = await rig(['A']);
    r.put('A', 'f.txt', 'one\nA\nthree\n');
    g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'a');
    r.hook('commit-msg', `echo "my edit" >> f.txt; ${REFUSE}`);
    await mergeRun(r.job, { A: FIN }, r.d);
    expect(fs.readFileSync(path.join(r.repo, 'f.txt'), 'utf8')).toBe('one\nA\nthree\nmy edit\n');
    expect(r.job.words).toContain('The merge could not be undone');
    expect(r.job.words).not.toContain('was aborted');
    expect(r.job.words).not.toContain('as it was');
  });

  it('an edit someone staged in a file of the merge is kept too', async () => {
    const r = await rig(['A']);
    r.put('A', 'f.txt', 'one\nA\nthree\n');
    g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'a');
    r.hook('commit-msg', `echo "my edit" >> f.txt; git add f.txt; ${REFUSE}`);
    await mergeRun(r.job, { A: FIN }, r.d);
    expect(fs.readFileSync(path.join(r.repo, 'f.txt'), 'utf8')).toBe('one\nA\nthree\nmy edit\n');
    expect(r.job.words).toContain('The merge could not be undone');
  });

  for (const how of ['refused by a hook', 'with a clash in another file'] as const) {
    it(`a file the owner renamed and the task edited is put back: a merge ${how}`, async () => {
      const r = await rig(['A']);
      g(r.repo, 'mv', 'doc.md', 'moved.md');
      fs.writeFileSync(path.join(r.repo, 'f.txt'), 'one\nowner\nthree\n');
      g(r.repo, 'add', '-A'); g(r.repo, 'commit', '-q', '-m', 'owner');
      r.put('A', 'doc.md', `${DOC}by A\n`);
      if (how !== 'refused by a hook') r.put('A', 'f.txt', 'one\nA\nthree\n');
      g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'a');
      if (how === 'refused by a hook') r.hook('commit-msg', REFUSE);
      await mergeRun(r.job, { A: FIN }, r.d);
      expect(r.phase()).toBe('failed');
      expect(r.open()).toBe(false);
      expect(g(r.repo, 'status', '--porcelain')).toBe('');
      expect(fs.readFileSync(path.join(r.repo, 'moved.md'), 'utf8')).toBe(DOC);
    });
  }

  it('a merge of the owner\'s own that is open in the folder is never undone', async () => {
    const r = await rig(['A']);
    r.put('A', 'a.txt', 'a');
    g(r.t('A').dir, 'add', '-A'); g(r.t('A').dir, 'commit', '-q', '-m', 'a');
    g(r.repo, 'checkout', '-q', '-b', 'mine'); g(r.repo, 'commit', '-q', '--allow-empty', '-m', 'mine'); g(r.repo, 'checkout', '-q', 'main');
    g(r.repo, 'merge', '-q', '--no-ff', '--no-commit', 'mine');   // nothing staged: `git status --porcelain` is empty
    const mine = g(r.repo, 'rev-parse', 'MERGE_HEAD');
    await mergeRun(r.job, { A: FIN }, r.d);
    expect(g(r.repo, 'rev-parse', 'MERGE_HEAD')).toBe(mine);
    expect(r.job.merged).toEqual([]);
    expect(r.job.words).not.toContain('was aborted');
  });
});
