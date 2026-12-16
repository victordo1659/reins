// W34 P2b: run one task again (spec D1d). Real HTTP, the fake provider behind the real loop.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup, openQuestions, tmpDir } from './http-helpers.js';
import { write } from './cli-fake.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS: LoopTurn = { text: 'REINS: done' };
type World = Awaited<ReturnType<typeof bootLoop>>;
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const NODE = `"${process.execPath}"`;
const AGAIN: LoopTurn = { ...TURNS, on: 'Run again', tools: [write('fix.txt', 'ok')] };

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

/** A scratch repo; `chk.mjs` is red while bad.txt is there and fix.txt is not. */
function repoWith() {
  const base = loopTmp('parallel-rerun-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'chk.mjs'), 'import fs from "node:fs"; if (fs.existsSync("bad.txt") && !fs.existsSync("fix.txt")) { console.log("TOY-FAIL bad.txt"); process.exitCode = 1; }');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  return { repo, gate: `${NODE} chk.mjs` };
}

const row = (w: World, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const sid = (w: World, id: string, name: string) => row(w, id).tasks.find((t) => t.name === name)!.sessionId;
const dirOf = (w: World, id: string, name: string) => row(w, id).job!.tasks.find((t) => t.name === name)!.dir;
const lastStatus = (w: World, s: string) => (w.store.readLog(s).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const texts = (w: World, s: string) => w.rows(s, 'message').map((r) => (r.data as { text?: string }).text ?? '');
const why = (w: World, id: string, name: string) => row(w, id).job!.notMerged.find((x) => x.name === name)?.why;
/** A rerun as a person presses it: a failed check still undoing its merge holds the folder a moment (seconds on a slow CI box), so press again while it says so. */
async function rerun(w: World, id: string, task: unknown) {
  for (let t = Date.now(); ; await new Promise((r) => setTimeout(r, 100))) {
    const r = await w.api('POST', `/api/parallel/${id}/rerun`, { body: { task } });
    if (r.status !== 409 || !/merge check is still running/.test(String(r.json?.error)) || Date.now() - t > 30_000) return r;
  }
}

async function world(spec: Record<string, unknown>, fence = true) {
  const turns = [AGAIN, AGAIN, AGAIN, TURNS, TURNS, TURNS, TURNS, TURNS, TURNS];
  const w = await bootLoop(turns, { dir: tmpDir() });
  w.store.putSetting('jobs.ceiling', { pct: 0, min: 4, max: 4 });
  w.store.putSetting('jobs.fixTries', 0);
  w.store.putSetting('jobs.redirects', 0);
  const R = repoWith();
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: { title: 'T', gate: R.gate, ...(fence ? { approve: 'fence' } : {}), ...spec } } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(() => ['running', 'failed'].includes(row(w, id)?.phase ?? ''), 60_000);
  return { w, id, R };
}
/** A task's edits, written before any trust is answered: B shares A's playbook, so once A is trusted B may run (and end) at once. */
const write = (w: World, id: string, name: string, files: Record<string, string>) => { for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(w, id, name), f), text); };
/** The task's edits, its trust answered when asked, and its run ends. */
async function work(w: World, id: string, name: string, files: Record<string, string>) {
  const s = sid(w, id, name);
  write(w, id, name, files);
  const trust = () => openQuestions(w.store.readLog(s)).find((q) => q.kind === 'trust');
  await until(() => !!trust() || w.rows(s, 'run_finished').length > 0, 30_000);
  const q = trust();
  if (q) await w.answer(s, q.id, 'y');
  await until(() => w.rows(s, 'run_finished').length > 0 && lastStatus(w, s) === 'idle', 30_000);
}
const tasks = [{ name: 'A', playbook: 'a.reins.md', files: ['a.txt'] }, { name: 'B', playbook: 'a.reins.md', files: ['b.txt'] }];

describe('run a task again', () => {
  it('a failed task keeps its earlier commit, gets the words, lands, and the run is done with 2 of 2 merged', async () => {
    const { w, id, R } = await world({ tasks });
    write(w, id, 'B', { 'b.txt': 'kept', 'bad.txt': 'bad' });
    await work(w, id, 'A', { 'a.txt': 'a' });
    await work(w, id, 'B', {});
    await until(() => row(w, id).job!.merged.includes('A') && why(w, id, 'B') === 'check failed, undone', 60_000);
    expect(row(w, id).phase).toBe('running');
    const b = sid(w, id, 'B');
    const r = await rerun(w, id, 'B');
    expect(r.status).toBe(200);
    await until(() => row(w, id).phase === 'done', 90_000);
    const first = texts(w, b).find((t) => t.startsWith('Run again.'))!;
    expect(first).toContain('Your last try did not land: check failed, undone.');
    expect(first).toContain("The code now has the other tasks' work; start from it.");
    expect(row(w, id).job!.merged).toEqual(['A', 'B']);
    expect(row(w, id).job!.notMerged).toEqual([]);
    expect(row(w, id).job!.failures?.B).toBeUndefined();
    expect(g(R.repo, 'show', 'HEAD:b.txt')).toBe('kept'); // the earlier work is kept
    expect(g(R.repo, 'show', 'HEAD:fix.txt')).toBe('ok');
    expect(g(R.repo, 'show', 'HEAD:a.txt')).toBe('a');
  });

  it('the task can be named by its 1-based number', async () => {
    const { w, id } = await world({ tasks });
    write(w, id, 'B', { 'bad.txt': 'bad' });
    await work(w, id, 'A', { 'a.txt': 'a' });
    await work(w, id, 'B', {});
    await until(() => why(w, id, 'B') === 'check failed, undone', 60_000);
    expect((await rerun(w, id, '2')).status).toBe(200);
    await until(() => row(w, id).phase === 'done', 90_000);
  });

  it('a merged task, an unknown task, a running task and a classic run are refused', async () => {
    const { w, id } = await world({ tasks }, false);
    const run = await rerun(w, id, 'A'); // its trust question is open: the task is running
    expect([run.status, run.json.error]).toEqual([409, 'Task A is still running.']);
    expect((await rerun(w, id, 'nope')).status).toBe(404);
    expect((await rerun(w, id, 9)).status).toBe(404);
    await work(w, id, 'A', { 'a.txt': 'a' });
    await until(() => row(w, id).job!.merged.includes('A'), 60_000);
    const merged = await rerun(w, id, 'A');
    expect([merged.status, merged.json.error]).toEqual([409, 'Task A is already merged.']);

    const old = await world({ tasks: [{ name: 'A', playbook: 'a.reins.md' }, { name: 'B', playbook: 'a.reins.md' }] }, false);
    const c = await rerun(old.w, old.id, 'A');
    expect([c.status, c.json.error]).toEqual([409, 'Only runs started with Run tasks at once can re-run one task.']);
  });
});
