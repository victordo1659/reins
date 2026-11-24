// Pipeline speed S1 T8: the job routes over real HTTP, with a fake machine.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MachineSample } from '../src/job-limits.js';
import { until } from './helpers.js';
import { bootLoop, cleanup, type LoopWorld } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });

const NODE = `"${process.execPath}"`;
const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ }
  }
});

const sample = (busyCores: number): MachineSample => ({ cores: 64, ramGb: 256, freeGb: 256, busyCores, apps: [], caseless: false });
/** A machine whose load the test sets. */
function machine(busyCores = 0) {
  let cur = busyCores;
  return { read: () => sample(cur), set: (n: number) => { cur = n; } };
}

function repoWith() {
  const base = loopTmp('job-routes-');
  bases.push(base);
  const repo = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false']]) execFileSync('git', ['config', k!, v!], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.reins.md'), '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase go\n> do it\n');
  fs.writeFileSync(path.join(repo, 'ok.mjs'), 'console.log("fine");');
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo });
  return repo;
}

const jobs = (w: LoopWorld) => w.api('GET', '/api/jobs');
/** Waits until GET /api/jobs satisfies `f` (`until` takes a sync check, so the last reply is kept). */
async function seen(w: LoopWorld, f: (s: any) => boolean) {
  let cur: unknown;
  await until(() => { void jobs(w).then((r) => { cur = r.json; }); return cur !== undefined && f(cur); }, 30_000);
}
const answer = (w: LoopWorld, id: string, a: unknown) => w.api('POST', '/api/jobs/answer', { body: { id, answer: a } });
const put = (w: LoopWorld, key: string, value: unknown) => w.api('PUT', '/api/jobs/settings', { body: { key, value } });

describe('job routes', () => {
  it('want the bearer token', async () => {
    const w = await bootLoop();
    expect((await w.api('GET', '/api/jobs', { auth: false })).status).toBe(401);
    expect((await w.api('POST', '/api/jobs/answer', { auth: false, body: {} })).status).toBe(401);
    expect((await w.api('PUT', '/api/jobs/settings', { auth: false, body: {} })).status).toBe(401);
  });

  it('GET shows the state of an idle queue', async () => {
    const w = await bootLoop();
    const r = await jobs(w);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ slots: 16, running: [], waiting: [] });
  });

  it('a busy machine opens a question, answer start starts the job', async () => {
    const m = machine(63);
    const w = await bootLoop([], { machine: m });
    const repo = repoWith();
    const spec = { title: 'T', install: `${NODE} ok.mjs`, tasks: [{ name: 'Task A', playbook: 'a.reins.md' }] };
    expect((await w.api('POST', '/api/parallel/start', { body: { cwd: repo, spec } })).status).toBe(200);
    await seen(w, (s) => s.ask !== undefined);
    const s = (await jobs(w)).json;
    expect(s.busy).toEqual({ cpuPct: 98, freeGb: 256 });
    expect(s.waiting).toHaveLength(1);
    expect(s.ask.words).toContain('Machine busy');
    expect((await answer(w, 'nope', 'start')).status).toBe(404);
    expect((await answer(w, s.ask.id, 'maybe')).status).toBe(400);
    expect((await answer(w, s.ask.id, 'start')).status).toBe(200);
    await seen(w, (s) => s.waiting.length === 0);
    expect((await jobs(w)).json.ask).toBeUndefined();
  });

  it('PUT changes the slots; a bad value or a foreign key is 400', async () => {
    const w = await bootLoop();
    expect((await put(w, 'jobs.ceiling', { pct: 0, min: 3, max: 3 })).status).toBe(200);
    expect((await jobs(w)).json.slots).toBe(3);
    expect((await put(w, 'jobs.ceiling', { pct: 0, min: 0, max: 3 })).status).toBe(400);
    expect((await put(w, 'jobs.nothing', 1)).status).toBe(400);
    expect((await put(w, 'pickerLimit', 3)).status).toBe(400);
    expect((await put(w, 'toString', 3)).status).toBe(400);
    expect(w.store.getSetting('pickerLimit')).toBeUndefined();
    expect((await jobs(w)).json.slots).toBe(3);
  });
});
