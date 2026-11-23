// W13 T3: the run seams the agent tools stand on: stopRun (also during setup), active() with a run in setup, preview noCommit, openRunOn.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openRunOn } from '../src/server.js';
import { until } from './helpers.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0, text: 'REINS: done' };
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
const WORDS = 'Stopped before the tasks started.';

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo; `commit: false` leaves it with no saved version. The install script writes `marker`, then waits 1.5 s. */
function repoWith(commit = true) {
  const base = loopTmp('par-stop-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  const marker = path.join(base, 'marker.txt');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'b.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'slow.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'x'); setTimeout(() => {}, 1500);`);
  if (commit) { g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init'); }
  return { base, repo, marker };
}
type R = ReturnType<typeof repoWith>;

const spec = (extra: Record<string, unknown> = {}) => ({ title: 'T', tasks: [{ name: 'Task A', playbook: 'a.reins.md' }, { name: 'Task B', playbook: 'b.reins.md' }], ...extra });
const start = (w: LoopWorld, R: R, extra: Record<string, unknown> = {}) => w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: spec(extra) } });
const stop = (w: LoopWorld, id: string) => w.api('POST', `/api/parallel/${id}/stop`, { body: {} });
const row = (w: LoopWorld, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const phaseIs = (w: LoopWorld, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');

describe('stop route', () => {
  it('answers { stopped, idle } and stops a running task', async () => {
    const w = await bootLoop([TURNS, TURNS]);
    const R = repoWith();
    const id = (await start(w, R)).json.id as string;
    await until(phaseIs(w, id, 'running', 'failed'), 60_000);
    expect(row(w, id).phase).toBe('running');
    const s = await stop(w, id);
    expect(s.status).toBe(200);
    const ids = row(w, id).tasks.map((t) => t.sessionId).sort();
    expect([...s.json.stopped, ...s.json.idle].sort()).toEqual(ids);
    expect(s.json.stopped.length).toBeGreaterThan(0);
  });

  it('during the install answers at once and ends the run failed with the words, no task session made', async () => {
    const w = await bootLoop([TURNS, TURNS]);
    const R = repoWith();
    const id = (await start(w, R, { install: `${NODE} slow.mjs` })).json.id as string;
    await until(() => fs.existsSync(R.marker), 30_000);
    const at = Date.now();
    const s = await stop(w, id);
    expect(s.status).toBe(200);
    expect(s.json).toEqual({ stopped: [], idle: [] });
    expect(Date.now() - at).toBeLessThan(1000);
    await until(phaseIs(w, id, 'running', 'failed'), 30_000);
    expect(row(w, id).phase).toBe('failed');
    expect(row(w, id).job!.words).toBe(WORDS);
    expect(row(w, id).tasks).toEqual([]);
    expect(w.store.listSessions()).toEqual([]);
  });

  it('right after the start ends the run before the install starts', async () => {
    const w = await bootLoop([TURNS, TURNS]);
    const R = repoWith();
    const id = (await start(w, R, { install: `${NODE} slow.mjs` })).json.id as string;
    expect(row(w, id).phase).toBe('setup');
    expect((await stop(w, id)).status).toBe(200);
    await until(phaseIs(w, id, 'running', 'failed'), 30_000);
    expect(row(w, id).phase).toBe('failed');
    expect(row(w, id).job!.words).toBe(WORDS);
    expect(fs.existsSync(R.marker)).toBe(false);
    expect(w.store.listSessions()).toEqual([]);
  });
});

describe('active()', () => {
  it('lists a run in setup, and not once it is running with idle tasks', async () => {
    const w = await bootLoop([TURNS, TURNS]);
    const R = repoWith();
    const id = (await start(w, R, { install: `${NODE} slow.mjs` })).json.id as string;
    expect(row(w, id).phase).toBe('setup');
    expect(w.srv.active().busy).toContainEqual({ id, title: 'T', status: 'running' });
    await until(phaseIs(w, id, 'running', 'failed'), 60_000);
    expect(row(w, id).phase).toBe('running');
    expect(w.srv.active().busy.some((b) => b.id === id)).toBe(false);
  });
});

describe('preview', () => {
  it('has noCommit on a git folder with no commit, and not on one with a commit', async () => {
    const w = await bootLoop();
    const none = repoWith(false);
    const body = (R: R) => ({ cwd: R.repo, spec: { title: 'T', tasks: [{ name: 'a', prompt: 'do it' }] } });
    const a = await w.api('POST', '/api/parallel/preview', { body: body(none) });
    expect(a.status).toBe(200);
    expect(a.json.noCommit).toBe(true);
    const b = await w.api('POST', '/api/parallel/preview', { body: body(repoWith()) });
    expect(b.status).toBe(200);
    expect(b.json.noCommit).toBeUndefined();
  });
});

describe('openRunOn', () => {
  const run = (repo: string, phase: string) => ({ id: phase, phase, job: { repo } });
  it('finds a running run and a merging one on the repo, not a done one nor one on another repo', () => {
    const repo = path.resolve('some-repo');
    expect(openRunOn([run(repo, 'running')], repo)).toBeDefined();
    expect(openRunOn([run(repo, 'merging')], repo)?.id).toBe('merging');
    expect(openRunOn([run(repo, 'done'), run(repo, 'failed'), run(repo, 'interrupted')], repo)).toBeUndefined();
    expect(openRunOn([run(path.resolve('other'), 'running')], repo)).toBeUndefined();
    expect(openRunOn([{ id: 'x', phase: 'running' }], repo)).toBeUndefined();
  });
});
