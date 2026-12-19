// W43 T2: a provider carries its wire. `protocol` is no kind: a provider mod with `main` and no `models` is a wire; a provider with `models`
// names its wire in `protocol` (or has its own `main`). Wires load first, are never offered as model providers, and old files still load.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keyEnvNames, makeEngineFrom, providerViews, startMods } from '../src/engines.js';
import { importPreview, type ModEnv } from '../src/mods/actions.js';
import { kindIds } from '../src/mods/kinds.js';
import { loadMods } from '../src/mods/loader.js';
import { Redactor, readSecrets } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { PROBE } from './http-helpers.js';
import { tempHome } from './mods-harness.js';

const rm = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } };
const WIRES = ['anthropic-messages', 'openai-chat', 'openai-responses'];
const CODE = { 'index.mjs': "export default function activate(api) { api.registerProtocol({ id: 'acme-wire', wire: {} }); }\n" };
const wire = (extra: object = {}) => ({ reins: 1, id: 'acme-wire', kind: 'protocol', version: '1.0.0', label: 'Acme wire', main: 'index.mjs', ...extra });
const prov = (id: string, over: Record<string, unknown> = {}) => ({
  reins: 1, id, kind: 'provider', version: '1.0.0', label: id, protocol: 'openai-chat', baseUrl: `https://api.${id}.test/v1`,
  auth: { style: 'none', keyEnv: [] }, defaultModel: 'm', models: [{ id: 'm' }], ...over,
});

interface World { root: string; dir: string; mods: Mods; store: Store; srv: Server; call: (url: string) => Promise<{ json: any }>; env: () => ModEnv }
const worlds: World[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const w of worlds.splice(0)) { await w.srv.close(); w.store.close(); w.mods.dispose(); rm(w.root); }
});
async function boot(prep?: (modsDir: string) => void): Promise<World> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-w43p-')));
  const dir = path.join(root, '.reins');
  fs.mkdirSync(dir, { recursive: true });
  prep?.(path.join(dir, 'mods'));
  const mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store = openStore(':memory:');
  const srv = await startServer({
    store, dir, mods, env: {}, catalogDir: path.join(root, 'no-catalog'), redactor, send, consent: () => undefined, probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }),
  });
  const call = (url: string) => new Promise<{ json: any }>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: url, agent: false, headers: { authorization: `Bearer ${srv.token}` } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (text += d));
      res.on('end', () => resolve({ json: JSON.parse(text) }));
    }).on('error', reject);
  });
  const w: World = {
    root, dir, mods, store, srv, call,
    env: () => ({ home: dir, catalogDir: path.join(root, 'no-catalog'), mods, consent: { has: () => false, grant: () => {}, revoke: () => {} }, send: async () => new Response(''), env: {}, redact: (t: string) => t, holdsSecret: () => false }),
  };
  worlds.push(w);
  return w;
}

describe('the bundled wires', () => {
  it('kindIds has no protocol', () => expect(kindIds()).not.toContain('protocol'));

  it('the three load as provider, register protocol-impl, and have no problem; claude-sub and chatgpt-sub load too', async () => {
    const w = await boot();
    for (const id of WIRES) {
      expect(w.mods.mods.find((m) => m.id === id), id).toMatchObject({ kind: 'provider', source: 'bundled', problems: [] });
      expect(w.mods.registry.get<{ wire: unknown }>('protocol-impl', id)?.wire, id).toBeDefined();
    }
    for (const id of ['claude-sub', 'chatgpt-sub']) expect(w.mods.mods.find((m) => m.id === id), id).toMatchObject({ kind: 'provider', problems: [] });
  });

  it('no wire is a model provider: not in the picker list, not in /api/state', async () => {
    const w = await boot();
    const ids = providerViews(w.mods).map((p) => p.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of WIRES) expect(ids).not.toContain(id);
    const served = (await w.call('/api/state')).json.providers.map((p: { id: string }) => p.id);
    expect(served).toEqual(ids);
  });

  it('/api/mods still lists a wire as a provider row, with its manifest so the app can tell it is a wire', async () => {
    const w = await boot();
    const row = (await w.call('/api/mods')).json.mods.find((m: { id: string }) => m.id === 'openai-chat');
    expect(row).toMatchObject({ kind: 'provider' });
    expect(row.manifest.main).toBeDefined();
    expect(row.manifest.models).toBeUndefined();
  });
});

