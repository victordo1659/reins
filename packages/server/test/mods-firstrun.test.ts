// Milestone P, Task 24 (spec 7.3): the first-run marker. `POST /api/mods/first-run/done` (Start or Not now of the welcome)
// and the list that asks no local program (W22: the `local` probe is gone). A real server over HTTP on a temp Reins folder, a temp catalog,
// the fake provider server. No network, no key.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor, readSecrets } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { PROBE } from './http-helpers.js';

const rm = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } };

const prov = (id: string, over: Record<string, unknown> = {}) => ({
  reins: 1, id, kind: 'provider', version: '1.0.0', label: id.toUpperCase(), description: `The ${id} test provider`, protocol: 'openai-chat',
  baseUrl: `https://api.${id}.test/v1`, auth: { style: 'bearer', keyEnv: [`${id.toUpperCase()}_API_KEY`] },
  defaultModel: `${id}-m`, models: [{ id: `${id}-m`, label: 'M', price: { input: 1, output: 2 } }], untested: true, ...over,
});
const keyless = (id: string, baseUrl: string, over: Record<string, unknown> = {}) => prov(id, { baseUrl, auth: { style: 'none', keyEnv: [] }, price: { input: 0, output: 0 }, ...over });

interface World {
  root: string; dir: string; mods: Mods; store: Store; srv: Server;
  call: (method: string, url: string, o?: { body?: unknown; auth?: boolean; headers?: Record<string, string> }) => Promise<{ status: number; json: any }>;
  list: () => Promise<{ firstRun: boolean; chooser: Array<{ id: string }> }>;
}
const worlds: World[] = [];
const closers: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const f of closers.splice(0).reverse()) await f();
  for (const w of worlds.splice(0)) {
    await w.srv.close();
    w.store.close();
    w.mods.dispose();
    rm(w.root);
  }
});

async function boot(catalog: Record<string, unknown>, o: { prep?: (dir: string) => void } = {}): Promise<World> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-firstrun-')));
  // `~` is the temp folder, so the Browse list holds no skill of this machine's other apps.
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('HOME', root);
  const dir = path.join(root, '.reins');
  const catalogDir = path.join(root, 'catalog');
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, m] of Object.entries(catalog)) {
    fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
    fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), JSON.stringify(m, null, 2));
  }
  o.prep?.(dir);
  const mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store = openStore(':memory:');
  const srv = await startServer({
    store, dir, mods, env: {}, catalogDir, redactor, send, consent: () => undefined, probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }),
  });
  const call: World['call'] = (method, url, c = {}) => new Promise((resolve, reject) => {
    const payload = c.body !== undefined ? JSON.stringify(c.body) : undefined;
    const req = http.request({
      host: '127.0.0.1', port: srv.port, path: url, method, agent: false,
      headers: {
        ...(c.auth === false ? {} : { authorization: `Bearer ${srv.token}` }),
        ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}),
        ...(c.headers ?? {}),
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (text += d));
      res.on('end', () => {
        let json: unknown;
        try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
  const w: World = { root, dir, mods, store, srv, call, list: async () => (await call('GET', '/api/mods')).json };
  worlds.push(w);
  return w;
}

/** A fetch that records the address of every call and then does the real thing. */
function spyFetch(): string[] {
  const real = globalThis.fetch;
  const seen: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    seen.push(String(input instanceof Request ? input.url : input));
    return real(input, init);
  });
  return seen;
}

describe('POST /api/mods/first-run/done', () => {
  it('writes the marker and makes the empty mods folder; the list then says it is not the first run; it can be repeated', async () => {
    const w = await boot({ alpha: prov('alpha') });
    expect(fs.existsSync(path.join(w.dir, 'mods'))).toBe(false);
    expect((await w.list()).firstRun).toBe(true);
    for (let i = 0; i < 2; i++) {
      const r = await w.call('POST', '/api/mods/first-run/done');
      expect([r.status, r.json]).toEqual([200, { ok: true }]);
    }
    expect(fs.readdirSync(path.join(w.dir, 'mods'))).toEqual([]);
    expect(fs.readFileSync(path.join(w.dir, 'first-run-done'), 'utf8')).toBe('');
    expect((await w.list()).firstRun).toBe(false);
    // nothing was installed, no secret was made, no temp name was left
    expect((await w.list()).chooser.map((c) => c.id)).toEqual(['alpha']);
    expect(fs.existsSync(path.join(w.dir, 'secrets.json'))).toBe(false);
    expect(fs.readdirSync(w.dir).filter((n) => n.startsWith('.mod-'))).toEqual([]);
  });

  it('needs the token, the Host and the Origin like every /api route, and answers 404 to GET', async () => {
    const w = await boot({});
    expect((await w.call('POST', '/api/mods/first-run/done', { auth: false })).status).toBe(401);
    expect((await w.call('POST', '/api/mods/first-run/done', { headers: { origin: 'http://evil.test' } })).status).toBe(403);
    expect((await w.call('POST', '/api/mods/first-run/done', { headers: { host: 'evil.test' } })).status).toBe(403);
    expect((await w.call('GET', '/api/mods/first-run/done')).status).toBe(404);
    expect(fs.existsSync(path.join(w.dir, 'first-run-done'))).toBe(false);
  });

  it('an install does not write the marker, whatever it put in', async () => {
    const w = await boot({ alpha: prov('alpha') });
    const no = await w.call('POST', '/api/mods/install', { body: { ids: ['nope'] } });
    expect(no.json.results).toEqual([{ id: 'nope', ok: false, error: 'is not in the catalog.' }]);
    expect((await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } })).json.results).toEqual([{ id: 'alpha', ok: true }]);
    expect(fs.existsSync(path.join(w.dir, 'first-run-done'))).toBe(false);
    expect((await w.list()).firstRun).toBe(true);
  });

  it('firstRun is the marker alone: true on a fresh home that has a provider ready, false once the marker is written', async () => {
    const fake = await startFakeProvider();
    closers.push(() => fake.close());
    const w = await boot({}, { prep: (dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'up'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'up', 'mod.json'), JSON.stringify(keyless('up', `${fake.url}/v1`)));
    } });
    const state = (await w.call('GET', '/api/state')).json as { providers: Array<{ id: string }> };
    expect(state.providers.map((p) => p.id)).toContain('up');
    expect((await w.list()).firstRun).toBe(true);
    const lists = vi.spyOn(fsp, 'readdir');
    expect((await w.call('GET', '/api/mods/first-run')).json).toEqual({ firstRun: true });   // what the app asks when it opens
    expect(lists).not.toHaveBeenCalled();   // W63: it reads no skill folder
    await w.call('POST', '/api/mods/first-run/done');
    expect((await w.call('GET', '/api/mods/first-run')).json).toEqual({ firstRun: false });
    expect((await w.list()).firstRun).toBe(false);
  });
});

describe('the list asks no local program', () => {
  it('a keyless catalog entry on a local address is listed with no `local` flag, and the list sends it no request', async () => {
    const fake = await startFakeProvider();
    closers.push(() => fake.close());
    const seen = spyFetch();
    const w = await boot({ up: keyless('up', `${fake.url}/v1`) });
    const l = await w.list();
    expect(l.chooser.map((c) => c.id)).toEqual(['up']);
    expect(l.chooser[0]).not.toHaveProperty('local');
    expect((await w.call('GET', '/api/mods?local=1')).json.chooser[0]).not.toHaveProperty('local');
    expect(seen.filter((u) => u.startsWith(fake.url))).toEqual([]);
    expect(fake.requests).toEqual([]);
  });
});
