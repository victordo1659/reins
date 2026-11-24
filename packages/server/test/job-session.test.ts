// Pipeline speed S1 T7: the work of a parallel task is held in the job queue; a plain session is not.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, tmpDir, type LoopWorld } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const TURNS = { text: 'REINS: done' };
const FRONT = '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n';
const PLAY = `${FRONT}## phase go\n> do it\n`;
const WAITING = 'Waiting for a free slot.';
const STOPPED = 'Stopped before it started.';

const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

function repoWith() {
  const base = loopTmp('job-sess-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) g(repo, 'config', k!, v!);
  fs.writeFileSync(path.join(repo, 'a.reins.md'), PLAY);
  fs.writeFileSync(path.join(repo, 'tasks.json'), '{}');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init');
  return { base, repo };
}
type R = ReturnType<typeof repoWith>;

const spec = (names = ['a', 'b', 'c']) => ({ title: 'T', tasks: names.map((name) => ({ name, playbook: 'a.reins.md' })) });
const row = (w: LoopWorld, id: string) => w.store.listParallel().find((r) => r.id === id)!;
const phaseIs = (w: LoopWorld, id: string, ...p: string[]) => () => p.includes(row(w, id)?.phase ?? '');
const turns = () => [TURNS, TURNS, TURNS];
const ceiling = (w: LoopWorld, n: number) => w.store.putSetting('jobs.ceiling', { pct: 0, min: n, max: n });
const notes = (w: LoopWorld, sid: string, text: string) => w.rows(sid, 'note').filter((r) => (r.data as { text?: string }).text === text);
const lastStatus = (w: LoopWorld, sid: string) => (w.store.readLog(sid).filter((r) => r.type === 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const hasTrust = (w: LoopWorld, sid: string) => openQuestions(w.store.readLog(sid)).some((q) => q.kind === 'trust');
const post = (w: LoopWorld, id: string, action: string) => w.api('POST', `/api/parallel/${id}/${action}`, { body: {} });

/** Three tasks at ceiling 2: `a` and `b` hold a slot on their trust question, `c` waits. */
async function three(w: LoopWorld, R: R, names?: string[]) {
  ceiling(w, 2);
  const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: spec(names) } });
  expect(r.status).toBe(200);
  const id = r.json.id as string;
  await until(phaseIs(w, id, 'running', 'failed'), 60_000);
  const [a, b, c, d] = row(w, id).tasks.map((t) => t.sessionId) as [string, string, string, string];
  await askedQuestion(w.store, a, 'trust', 30_000);
  await askedQuestion(w.store, b, 'trust', 30_000);
  await until(() => notes(w, c, WAITING).length > 0, 30_000);
  return { id, a, b, c, d };
}