describe('a provider and its wire', () => {
  it('a user provider naming a wire that is not installed says so', async () => {
    const w = await boot((m) => { fs.mkdirSync(path.join(m, 'p'), { recursive: true }); fs.writeFileSync(path.join(m, 'p', 'mod.json'), JSON.stringify(prov('p', { protocol: 'nowhere' }))); });
    expect(w.mods.mods.find((m) => m.id === 'p')!.problems.join(' ')).toMatch(/`protocol` is `nowhere`, which is not installed/);
  });

  it('a name that is a provider with models is no wire', async () => {
    const w = await boot((m) => { fs.mkdirSync(path.join(m, 'q'), { recursive: true }); fs.writeFileSync(path.join(m, 'q', 'mod.json'), JSON.stringify(prov('q', { protocol: 'claude-sub' }))); });
    expect(w.mods.mods.find((m) => m.id === 'q')!.problems.join(' ')).toMatch(/not installed/);
  });

  it('a provider with an address but no models still says so', async () => {
    const w = await boot((m) => { fs.mkdirSync(path.join(m, 'e'), { recursive: true }); fs.writeFileSync(path.join(m, 'e', 'mod.json'), JSON.stringify(prov('e', { models: undefined }))); });
    expect(w.mods.mods.find((m) => m.id === 'e')!.problems.join(' ')).toMatch(/`models` must be a list/);
  });

  it('a provider with its own main and no protocol is its own wire', async () => {
    const h = tempHome();
    try {
      h.writeMod('own', prov('own', { protocol: undefined, main: 'index.mjs' }), { 'index.mjs': CODE['index.mjs'].replace('acme-wire', 'own') });
      const { mods, registry } = await loadMods({ bundledDir: path.join(h.home, 'none'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
      expect(mods.find((m) => m.id === 'own')).toMatchObject({ kind: 'provider', problems: [] });
      expect((registry.get<{ manifest: { protocol: string } }>('provider', 'own'))?.manifest.protocol).toBe('own');
    } finally { h.cleanup(); }
  });

  it('rank: a wire loads before the provider that names it, whatever the folder order', async () => {
    const h = tempHome();
    try {
      h.writeMod('a-user', prov('a-user', { protocol: 'acme-wire' }));
      h.writeMod('acme-wire', wire({ kind: 'provider' }), CODE);
      const { mods } = await loadMods({ bundledDir: path.join(h.home, 'none'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
      expect(mods.find((m) => m.id === 'a-user')!.problems).toEqual([]);
    } finally { h.cleanup(); }
  });
});

describe('an old `protocol` wire still works', () => {
  const load = (h: ReturnType<typeof tempHome>, trusted: (id: string, hash: string) => boolean = () => false) =>
    loadMods({ bundledDir: path.join(h.home, 'none'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted, env: {} });

  it('an old user folder loads as a provider with no problem', async () => {
    const h = tempHome();
    try {
      h.writeMod('acme-wire', wire(), CODE);
      const { mods } = await load(h);
      const m = mods.find((x) => x.id === 'acme-wire')!;
      expect(m.kind).toBe('provider');
      expect(m.problems.every((p) => /needs trust/.test(p))).toBe(true); // the code waits for a yes; nothing else is wrong
    } finally { h.cleanup(); }
  });

  it('an old export envelope (`reinsMod: 1`) previews with no problem', async () => {
    const w = await boot();
    const r = importPreview(w.env(), { reinsMod: 1, files: { 'mod.json': JSON.stringify(wire()), ...CODE } });
    expect(r.status).toBe(200);
    expect((r.body as any).ok).toBe(true);
    expect((r.body as any).summary).toMatchObject({ id: 'acme-wire', hasCode: true });
  });

  it('a folder trusted under its hash before stays trusted', async () => {
    const h = tempHome();
    try {
      h.writeMod('acme-wire', wire(), CODE);
      const hash = (await load(h)).mods.find((m) => m.id === 'acme-wire')!.hash!;
      const { mods, registry } = await load(h, (id, got) => id === 'acme-wire' && got === hash);
      expect(mods.find((m) => m.id === 'acme-wire')).toMatchObject({ kind: 'provider', trusted: true, problems: [] });
      expect(registry.has('protocol-impl', 'acme-wire')).toBe(true);
    } finally { h.cleanup(); }
  });
});
