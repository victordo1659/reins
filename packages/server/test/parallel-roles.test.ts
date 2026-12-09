// W34 O3b (spec D8): a parallel task's role becomes the copy's model; the planner takes the plan role; the orchestrator role is the main chat's only.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { specFromTasks } from '../src/parallel-plain.js';
import { write } from './cli-fake.js';
import { until, type LoopTurn } from './helpers.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { loopTmp } from './loop-harness.js';

vi.setConfig({ testTimeout: 90_000 });
const bases: string[] = [];
afterEach(async () => {
  await cleanup();
  for (const d of bases.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* scratch */ } }
});

describe('specFromTasks with roles', () => {
  const on = { plan: { model: 'claude-sub:opus', effort: 'high' }, build: { model: 'claude-sub:sonnet' } } as Record<string, { model: string; effort?: string }>;
  const roleModel = (role: string | undefined) => on[role ?? 'build'];
  const t = (x: Record<string, unknown>) => ({ name: 'a', prompt: 'p', ...x });

  it('a task role becomes the copy\'s model and effort, and role and why stay on the task', () => {
    const s = specFromTasks([t({ role: 'plan', why: 'hard parser' })], { roleModel });
    expect(s.tasks[0]).toMatchObject({ model: 'claude-sub:opus', effort: 'high', role: 'plan', why: 'hard parser' });
  });
  it('no role takes the parallel default (build)', () => {
    expect(specFromTasks([t({})], { roleModel }).tasks[0]).toMatchObject({ model: 'claude-sub:sonnet' });
  });
  it('a task model wins over its role, and a task effort wins over the role effort', () => {
    expect(specFromTasks([t({ role: 'plan', model: 'mine' })], { roleModel }).tasks[0]).toMatchObject({ model: 'mine' });
    expect(specFromTasks([t({ role: 'plan', effort: 'low' })], { roleModel }).tasks[0]).toMatchObject({ model: 'claude-sub:opus', effort: 'low' });
  });
  it('an unmapped role, or no resolver, leaves the task as it was', () => {
    expect('model' in specFromTasks([t({ role: 'easy' })], { roleModel }).tasks[0]!).toBe(false);
    expect(specFromTasks([t({})], {}).tasks[0]).toEqual({ name: 'a', prompt: 'p', files: [] });
  });
});

const NODE = `"${process.execPath}"`;
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function repo() {
  const base = loopTmp('parallel-roles-');
  bases.push(base);
  const r = path.join(base, 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', r]);
  g(r, 'config', 'core.autocrlf', 'false');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t']]) g(r, 'config', k!, v!);
  fs.writeFileSync(path.join(r, 'chk.mjs'), 'import fs from "node:fs"; if (fs.existsSync("bad.txt") && fs.readFileSync("bad.txt", "utf8") === "bad") { console.log("red: bad.txt"); process.exitCode = 1; }');
  g(r, 'add', '-A');
  g(r, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { r, gate: `${NODE} chk.mjs` };
}

describe('the planner and the copies in a run', () => {
  const DONE = { text: 'REINS: done' };
  const when: LoopTurn[] = [
    { on: 'You are its planner', text: 'DIRECTION: write ok into bad.txt\nREASON: the check reads it\nREINS: done' },
    { ...DONE, on: 'Your earlier approach', tools: [write('bad.txt', 'ok')] },
    { ...DONE, on: 'Write bad into bad.txt', tools: [write('bad.txt', 'bad')] },
  ];
  async function run(map: Record<string, unknown>) {
    const w = await bootLoop([...when, DONE, DONE, DONE, DONE], { models: ['fake-model', 'fake-plan'] });
    w.store.putSetting('jobs.ceiling', { pct: 0, min: 3, max: 3 });
    w.store.putSetting('jobs.fixTries', 0);
    w.store.putSetting('jobs.redirects', 1);
    w.store.putSetting('roles.map', map);
    const R = repo();
    const spec = { title: 'T', gate: R.gate, approve: 'fence', tasks: [{ name: 'A', prompt: 'Write bad into bad.txt', files: [] }] };
    const r = await w.api('POST', '/api/parallel/start', { body: { cwd: R.r, spec } });
    expect(r.status).toBe(200);
    const row = () => w.store.listParallel().find((x) => x.id === r.json.id)!;
    await until(() => row().job?.fix?.A?.planner !== undefined, 60_000);
    const model = (sid: string) => w.store.getSession(sid)!.model;
    const notes = w.store.readLog(row().job!.fix!.A!.planner!).filter((x) => x.type === 'note').map((x) => (x.data as { text: string }).text);
    return { task: model(row().tasks.find((t) => t.name === 'A')!.sessionId), planner: model(row().job!.fix!.A!.planner!), notes };
  }

  it('the planner takes the plan role; the copy keeps today\'s default (the orchestrator role is not the copy\'s)', async () => {
    const m = await run({ plan: { provider: 'fake', model: 'fake-plan' }, orchestrator: { provider: 'fake', model: 'fake-plan' } });
    expect(m).toMatchObject({ task: 'fake-model', planner: 'fake-plan' });
  });
  it('a plan role that cannot be used says so in the planner chat and the planner has the task\'s model', async () => {
    const m = await run({ plan: { provider: 'ghost', model: 'x' } });
    expect(m.planner).toBe('fake-model');
    expect(m.notes.filter((n) => n.startsWith('Role plan'))).toHaveLength(1);
  });
  it('an empty map: the planner has the task\'s model', async () => {
    expect(await run({})).toMatchObject({ task: 'fake-model', planner: 'fake-model' });
  });
});