describe('task sessions in the job queue', () => {
  it('holds the third task at ceiling 2 and starts it when a slot frees', async () => {
    const w = await bootLoop(turns());
    const { a, b, c } = await three(w, repoWith());
    expect(lastStatus(w, a)).toBe('waiting');
    expect(lastStatus(w, b)).toBe('waiting');
    expect(lastStatus(w, c)).toBe('running');
    expect(hasTrust(w, c)).toBe(false);
    await w.answer(a, (await askedQuestion(w.store, a, 'trust')).id, 'y');
    await until(() => w.rows(a, 'run_finished').length > 0, 30_000);
    await askedQuestion(w.store, c, 'trust', 30_000);
    expect(notes(w, c, WAITING)).toHaveLength(1);
  });

  it('refuses merge while a task is queued', async () => {
    const w = await bootLoop(turns());
    const { id } = await three(w, repoWith());
    const m = await post(w, id, 'merge');
    expect(m.status).toBe(409);
    expect(m.json.error).toContain('has not ended');
  });

  it('stop all cancels the queued task before it starts', async () => {
    const w = await bootLoop(turns());
    const { id, c } = await three(w, repoWith());
    expect((await post(w, id, 'stop')).status).toBe(200);
    await until(() => notes(w, c, STOPPED).length > 0, 30_000);
    await until(() => lastStatus(w, c) === 'idle', 30_000);
    expect(hasTrust(w, c)).toBe(false);
    expect(w.rows(c, 'question').filter((r) => (r.data as { kind?: string }).kind === 'trust')).toEqual([]);
  });

  it('resume all runs a stopped, never-started task through the queue', async () => {
    const w = await bootLoop(turns());
    const { id, a, c } = await three(w, repoWith());
    await post(w, id, 'stop');
    await until(() => lastStatus(w, c) === 'idle', 30_000);
    const res = await post(w, id, 'resume');
    const by = Object.fromEntries(res.json.results.map((x: { name: string; result: string }) => [x.name, x.result]));
    expect(by.c).toBe('resumed');
    // `a` and `b` never started either, so they take the two slots first
    await until(() => notes(w, c, WAITING).length > 1, 30_000);
    await w.answer(a, (await askedQuestion(w.store, a, 'trust', 30_000)).id, 'y');
    await askedQuestion(w.store, c, 'trust', 30_000);
  });

  it('after a kill, lists the never-started task as unstarted and resumes it', async () => {
    const dir = tmpDir();
    const file = path.join(tmpDir(), 'reins.db');
    const R = repoWith();
    const w1 = await bootLoop(turns(), { store: openStore(file), dir });
    const { id, a, c } = await three(w1, R);
    await w1.srv.close();
    w1.store.close();
    const w2 = await bootLoop([], { store: openStore(file), dir, provider: w1.fake });
    const listed = () => w2.api('GET', '/api/parallel').then((r) => r.json.runs.find((x: { id: string }) => x.id === id));
    expect((await listed()).unstarted).toContain('c');
    const res = await post(w2, id, 'resume');
    expect(res.json.results.find((x: { name: string }) => x.name === 'c').result).toBe('resumed');
    await until(() => notes(w2, c, WAITING).length > 1, 30_000);
    await w2.answer(a, (await askedQuestion(w2.store, a, 'trust', 30_000)).id, 'y');
    await askedQuestion(w2.store, c, 'trust', 30_000);
    expect((await listed()).unstarted).not.toContain('c');
  });

  it('a server close with a queued session returns, and the task is idle after a restart', async () => {
    const dir = tmpDir();
    const file = path.join(tmpDir(), 'reins.db');
    const w1 = await bootLoop(turns(), { store: openStore(file), dir });
    const { c } = await three(w1, repoWith());
    const t0 = Date.now();
    await w1.srv.close();
    expect(Date.now() - t0).toBeLessThan(20_000);
    expect(notes(w1, c, STOPPED)).toHaveLength(1);
    expect(lastStatus(w1, c)).toBe('idle');
  });

  it('a plain session is not queued at the ceiling', async () => {
    const w = await bootLoop([...turns(), TURNS, TURNS]);
    await three(w, repoWith());
    const p = await w.session();
    expect((await w.say(p, 'hi')).status).toBe(200);
    await w.settled(p, 1);
    expect(notes(w, p, WAITING)).toEqual([]);
  });

  it('a chat message to a queued session stays queued', async () => {
    const w = await bootLoop(turns());
    const { c } = await three(w, repoWith());
    expect((await w.say(c, 'more')).status).toBe(200);
    expect(lastStatus(w, c)).toBe('running');
    expect(hasTrust(w, c)).toBe(false);
  });

  it('a fitting task logs no waiting note', async () => {
    const w = await bootLoop(turns());
    ceiling(w, 3);
    const R = repoWith();
    const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.repo, spec: spec() } });
    const id = r.json.id as string;
    await until(phaseIs(w, id, 'running', 'failed'), 60_000);
    for (const t of row(w, id).tasks) {
      await askedQuestion(w.store, t.sessionId, 'trust', 30_000);
      expect(notes(w, t.sessionId, WAITING)).toEqual([]);
    }
  });
});

const slow = () => [0, 1, 2].map(() => ({ ...TURNS, delayMs: 400 }));
// Turns that outlast the test: a sibling that finished would free its slot and let the third task in, a race on a slow runner.
const long = () => [0, 1, 2].map(() => ({ ...TURNS, delayMs: 60_000 }));
const trustOf = async (w: LoopWorld, sid: string) => (await askedQuestion(w.store, sid, 'trust', 30_000)).id;
const idle = (w: LoopWorld, ...ids: string[]) => until(() => ids.every((s) => lastStatus(w, s) === 'idle'), 30_000);

