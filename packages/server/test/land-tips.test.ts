// W34 P2b: the lane checks, before each merge, that the main branch and the run branch are where the run left them (spec D1a).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { until } from './helpers.js';
import { bootLoop, cleanup, openQuestions, tmpDir } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';
import { MOVED_TIP_WORDS } from '../src/parallel-run.js';

vi.setConfig({ testTimeout: 90_000 });

type World = Awaited<ReturnType<typeof bootLoop>>;
const PLAY = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n';
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;

/** A wave run with one task, started and waiting at its trust question. */
async function begin() {
  const base = loopTmp('land-tips-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  const w = await bootLoop([{ text: 'REINS: done' }, { text: 'REINS: done' }], { dir: tmpDir() });
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 2, max: 2 });
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: repo, spec: { title: 'T', tasks: [{ name: 'A', playbook: 'a.reins.md', files: ['a.txt'] }] } } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(() => ['running', 'failed'].includes(row(w, id)?.phase ?? ''), 60_000);
  return { w, id, repo };
}
/** The task writes a.txt and its run ends; the lane then tries to land it. */
async function finish(w: World, id: string) {
  const s = row(w, id).tasks[0]!.sessionId;
  fs.writeFileSync(path.join(row(w, id).job!.tasks[0]!.dir, 'a.txt'), 'x');
  await until(() => openQuestions(w.store.readLog(s)).some((q) => q.kind === 'trust'), 30_000);
  await w.answer(s, openQuestions(w.store.readLog(s)).find((q) => q.kind === 'trust')!.id, 'y');
}

describe('the lane checks the tips', () => {
  it('a commit made on main during the run stops the lane with the words, and merges nothing', async () => {
    const { w, id, repo } = await begin();
    g(repo, 'commit', '-q', '--allow-empty', '-m', 'owner commit');
    await finish(w, id);
    await until(() => row(w, id).phase === 'failed', 30_000);
    expect(row(w, id).job!.words).toBe(MOVED_TIP_WORDS);
    expect(row(w, id).job!.merged).toEqual([]);
    expect(g(row(w, id).job!.runBranch!.dir, 'log', '--format=%s')).not.toContain('parallel: merge A');
  });

  it('a moved run branch stops the lane the same way', async () => {
    const { w, id } = await begin();
    const dir = row(w, id).job!.runBranch!.dir;
    g(dir, 'commit', '-q', '--allow-empty', '-m', 'task shell commit');
    await finish(w, id);
    await until(() => row(w, id).phase === 'failed', 30_000);
    expect(row(w, id).job!.words).toBe(MOVED_TIP_WORDS);
    expect(row(w, id).job!.merged).toEqual([]);
    expect(g(dir, 'log', '--format=%s')).not.toContain('parallel: merge A');
  });

  it('with nothing moved the task lands (the control)', async () => {
    const { w, id } = await begin();
    await finish(w, id);
    await until(() => !!row(w, id).job!.tip, 30_000);
    expect(row(w, id).job!.tip).toBe(g(row(w, id).job!.runBranch!.dir, 'rev-parse', 'HEAD'));
  });
});
