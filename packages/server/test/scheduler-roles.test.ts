// W34 O3b (spec D8): a scheduled job may name a role (an agent may set it, unlike model); its chat opens on job model > job role > the jobs default > today.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeEngineFrom, startMods } from '../src/engines.js';
import { checkJob, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';
import { cronTools } from '../src/mods/scheduler/tool.js';
import { setKey } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { cleanupAll } from './cli-fake.js';
import { FAKE_PROVIDER } from './helpers.js';
import { cleanup, idleMachine, PROBE, tmpDir } from './http-helpers.js';

vi.setConfig({ testTimeout: 30_000 });
const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of closers.splice(0).reverse()) await f();
  await cleanupAll();
  await cleanup();
});

const base = { name: 'n', schedule: 'every 1h', prompt: 'p', cwd: process.platform === 'win32' ? 'C:\\proj' : '/proj' };
const o = { has: () => false, capMax: 0 };

describe('a job with a role', () => {
  it('an agent-made job with role is accepted and keeps it', () => {
    const r = checkJob({ ...base, by: 'agent', role: 'plan' }, o);
    expect('job' in r && r.job.role).toBe('plan');
  });
  it('an agent-made job with model is still refused', () => {
    expect(checkJob({ ...base, by: 'agent', model: 'x' }, o)).toEqual({ error: 'Not saved: a job made by the agent cannot set model.' });
  });
  it('a role that is not an id is refused', () => {
    expect('error' in checkJob({ ...base, role: 'Plan it' }, o)).toBe(true);
    expect('error' in checkJob({ ...base, role: 5 }, o)).toBe(true);
  });
  it('a job with no role has none', () => {
    const r = checkJob({ ...base }, o);
    expect('job' in r && 'role' in r.job).toBe(false);
  });
  it('reins_cron passes role to the scheduler', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const [tool] = cronTools(async (req) => { seen.push(req.body); return { status: 200, body: { jobs: [] } }; });
    expect((tool!.spec.schema as { properties: Record<string, unknown> }).properties.role).toBeDefined();
    await tool!.run({ action: 'create', name: 'n', schedule: 'every 1h', prompt: 'p', role: 'easy' }, { cwd: base.cwd, sessionId: 's' } as never);
    expect(seen.at(-1)).toMatchObject({ role: 'easy' });
  });
});

const T0 = new Date(2026, 5, 10, 12, 0).getTime();
/** A real server with two models on one fake provider and the scheduler's clock in the test's hands. */
async function boot(map: Record<string, unknown>) {
  const dir = tmpDir();
  const cwd = tmpDir();
  const store = openStore(':memory:');
  const fake = await startFakeProvider();
  const modDir = path.join(dir, 'mods', FAKE_PROVIDER);
  fs.mkdirSync(modDir, { recursive: true });
  const price = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.25 };
  fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
    reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
    auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] }, defaultModel: 'fake-model',
    models: ['fake-model', 'fake-big', 'fake-easy'].map((id) => ({ id, context: 200_000, maxOutput: 8_000, price })),
  }));
  setKey(dir, FAKE_PROVIDER, 'sk-test-0123456789abcdef');
  store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
  store.putSetting('defaultProvider', FAKE_PROVIDER);
  store.putSetting('roles.map', map);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_OAUTH_TOKEN: '' };
  const mods = await startMods({ dir, env: {} });
  const clock = { timers: [] as Array<{ ms: number; fn: () => unknown }> };
  const srv = await startServer({
    store, dir, mods, env, probe: async () => PROBE, makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, origin) => store.hasConsent(id, origin)), machine: idleMachine,
    schedulerClock: { now: () => T0, every: (ms, fn) => { const e = { ms, fn }; clock.timers.push(e); return () => undefined; } },
  });
  closers.push(async () => { await srv.close(); await mods.dispose(); await fake.close(); store.close(); });
  return {
    dir, cwd, store,
    /** One job, fired once; the model of the chat it made. */
    async modelOf(o: Partial<Job>): Promise<string | undefined> {
      writeJobs(dir, [{ id: 'j1', name: 'probe', schedule: 'every 10m', prompt: 'hello', cwd, deliver: [], paused: false, by: 'user', nextAt: T0, runs: [], ...o }]);
      await clock.timers.find((x) => x.ms === 30_000)!.fn();
      return store.listSessions().find((s) => s.title === 'Scheduled: probe')?.model;
    },
  };
}

describe('a scheduled chat on a role', () => {
  const map = { orchestrator: { provider: 'fake', model: 'fake-big' }, easy: { provider: 'fake', model: 'fake-easy' } };
  it('the job role wins over the jobs default; the job model wins over the role', async () => {
    expect(await (await boot(map)).modelOf({ role: 'easy' })).toBe('fake-easy');
    expect(await (await boot(map)).modelOf({ role: 'easy', model: 'fake-model' })).toBe('fake-model');
  });
  it('a job with no role opens on the jobs default role (orchestrator)', async () => {
    expect(await (await boot(map)).modelOf({})).toBe('fake-big');
  });
  it('an empty map is today: the provider default', async () => {
    expect(await (await boot({})).modelOf({ role: 'easy' })).toBe('fake-model');
  });
  it('a job role that cannot be used says so in the job chat', async () => {
    const b = await boot({ easy: { provider: 'ghost', model: 'x' } });
    expect(await b.modelOf({ role: 'easy' })).toBe('fake-model');
    const id = b.store.listSessions().find((s) => s.title === 'Scheduled: probe')!.id;
    expect(b.store.readLog(id).filter((r) => r.type === 'note' && String((r.data as { text: string }).text).startsWith('Role easy'))).toHaveLength(1);
  });

  it('a role that cannot be used says so once in the chat it made', async () => {
    const b = await boot({ orchestrator: { provider: 'ghost', model: 'x' } });
    expect(await b.modelOf({})).toBe('fake-model');
    const id = b.store.listSessions().find((s) => s.title === 'Scheduled: probe')!.id;
    const notes = b.store.readLog(id).filter((r) => r.type === 'note').map((r) => (r.data as { text: string }).text);
    expect(notes.filter((n) => n.startsWith('Role orchestrator'))).toHaveLength(1);
  });
});