describe('task sessions in the job queue, long turns and the edges', () => {
  it('a stopped running task keeps its slot until it is stopped again', async () => {
    const w = await bootLoop(long());
    const { a, b, c } = await three(w, repoWith());
    await w.answer(a, await trustOf(w, a), 'y');
    await w.answer(b, await trustOf(w, b), 'y');
    await until(() => w.fake.requests.length >= 2, 30_000);
    expect((await w.card(a, '', 'stop')).status).toBe(200);
    await askedQuestion(w.store, a, 'resume', 30_000);
    expect(hasTrust(w, c)).toBe(false);
    expect(notes(w, c, STOPPED)).toEqual([]);
    expect((await w.card(a, '', 'stop')).status).toBe(200);
    await askedQuestion(w.store, c, 'trust', 30_000);
    expect((await w.card(b, '', 'stop')).status).toBe(200);   // end b's long turn, or cleanup waits on it
    await askedQuestion(w.store, b, 'resume', 30_000);
  });

  it('stop all, stop again, merge and clean leave the queued task as never ran', async () => {
    const w = await bootLoop(slow());
    const { id, a, b, c } = await three(w, repoWith());
    await w.answer(a, await trustOf(w, a), 'y');
    await w.answer(b, await trustOf(w, b), 'y');
    await until(() => w.fake.requests.length >= 2, 30_000);
    await post(w, id, 'stop');
    await askedQuestion(w.store, a, 'resume', 30_000);
    await askedQuestion(w.store, b, 'resume', 30_000);
    await until(() => notes(w, c, STOPPED).length > 0, 30_000);
    await post(w, id, 'stop');
    await idle(w, a, b, c);
    const m = await post(w, id, 'merge');
    expect(m.status).toBe(200);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    expect(row(w, id).job!.notMerged).toContainEqual({ name: 'c', why: 'never ran' });
    expect((await post(w, id, 'clean')).status).toBe(200);
  });

  it('resume all after the run is done restarts nothing', async () => {
    const w = await bootLoop(turns());
    const { id, a, b, c } = await three(w, repoWith());
    await post(w, id, 'stop');
    await idle(w, a, b, c);
    expect((await post(w, id, 'merge')).status).toBe(200);
    await until(phaseIs(w, id, 'done', 'failed'), 60_000);
    expect(row(w, id).phase).toBe('done');
    const res = await post(w, id, 'resume');
    expect(res.json.results.map((x: { result: string }) => x.result)).toEqual(['nothing', 'nothing', 'nothing']);
    expect(hasTrust(w, c)).toBe(false);
  });

  it('resume all at the ceiling queues the restarted tasks and starts them as slots free', async () => {
    const w = await bootLoop(turns());
    const { id, a, b, c } = await three(w, repoWith());
    await post(w, id, 'stop');
    await idle(w, a, b, c);
    await post(w, id, 'resume');
    await askedQuestion(w.store, a, 'trust', 30_000);
    await askedQuestion(w.store, b, 'trust', 30_000);
    await until(() => notes(w, c, WAITING).length > 1, 30_000);
    expect(hasTrust(w, c)).toBe(false);
    await w.answer(a, await trustOf(w, a), 'y');
    await until(() => w.rows(a, 'run_finished').length > 0, 30_000);
    await askedQuestion(w.store, c, 'trust', 30_000);
    // two slots: a is done, so b and c hold them
    expect([hasTrust(w, b), hasTrust(w, c), lastStatus(w, a)]).toEqual([true, true, 'idle']);
  });

  it('closing a queued session frees its place: the next queued task takes the slot', async () => {
    const w = await bootLoop(turns());
    const { a, c, d } = await three(w, repoWith(), ['a', 'b', 'c', 'd']);
    await until(() => notes(w, d, WAITING).length > 0, 30_000);
    expect((await w.post(c, 'close')).status).toBe(200);
    expect(notes(w, c, STOPPED)).toHaveLength(1);
    expect(lastStatus(w, c)).toBe('closed');
    await w.answer(a, await trustOf(w, a), 'y');
    await askedQuestion(w.store, d, 'trust', 30_000);
    expect(hasTrust(w, c)).toBe(false);
  });

  it('a chat message to an idle task at the ceiling queues, then runs when a slot frees', async () => {
    const w = await bootLoop(turns());
    const { a, c } = await three(w, repoWith());
    await w.card(c, '', 'stop');
    await idle(w, c);
    expect((await w.say(c, 'hello')).status).toBe(200);
    await until(() => notes(w, c, WAITING).length > 1, 30_000);
    expect(w.rows(c, 'message').some((r) => (r.data as { text?: string }).text === 'hello')).toBe(true);
    expect(w.rows(c, 'turn_ended')).toEqual([]);
    await w.answer(a, await trustOf(w, a), 'y');
    await until(() => w.rows(c, 'turn_ended').length > 0, 30_000);
  });
});