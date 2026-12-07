// W32 W1: the scheduler's host seams in a real server: the save checks (saved key, model) and a run's delivery to a code mod.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeEngineFrom, redactEnvNames, startMods } from '../src/engines.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { readJobs, writeJobs, type Job } from '../src/mods/scheduler/jobs.js';
import { Redactor, setKey } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { FAKE_PROVIDER, repliesOf, until } from './helpers.js';
import { cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';

vi.setConfig({ testTimeout: 30_000 });
const KEY = 'sk-test-0123456789abcdef';
const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of closers.splice(0).reverse()) await f();
  delete (globalThis as { __toyDeliveries?: unknown }).__toyDeliveries;
  await cleanup();
});

const T0 = new Date(2026, 5, 10, 12, 0).getTime();
const body = (cwd: string, o: Record<string, unknown> = {}) => ({ name: 'probe', schedule: 'every 10m', prompt: 'hello', cwd, ...o });

async function boot(reply = 'REINS: done') {
  const dir = tmpDir();
  const cwd = tmpDir();
  const store = openStore(':memory:');
  const fake = await startFakeProvider();
  fake.push(...repliesOf({ text: reply }));
  const modDir = path.join(dir, 'mods', FAKE_PROVIDER);
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, 'mod.json'), JSON.stringify({
    reins: 1, id: FAKE_PROVIDER, kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: fake.url,
    auth: { style: 'header', header: 'x-api-key', keyEnv: ['FAKE_API_KEY'] }, defaultModel: 'fake-model', models: [{ id: 'fake-model', context: 200_000, maxOutput: 8_000 }],
  }));
  fs.cpSync(path.join(__dirname, 'fixtures', 'mods', 'toy-delivery'), path.join(dir, 'mods', 'toy-delivery'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'toy-delivery': hashFiles(readFolder(path.join(dir, 'mods', 'toy-delivery'), 'toy-delivery')) }));
  setKey(dir, FAKE_PROVIDER, KEY);
  store.grantConsent(FAKE_PROVIDER, new URL(fake.url).origin);
  store.putSetting('defaultProvider', FAKE_PROVIDER);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_OAUTH_TOKEN: '' };
  const mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => redactEnvNames(mods) });
  const clock = { t: T0, timers: [] as Array<{ ms: number; fn: () => unknown }> };
  const srv = await startServer({
    store, dir, mods, env, redactor, probe: async () => PROBE, makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, origin) => store.hasConsent(id, origin)), machine: idleMachine,
    schedulerClock: {
      now: () => clock.t,
      every: (ms, fn) => { const e = { ms, fn }; clock.timers.push(e); return () => { clock.timers = clock.timers.filter((x) => x !== e); }; },
    },
  });
  closers.push(async () => { await srv.close(); await mods.dispose(); await fake.close(); store.close(); });
  return { dir, cwd, srv, tick: async () => { await clock.timers.find((x) => x.ms === 30_000)!.fn(); }, jobs: () => readJobs(dir).jobs };
}

describe('the save checks reach a real server', () => {
  it('a job with an unknown model is refused with words, and a known one saves', async () => {
    const w = await boot();
    const bad = await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { model: 'no-such-model' }) });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("Not saved: Unknown model for this session's provider.");
    const level = await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { effort: 'no-such-level' }) });
    expect(level.json.error).toBe('Not saved: Unknown reasoning level.');
    const ghost = await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { provider: 'ghost' }) });
    expect(ghost.json.error).toBe('Not saved: That provider is not installed.');
    expect(w.jobs()).toEqual([]);
    expect((await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { model: 'fake-model' }) })).status).toBe(200);
  });

  it('a cap on a model with no price is refused', async () => {
    const w = await boot();
    const r = await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { capUsd: 1 }) });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('Not saved: This model has no price, so it cannot have a cap.');
  });

  it('a job with a saved key in its prompt is refused', async () => {
    const w = await boot();
    const r = await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { prompt: `use ${KEY} to log in` }) });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/key/i);
    expect(r.text).not.toContain(KEY);
    expect(w.jobs()).toEqual([]);
  });
});

describe('a run reaches a code delivery mod', () => {
  it('a due job hands its result to the toy mod, with a saved key hidden', async () => {
    const w = await boot(`all done, the key was ${KEY}`);
    const saved = await request(w.srv, 'POST', '/api/cron', { body: body(w.cwd, { deliver: ['toy-delivery:#general'] }) });
    expect(saved.status).toBe(200);
    const j = readJobs(w.dir).jobs;
    writeJobs(w.dir, j.map((x) => ({ ...x, nextAt: T0 } as Job)));
    await w.tick();
    await until(() => w.jobs()[0]!.runs[0]?.sessionId !== undefined, 5_000);
    const calls = () => (globalThis as { __toyDeliveries?: Array<{ job: { name: string }; run: { status: string; text: string }; target: string }> }).__toyDeliveries ?? [];
    for (let i = 0; i < 100 && !calls().length; i++) { await w.tick(); await new Promise((r) => setTimeout(r, 250)); }
    expect(calls()[0]).toMatchObject({ job: { name: 'probe' }, run: { status: 'done' }, target: '#general' });
    expect(calls()[0]!.run.text).toContain('all done');
    expect(calls()[0]!.run.text).not.toContain(KEY);
  });
});
