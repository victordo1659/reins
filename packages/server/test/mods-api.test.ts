// Milestone P, Task 20 (spec 7.1, 7.3 to 7.5, 8.1): the settings API for provider mods. A real server over HTTP on a temp Reins folder,
// the real loader (bundled mods included), a temp catalog, a fake provider server. No network, no real key.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { kindsInOrder } from '../src/mods/kinds.js';
import { CODE_PROMPT, addHook, addMcp, importPreview, installMods, listMods, removeMod, type ModEnv } from '../src/mods/actions.js';
import { Redactor, readSecrets, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { startFakeProvider } from './fake-provider.js';
import { until } from './helpers.js';
import { PROBE } from './http-helpers.js';

const KEY = 'sk-test-0123456789abcdef';
const rm = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } };

const prov = (id: string, over: Record<string, unknown> = {}) => ({
  reins: 1, id, kind: 'provider', version: '1.0.0', label: id.toUpperCase(), description: `The ${id} test provider`, protocol: 'openai-chat',
  baseUrl: `https://api.${id}.test/v1`, auth: { style: 'bearer', keyEnv: [`${id.toUpperCase()}_API_KEY`] },
  defaultModel: `${id}-m`, models: [{ id: `${id}-m`, label: 'M', price: { input: 1, output: 2 } }], untested: true, ...over,
});
const CATALOG: Record<string, unknown> = {
  alpha: prov('alpha'),
  beta: prov('beta', { baseUrl: 'http://localhost:9/v1', auth: { style: 'none', keyEnv: [] }, price: { input: 0, output: 0 } }),
  'claude-sub': prov('claude-sub'),
  badcat: prov('badcat', { protocol: undefined }),
};

interface World {
  root: string; dir: string; catalogDir: string; mods: Mods; store: Store; srv: Server; proj: string;
  call: (method: string, url: string, o?: { body?: unknown; raw?: string; auth?: boolean; headers?: Record<string, string> }) => Promise<{ status: number; json: any; text: string }>;
  state: () => Promise<{ providers: Array<{ id: string; label: string; defaultModel: string }>; sessions: Array<{ id: string; provider: { status: string }; engine: string }>; engines: Array<{ id: string }> }>;
  list: () => Promise<{ mods: Array<{ id: string; kind: string; label: string; version: string; enabled: boolean; installed: boolean; bundled: boolean; source: string; problems: string[] }>; firstRun: boolean; chooser: Array<{ id: string; requires: string[]; installed: boolean }>; problems: string[]; kinds: Array<{ id: string; label: string }> }>;
  modFile: (id: string) => string;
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

async function boot(o: { catalog?: boolean; prep?: (dir: string) => void; bundledDir?: string } = {}): Promise<World> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-modsapi-')));
  // `~` is the temp folder, so the skill folders of other apps (Browse) are the test's own, never this machine's.
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('HOME', root);
  const dir = path.join(root, '.reins');
  const catalogDir = path.join(root, 'catalog');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(proj);
  if (o.catalog !== false) {
    for (const [id, m] of Object.entries(CATALOG)) {
      fs.mkdirSync(path.join(catalogDir, id), { recursive: true });
      fs.writeFileSync(path.join(catalogDir, id, 'mod.json'), JSON.stringify(m, null, 2));
    }
    fs.mkdirSync(path.join(catalogDir, 'Not A Mod'));
  }
  o.prep?.(dir);
  const mods = await startMods({ dir, env: {}, ...(o.bundledDir ? { bundledDir: o.bundledDir } : {}) });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store = openStore(':memory:');
  const srv = await startServer({
    store, dir, mods, env: { USERPROFILE: root, HOME: root }, catalogDir, redactor, send, consent: () => undefined, probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }),
  });
  const call: World['call'] = (method, url, c = {}) => new Promise((resolve, reject) => {
    const payload = c.raw ?? (c.body !== undefined ? JSON.stringify(c.body) : undefined);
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
        resolve({ status: res.statusCode ?? 0, json, text });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
  const w: World = {
    root, dir, catalogDir, mods, store, srv, proj, call,
    state: async () => (await call('GET', '/api/state')).json,
    list: async () => (await call('GET', '/api/mods')).json,
    modFile: (id) => path.join(dir, 'mods', id, 'mod.json'),
  };
  worlds.push(w);
  return w;
}

const read = (f: string) => fs.readFileSync(f);
const ids = (w: { mods: Array<{ id: string }> }) => w.mods.map((m) => m.id);
const BAD_ID_WORDS = 'That is not a valid mod id.';
/** The provider ids the state serves; as served. */
const providerIds = async (w: World) => (await w.state()).providers.map((p) => p.id);

describe('GET /api/mods', () => {
  it('lists the mods with their fields, the first-run flag and the chooser', async () => {
    const w = await boot();
    const r = await w.call('GET', '/api/mods');
    expect(r.status).toBe(200);
    const cc = r.json.mods.find((m: { id: string }) => m.id === 'claude-sub');
    expect(cc).toMatchObject({ id: 'claude-sub', kind: 'provider', label: 'Claude', enabled: true, installed: true, bundled: true, source: 'bundled', problems: [], requires: ['anthropic-messages'], description: expect.stringMatching(/\S/), icon: expect.any(String), manifest: expect.objectContaining({ id: 'claude-sub' }) });
    expect(r.json.mods.find((m: { id: string }) => m.id === 'openai-chat')).toMatchObject({ installed: true, requires: [] });
    expect(ids(r.json)).toEqual(expect.arrayContaining(['claude-sub', 'openai-chat', 'anthropic-messages']));
    expect(r.json.firstRun).toBe(true);
    expect(r.json.problems).toEqual([]);
    // the chooser: installable providers that are not installed; never the built-in one, an invalid entry, or a folder that is not an id
    expect(r.json.chooser.map((c: { id: string }) => c.id)).toEqual(['alpha', 'beta']);
    expect(r.json.chooser[0]).toEqual({ id: 'alpha', label: 'ALPHA', kind: 'provider', version: '1.0.0', description: 'The alpha test provider', requires: ['openai-chat'], protocol: 'openai-chat', host: 'api.alpha.test', keyEnv: ['ALPHA_API_KEY'], untested: true, installed: false, source: 'catalog' });
    expect(r.json).not.toHaveProperty('pack');
  });

  it('kinds lists every registered kind with a plain label', async () => {
    const w = await boot();
    const { kinds } = await w.list();
    expect(kinds.map((k) => k.id)).toEqual([...kindsInOrder().map((k) => k.id), 'skill']);
    for (const k of kinds) {
      expect(typeof k.label).toBe('string');
      expect(k.label).not.toBe('');
      expect(k.label).toBe(k.label.trim());
    }
  });

  it('provider rows carry their manifest (names only), and the list holds no key value', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha', 'beta'] } });
    expect((await w.call('PUT', '/api/mods/alpha/key', { body: { key: KEY } })).status).toBe(200);
    const r = await w.call('GET', '/api/mods');
    const alpha = r.json.mods.find((m: { id: string }) => m.id === 'alpha');
    expect(alpha.manifest).toMatchObject({ id: 'alpha', protocol: 'openai-chat', untested: true, auth: { style: 'bearer', keyEnv: ['ALPHA_API_KEY'] } });
    expect(alpha.manifest.models).toHaveLength(1);
    expect(alpha.key).toEqual({ state: 'set', source: 'Reins' });
    expect(r.json.mods.find((m: { id: string }) => m.id === 'beta').manifest.auth).toEqual({ style: 'none', keyEnv: [] });
    expect(r.json.mods.find((m: { kind: string }) => m.kind !== 'provider')).not.toHaveProperty('manifest');
    expect(r.text).not.toContain(KEY);
  });

  it('the first-run flag is the marker: true on a fresh home, false after first-run/done; installing a provider does not write it', async () => {
    const a = await boot();
    expect((await a.list()).firstRun).toBe(true);
    fs.writeFileSync(path.join(a.dir, 'first-run-done'), '');
    expect((await a.list()).firstRun).toBe(false);
    const b = await boot();
    await b.call('POST', '/api/mods/install', { body: { ids: ['beta'] } });
    expect((await b.list()).firstRun).toBe(true);
    expect((await b.call('POST', '/api/mods/first-run/done')).status).toBe(200);
    expect((await b.list()).firstRun).toBe(false);
    // a home that was only ever given a folder is still first run
    const c = await boot({ prep: (dir) => fs.mkdirSync(path.join(dir, 'mods')) });
    expect((await c.list()).firstRun).toBe(true);
  });

  it('shows a broken user mod and its problem, and the rest still works', async () => {
    const w = await boot({ prep: (dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'broken'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'broken', 'mod.json'), '{ "reins": 1, ');
    } });
    const l = await w.list();
    const broken = l.mods.find((m) => m.id === 'broken')!;
    expect(broken.problems.join(' ')).toMatch(/not valid JSON/);
    expect(l.mods.find((m) => m.id === 'claude-sub')!.problems).toEqual([]);
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub']);
  });

  it('answers 404 for a path it does not have, and needs the token, the Host and the Origin like every /api route', async () => {
    const w = await boot();
    expect((await w.call('GET', '/api/mods/alpha')).status).toBe(404);
    for (const [method, url] of [['GET', '/api/mods'], ['POST', '/api/mods/install'], ['POST', '/api/mods/custom'], ['PUT', '/api/mods/alpha'], ['DELETE', '/api/mods/alpha'], ['POST', '/api/mods/alpha/reinstall']]) {
      const r = await w.call(method!, url!, { auth: false, body: {} });
      expect([method, url, r.status]).toEqual([method, url, 401]);
    }
    expect((await w.call('GET', '/api/mods', { headers: { origin: 'http://evil.test' } })).status).toBe(403);
    expect((await w.call('GET', '/api/mods', { headers: { host: 'evil.test' } })).status).toBe(403);
  });
});

describe('POST /api/mods/install', () => {
  it('copies the named catalog providers; the next state and list show them', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/install', { body: { ids: ['alpha', 'beta'] } });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, results: [{ id: 'alpha', ok: true }, { id: 'beta', ok: true }], reloaded: true });
    expect(read(w.modFile('alpha'))).toEqual(read(path.join(w.catalogDir, 'alpha', 'mod.json')));
    const l = await w.list();
    expect(l.mods.find((m) => m.id === 'alpha')).toMatchObject({ source: 'installed', bundled: false, enabled: true, label: 'ALPHA', problems: [] });
    expect(l.chooser).toEqual([]);
    expect(await providerIds(w)).toEqual(['alpha', 'beta', 'chatgpt-sub', 'claude-sub']);
  });

  it('works per id: an unknown, invalid, built-in or installed id fails with words and the others still install', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    const r = await w.call('POST', '/api/mods/install', { body: { ids: ['alpha', 'nope', 'badcat', '../x', 'claude-sub', 'beta'] } });
    expect(r.status).toBe(200);
    expect(r.json.results).toEqual([
      { id: 'alpha', ok: false, error: 'is already installed.' },
      { id: 'nope', ok: false, error: 'is not in the catalog.' },
      { id: 'badcat', ok: false, error: '`badcat`: `protocol` is missing.' },
      { id: '../x', ok: false, error: '"../x" is not a valid mod id.' },
      { id: 'claude-sub', ok: false, error: 'is already installed.' },
      { id: 'beta', ok: true },
    ]);
    // all or nothing per id: the failed ones left no folder and no temp name behind
    expect(fs.readdirSync(path.join(w.dir, 'mods')).sort()).toEqual(['alpha', 'beta']);
    expect(fs.readdirSync(w.dir).filter((n) => n.startsWith('.mod-'))).toEqual([]);
    expect(fs.existsSync(path.join(w.root, 'x'))).toBe(false);
  });

  it('refuses a bad body with words, and a catalog-less copy still adds a removed mod', async () => {
    const w = await boot();
    for (const body of [{}, { ids: 'alpha' }, { ids: [] }, { ids: [1] }]) {
      const r = await w.call('POST', '/api/mods/install', { body });
      expect([r.status, r.json.error]).toEqual([400, 'ids must be a list of mod ids.']);
    }
    const none = await boot({ catalog: false });
    const r = await none.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    expect([r.status, r.json.results]).toEqual([200, [{ id: 'alpha', ok: false, error: 'is not in the catalog.' }]]);
    expect((await none.call('GET', '/api/mods')).status).toBe(200);
    expect((await none.list()).chooser).toEqual([]);
  });
});

describe('POST /api/mods/custom', () => {
  const body = (over: Record<string, unknown> = {}) => ({
    id: 'mine', label: 'Mine', baseUrl: 'http://127.0.0.1:9/v1', protocol: 'openai-chat', defaultModel: 'm1',
    auth: { style: 'bearer', keyEnv: 'MINE_API_KEY' }, ...over,
  });

  it('builds, validates and writes the manifest, and the next state shows it', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/custom', { body: body({ price: { input: 0, output: 0 }, models: [{ id: 'm1', context: 8192 }] }) });
    expect([r.status, r.json]).toEqual([200, { ok: true, id: 'mine', reloaded: true }]);
    expect(JSON.parse(read(w.modFile('mine')).toString())).toEqual({
      reins: 1, id: 'mine', kind: 'provider', version: '1.0.0', label: 'Mine', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1',
      defaultModel: 'm1', price: { input: 0, output: 0 }, auth: { style: 'bearer', keyEnv: ['MINE_API_KEY'] }, models: [{ id: 'm1', context: 8192 }],
    });
    expect((await w.list()).mods.find((m) => m.id === 'mine')).toMatchObject({ source: 'custom', enabled: true, problems: [] });
    expect((await w.state()).providers.find((p) => p.id === 'mine')).toMatchObject({ label: 'Mine', defaultModel: 'm1' });
    // models default to the default model; auth defaults to none
    const d = await w.call('POST', '/api/mods/custom', { body: { id: 'plain', label: 'Plain', baseUrl: 'https://x.test/v1', protocol: 'openai-chat', defaultModel: 'pm' } });
    expect(d.status, d.text).toBe(200);
    expect(JSON.parse(read(w.modFile('plain')).toString())).toMatchObject({ models: [{ id: 'pm' }], auth: { style: 'none', keyEnv: [] } });
  });

  it('a key goes to the secrets file only: never into mod.json, never back in an answer', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/custom', { body: body({ key: KEY }) });
    expect(r.status, r.text).toBe(200);
    expect(r.text).not.toContain(KEY);
    expect(read(w.modFile('mine')).toString()).not.toContain(KEY);
    expect(read(w.modFile('mine')).toString()).not.toContain('"key"');
    expect(readSecrets(w.dir).get('mine')).toBe(KEY);
    // nothing else under the mods folder or the home (outside secrets.json) holds it
    const holders: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (read(p).includes(KEY)) holders.push(path.basename(p)); } };
    walk(w.dir);
    expect(holders).toEqual(['secrets.json']);
    expect((await w.call('GET', '/api/mods')).text).not.toContain(KEY);
    expect((await w.call('GET', '/api/state')).text).not.toContain(KEY);
    // a key that cannot be a header, or with no auth to use it, is refused and writes nothing
    for (const [over, words] of [[{ key: 'a\nb' }, 'The key must be text with no line breaks or control characters.'], [{ key: 5 }, 'The key must be text with no line breaks or control characters.'], [{ id: 'nokey', auth: { style: 'none' }, key: KEY }, 'A key was given but `auth.style` is none. Pick bearer or header.']] as const) {
      const x = await w.call('POST', '/api/mods/custom', { body: body({ ...over }) });
      expect([x.status, x.json.error]).toEqual([400, words]);
      expect(x.text).not.toContain(KEY);
    }
    expect(fs.existsSync(path.join(w.dir, 'mods', 'nokey'))).toBe(false);
  });

  it('refuses a base address that is not http or https, or that holds a user name or password, and writes nothing', async () => {
    const w = await boot();
    for (const baseUrl of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.test/v1', 'api.x.test/v1', '']) {
      const r = await w.call('POST', '/api/mods/custom', { body: body({ baseUrl }) });
      expect([baseUrl, r.status, String(r.json.error)]).toEqual([baseUrl, 400, expect.stringContaining('`baseUrl` must be an http or https address')]);
    }
    const cred = await w.call('POST', '/api/mods/custom', { body: body({ baseUrl: `https://me:${KEY}@x.test/v1` }) });
    expect([cred.status, cred.json.error]).toEqual([400, '`mine`: `baseUrl` must not hold a user name or password. Keys go in Settings > Providers, never in a mod.']);
    expect(cred.text).not.toContain(KEY);
    expect(fs.existsSync(path.join(w.dir, 'mods'))).toBe(false);
  });

  it('refuses a bad or taken id, an unknown field, a bad auth, and a protocol that is not an API one', async () => {
    const w = await boot();
    const idWords = 'The id must be lowercase letters, digits and dashes, start with a letter or digit, be at most 40 long, and not be a name Windows reserves.';
    for (const id of ['Mine', '../mine', 'a/b', 'a:b', 'nul', 'con', '-x', 'x'.repeat(41), '', 5]) {
      const r = await w.call('POST', '/api/mods/custom', { body: body({ id }) });
      expect([String(id), r.status, r.json.error]).toEqual([String(id), 400, idWords]);
    }
    const mk = await w.call('POST', '/api/mods/custom', { body: body() });
    expect(mk.status).toBe(200);
    for (const id of ['mine', 'claude-sub', 'openai-chat', 'alpha']) {
      const r = await w.call('POST', '/api/mods/custom', { body: body({ id }) });
      expect([id, r.status, r.json.error]).toEqual([id, 409, `\`${id}\` already exists. Pick another id.`]);
    }
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', apiKey: KEY }) })).json.error).toBe('`apiKey` is not a field of a custom endpoint.');
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', auth: { style: 'cookie' } }) })).json.error).toBe('`auth.style` must be bearer, header or none.');
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', auth: { style: 'header' } }) })).json.error).toBe('`auth.header` must name the header that carries the key.');
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', auth: { style: 'bearer', keyEnv: 'AWS_SECRET_ACCESS_KEY' } }) })).json.error).toContain('is not a key name Reins will read for a mod');
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', protocol: 'nope' }) })).json.error).toContain('which is not installed. Installed:');
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', defaultModel: 'zz', models: [{ id: 'm1' }] }) })).json.error).toBe('`o`: `defaultModel` `zz` is not in `models`.');
    expect((await w.call('POST', '/api/mods/custom', { body: body({ id: 'o', label: ' ' }) })).json.error).toBe('`label` is missing.');
    expect(fs.readdirSync(path.join(w.dir, 'mods'))).toEqual(['mine']);
  });

  it('is size capped like the other routes', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/custom', { body: body({ description: 'x'.repeat(1024 * 1024 + 10) }) });
    expect([r.status, r.json.error]).toEqual([413, 'The body is larger than 1 MB.']);
    expect((await w.call('POST', '/api/mods/custom', { raw: '{nope' })).status).toBe(400);
    const big = await w.call('POST', '/api/mods/custom', { body: body({ description: 'x'.repeat(300 * 1024) }) });
    expect([big.status, big.json.error]).toEqual([400, 'The manifest is larger than 256 KB.']);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'mine'))).toBe(false);
  });
});

describe('PUT /api/mods/:id', () => {
  it('edits fields of an installed provider; the next state shows them; null removes a field', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['beta'] } });
    const r = await w.call('PUT', '/api/mods/beta', { body: { label: 'Beta 2', baseUrl: 'http://localhost:9/v2', models: [{ id: 'beta-m' }, { id: 'b2' }], defaultModel: 'b2', price: null, efforts: [{ id: 'lo', label: 'Lo' }], defaultEffort: 'lo' } });
    expect([r.status, r.json]).toEqual([200, { ok: true, id: 'beta', reloaded: true }]);
    const file = JSON.parse(read(w.modFile('beta')).toString());
    expect(file).toMatchObject({ id: 'beta', kind: 'provider', label: 'Beta 2', baseUrl: 'http://localhost:9/v2', defaultModel: 'b2', defaultEffort: 'lo' });
    expect(file).not.toHaveProperty('price');
    const p = (await w.state()).providers.find((x) => x.id === 'beta');
    expect(p).toMatchObject({ label: 'Beta 2', defaultModel: 'b2' });
    expect((await w.list()).mods.find((m) => m.id === 'beta')!.label).toBe('Beta 2');
  });

  it('an invalid edit writes nothing: the file is byte-identical, its time is unchanged, and the provider still works', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/custom', { body: { id: 'mine', label: 'Mine', baseUrl: 'http://127.0.0.1:9/v1', protocol: 'openai-chat', defaultModel: 'm1' } });
    const before = read(w.modFile('mine'));
    const mtime = fs.statSync(w.modFile('mine')).mtimeMs;
    const dirBefore = fs.readdirSync(w.dir).sort();
    for (const [change, words] of [
      [{ defaultModel: 'gone' }, '`mine`: `defaultModel` `gone` is not in `models`.'],
      [{ baseUrl: 'file:///etc/passwd' }, '`mine`: `baseUrl` must be an http or https address (got "file:///etc/passwd").'],
      [{ price: { input: -1, output: 1 } }, '`mine`: `price.input` must be a number of 0 or more (got -1).'],
      [{ headers: { Authorization: KEY } }, '`mine`: `headers.Authorization` holds what looks like a key. Keys go in Settings > Providers, never in a mod.'],
      [{ modelsUrl: 'https://other.test/models' }, '`mine`: `modelsUrl` must be on the same address as `baseUrl` (http://127.0.0.1:9), got https://other.test.'],
      [{ auth: { style: 'bearer', keyEnv: ['AWS_SECRET_ACCESS_KEY'] } }, '`mine`: `auth.keyEnv` `AWS_SECRET_ACCESS_KEY` is not a key name Reins will read for a mod; names must end in _API_KEY, _KEY or _TOKEN.'],
    ] as const) {
      const r = await w.call('PUT', '/api/mods/mine', { body: change });
      expect([JSON.stringify(change), r.status, r.json.error]).toEqual([JSON.stringify(change), 400, words]);
      expect(r.text).not.toContain(KEY);
      expect(read(w.modFile('mine'))).toEqual(before);
      expect(fs.statSync(w.modFile('mine')).mtimeMs).toBe(mtime);
    }
    expect(fs.readdirSync(w.dir).sort()).toEqual(dirBefore); // no temp file left
    const p = (await w.state()).providers.find((x) => x.id === 'mine');
    expect(p).toMatchObject({ label: 'Mine', defaultModel: 'm1' });
    expect((await w.list()).mods.find((m) => m.id === 'mine')!.problems).toEqual([]);
  });

  it('refuses a key, a locked field, an unknown field, a built-in mod, a missing mod and a bad id, with words', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    const before = read(w.modFile('alpha'));
    const put = async (id: string, b: unknown) => { const r = await w.call('PUT', `/api/mods/${id}`, { body: b }); return [r.status, r.json.error]; };
    expect(await put('alpha', { key: KEY })).toEqual([400, 'Keys go in Settings > Providers or the key field of a custom endpoint, never in a mod file.']);
    expect(await put('alpha', { id: 'other' })).toEqual([400, '`id` cannot be changed here. Remove the provider and add it again.']);
    expect(await put('alpha', { protocol: 'anthropic-messages' })).toEqual([400, '`protocol` cannot be changed here. Remove the provider and add it again.']);
    expect(await put('alpha', { main: 'x.js' })).toEqual([400, '`main` cannot be changed here. Remove the provider and add it again.']);
    expect(await put('alpha', { apiKey: KEY })).toEqual([400, '`apiKey` is not a field Reins lets you edit.']);
    expect(await put('claude-sub', { label: 'Mine' })).toEqual([409, '`claude-sub` is built in and cannot be edited. Remove it, or add your own endpoint.']);
    expect(await put('openai-chat', { label: 'Mine' })).toEqual([409, '`openai-chat` is built in and cannot be edited. Remove it, or add your own endpoint.']);
    expect(await put('nothere', { label: 'x' })).toEqual([404, 'No mod `nothere` is installed.']);
    expect(await put('Bad..Id', { label: 'x' })).toEqual([400, BAD_ID_WORDS]);
    expect(read(w.modFile('alpha'))).toEqual(before);
    expect(JSON.parse((await w.call('GET', '/api/mods')).text).mods.find((m: { id: string }) => m.id === 'claude-sub').label).toBe('Claude');
  });

  it('two edits at once leave one whole valid file', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    const labels = Array.from({ length: 12 }, (_, i) => `Label ${i}`);
    const rs = await Promise.all(labels.map((label, i) => w.call('PUT', '/api/mods/alpha', { body: { label, description: `d${i}`.repeat(2000 + i) } })));
    expect(rs.map((r) => r.status)).toEqual(labels.map(() => 200));
    const file = JSON.parse(read(w.modFile('alpha')).toString());
    expect(labels).toContain(file.label);
    expect(file.description).toBe(`d${labels.indexOf(file.label)}`.repeat(2000 + labels.indexOf(file.label))); // label and description from the same edit
    expect(file).toMatchObject({ id: 'alpha', kind: 'provider', protocol: 'openai-chat' });
    expect((await w.list()).mods.find((m) => m.id === 'alpha')).toMatchObject({ label: file.label, problems: [] });
    expect(fs.readdirSync(w.dir).filter((n) => n.startsWith('.mod-'))).toEqual([]);
  });
});

describe('Remove and Add of an installed or shipped mod', () => {
  it('a removed provider leaves the state and cannot start a session; Add brings it back; the choice survives a restart', async () => {
    const w = await boot({ prep: (dir) => { // an old home: a user mod on the off list
      fs.mkdirSync(path.join(dir, 'mods', 'alpha'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'alpha', 'mod.json'), JSON.stringify(CATALOG.alpha));
      fs.writeFileSync(path.join(dir, 'disabled-mods.json'), '["alpha"]');
    } });
    expect((await w.list()).mods.find((m) => m.id === 'alpha')).toMatchObject({ enabled: false, installed: false, problems: [] });
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub']);
    const s = await w.call('POST', '/api/sessions', { body: { cwd: w.proj, engine: 'alpha' } });
    expect([s.status, s.json.error]).toEqual([400, 'No provider `alpha` is installed.']);
    // a second process reading the same home sees the same choice
    const again = await startMods({ dir: w.dir, env: {} });
    expect(again.mods.find((m) => m.id === 'alpha')!.enabled).toBe(false);
    again.dispose();
    const on = await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    expect([on.status, on.json.results]).toEqual([200, [{ id: 'alpha', ok: true }]]);
    expect(await providerIds(w)).toEqual(['alpha', 'chatgpt-sub', 'claude-sub']);
    expect((await w.call('POST', '/api/sessions', { body: { cwd: w.proj, engine: 'alpha' } })).status).toBe(200);
  });

  it('claude-sub can be removed and added back; its login file is untouched; a required, a needed and an unknown id get words', async () => {
    const w = await boot();
    const login = path.join(w.dir, 'claude-login.json');
    fs.writeFileSync(login, 'login bytes');
    const rm1 = await w.call('DELETE', '/api/mods/claude-sub');
    expect([rm1.status, rm1.json]).toEqual([200, { ok: true, id: 'claude-sub', reloaded: true }]);
    const row = (await w.list()).mods.find((m) => m.id === 'claude-sub');
    expect(row).toMatchObject({ enabled: false, installed: false, bundled: true });
    expect(await providerIds(w)).toEqual(['chatgpt-sub']);
    expect(JSON.parse(read(path.join(w.dir, 'disabled-mods.json')).toString())).toEqual(['claude-sub']);
    const add = await w.call('POST', '/api/mods/install', { body: { ids: ['claude-sub'] } });
    expect([add.status, add.json.results]).toEqual([200, [{ id: 'claude-sub', ok: true }]]);
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub']);
    expect(read(login).toString()).toBe('login bytes');
    // removing it twice: the second is a plain "not installed"
    await w.call('DELETE', '/api/mods/claude-sub');
    const twice = await w.call('DELETE', '/api/mods/claude-sub');
    expect([twice.status, twice.json.error]).toEqual([404, 'No mod `claude-sub` is installed.']);
    // core: phase cannot be removed
    const core = await w.call('DELETE', '/api/mods/phase');
    expect([core.status, core.json.error]).toEqual([409, '`phase` is required: Reins cannot run without it, so it cannot be removed.']);
    // a protocol an installed provider uses
    const need = await w.call('DELETE', '/api/mods/openai-responses');
    expect([need.status, need.json.error]).toEqual([409, '`openai-responses` is needed by ChatGPT. Remove that first.']);
    const no = await w.call('DELETE', '/api/mods/nothere');
    expect([no.status, no.json.error]).toEqual([404, 'No mod `nothere` is installed.']);
  });

  it('remove chatgpt-sub, then its protocol; Add chatgpt-sub gives the protocol back first (two result lines)', async () => {
    const w = await boot();
    expect((await w.call('DELETE', '/api/mods/chatgpt-sub')).status).toBe(200);
    expect((await w.call('DELETE', '/api/mods/openai-responses')).status).toBe(200);
    expect(ids(w.mods)).toContain('openai-responses'); // still listed, as available
    expect(w.mods.registry.ids('provider')).not.toContain('openai-responses');
    const add = await w.call('POST', '/api/mods/install', { body: { ids: ['chatgpt-sub'] } });
    expect([add.status, add.json.results, add.json.reloaded]).toEqual([200, [{ id: 'openai-responses', ok: true }, { id: 'chatgpt-sub', ok: true }], true]);
    expect(w.mods.registry.ids('provider')).toContain('openai-responses');
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub']);
  });

  it('remove openai-chat on a fresh home: the catalog providers on it stay in the list, requiring it; Add one adds both', async () => {
    const w = await boot();
    const rm1 = await w.call('DELETE', '/api/mods/openai-chat');
    expect([rm1.status, rm1.json.error]).toEqual([200, undefined]);
    const l = await w.list();
    expect(l.mods.find((m) => m.id === 'openai-chat')).toMatchObject({ installed: false });
    const cat = l.chooser.find((c) => c.id === 'alpha');
    expect(cat).toMatchObject({ requires: ['openai-chat'], installed: false });
    const add = await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    expect([add.status, add.json.results]).toEqual([200, [{ id: 'openai-chat', ok: true }, { id: 'alpha', ok: true }]]);
    expect(await providerIds(w)).toContain('alpha');
    expect((await w.list()).mods.find((m) => m.id === 'alpha')).toMatchObject({ installed: true, problems: [] });
  });

  it('Add refuses a mod that needs something Reins does not have, with words, and adds nothing', async () => {
    const w = await boot({ prep: (dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'odd'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'odd', 'mod.json'), JSON.stringify(prov('odd', { protocol: 'nowhere' })));
      fs.writeFileSync(path.join(dir, 'disabled-mods.json'), '["odd"]');
    } });
    const add = await w.call('POST', '/api/mods/install', { body: { ids: ['odd'] } });
    expect([add.status, add.json.results]).toEqual([200, [{ id: 'odd', ok: false, error: 'needs `nowhere`, which Reins does not have. Nothing was added.' }]]);
    expect(JSON.parse(read(path.join(w.dir, 'disabled-mods.json')).toString())).toEqual(['odd']);
  });

  it('a home whose off list names a shipped provider and a user endpoint: both read as not installed, and Add turns both on', async () => {
    const w = await boot({ prep: (dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'my-endpoint'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'my-endpoint', 'mod.json'), JSON.stringify(prov('my-endpoint', { baseUrl: 'http://localhost:9/v1', auth: { style: 'none', keyEnv: [] }, price: { input: 0, output: 0 } })));
      fs.writeFileSync(path.join(dir, 'disabled-mods.json'), '["claude-sub", "my-endpoint"]');
    } });
    const l = await w.list();
    expect(l.mods.filter((m) => ['claude-sub', 'my-endpoint'].includes(m.id)).map((m) => [m.id, m.installed])).toEqual([['claude-sub', false], ['my-endpoint', false]]);
    expect(await providerIds(w)).toEqual(['chatgpt-sub']);
    const add = await w.call('POST', '/api/mods/install', { body: { ids: ['claude-sub', 'my-endpoint'] } });
    expect(add.json.results).toEqual([{ id: 'claude-sub', ok: true }, { id: 'my-endpoint', ok: true }]);
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub', 'my-endpoint']);
    expect(JSON.parse(read(path.join(w.dir, 'disabled-mods.json')).toString())).toEqual([]);
  });

  it('the enable and disable routes are gone; the first-run route still answers', async () => {
    const w = await boot();
    for (const a of ['enable', 'disable']) expect((await w.call('POST', `/api/mods/claude-sub/${a}`)).status).toBe(404);
    expect((await w.call('POST', '/api/mods/first-run/done')).status).toBe(200);
    expect(fs.existsSync(path.join(w.dir, 'first-run-done'))).toBe(true);
  });
});

describe('Remove and Customize of a built-in, through the routes', () => {
  // Customize copies the built files (the source folder holds index.ts), so this starts from the built folder and is skipped when there is none.
  const built = fileURLToPath(new URL('../dist/mods/', import.meta.url));
  it.skipIf(!fs.existsSync(path.join(built, 'say', 'index.js')))('a customized phase: DELETE removes the copy and the built-in is back; DELETE phase is then 409; a removed say cannot be customized', async () => {
    const w = await boot({ bundledDir: built });
    const c = await w.call('POST', '/api/mods/phase/customize', { body: { trust: true } });
    expect(c.status, c.text).toBe(200);
    expect((await w.list()).mods.filter((m) => m.id === 'phase').map((m) => m.bundled)).toContain(false);
    const rm1 = await w.call('DELETE', '/api/mods/phase');
    expect([rm1.status, rm1.json.error]).toEqual([200, undefined]);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'phase'))).toBe(false);
    expect((await w.list()).mods.filter((m) => m.id === 'phase').map((m) => m.bundled)).toEqual([true]);
    expect((await w.call('DELETE', '/api/mods/phase')).status).toBe(409);
    expect((await w.call('DELETE', '/api/mods/say')).status).toBe(200);
    const no = await w.call('POST', '/api/mods/say/customize', { body: {} });
    expect([no.status, no.json.error]).toEqual([409, expect.stringContaining('Add it back first.')]);
  });
});

describe('DELETE /api/mods/:id', () => {
  it('removes the folder; the next list and state drop it; the key stays in the secrets file', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha', 'beta'] } });
    setKey(w.dir, 'alpha', KEY);
    fs.writeFileSync(path.join(w.dir, 'disabled-mods.json'), '["beta"]'); // an old home: a user mod on the off list
    await w.mods.reload!();
    const r = await w.call('DELETE', '/api/mods/alpha');
    expect([r.status, r.json]).toEqual([200, { ok: true, id: 'alpha', reloaded: true }]);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'alpha'))).toBe(false);
    expect(ids(await w.list())).not.toContain('alpha');
    expect((await w.list()).chooser.map((c) => c.id)).toEqual(['alpha']);
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub']);
    expect(readSecrets(w.dir).get('alpha')).toBe(KEY);
    // removing a disabled mod also drops its off mark, so a later install is on
    expect((await w.call('DELETE', '/api/mods/beta')).status).toBe(200);
    expect(JSON.parse(read(path.join(w.dir, 'disabled-mods.json')).toString())).toEqual([]);
    const miss = await w.call('DELETE', '/api/mods/alpha');
    expect([miss.status, miss.json.error]).toEqual([404, 'No mod `alpha` is installed.']);
  });

  it('a built-in mod is removed through the off list: its files stay in the app, and a mod an installed provider needs is refused', async () => {
    const w = await boot();
    const r = await w.call('DELETE', '/api/mods/openai-chat');
    expect([r.status, r.json]).toEqual([200, { ok: true, id: 'openai-chat', reloaded: true }]);
    expect(ids(await w.list())).toContain('openai-chat'); // still listed, as available
    expect(w.mods.mods.find((m) => m.id === 'openai-chat')).toMatchObject({ enabled: false, source: 'bundled' });
    // claude-sub needs anthropic-messages: refused while claude-sub is installed
    const need = await w.call('DELETE', '/api/mods/anthropic-messages');
    expect([need.status, need.json.error]).toEqual([409, '`anthropic-messages` is needed by Claude. Remove that first.']);
    expect(w.mods.registry.ids('provider')).toContain('anthropic-messages');
  });

  it('an id with path characters is refused before any file is touched, on every route that takes an id', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    const victim = path.join(w.dir, 'victim.txt');
    fs.writeFileSync(victim, 'keep me');
    fs.writeFileSync(path.join(w.root, 'outside.txt'), 'keep me too');
    const touched: string[] = [];
    for (const name of ['lstatSync', 'statSync', 'existsSync', 'readFileSync', 'readdirSync', 'writeFileSync', 'renameSync', 'rmSync', 'rmdirSync', 'unlinkSync', 'mkdirSync', 'openSync'] as const) {
      const real = (fs as any)[name] as (...a: unknown[]) => unknown;
      vi.spyOn(fs as any, name).mockImplementation((...a: unknown[]) => { touched.push(`${name}(${String(a[0])})`); return real(...a); });
    }
    const bad = ['..%2Fvictim.txt', '..%5Cvictim.txt', '..%2F..%2Foutside.txt', 'a%2Fb', 'a%5Cb', 'a%3Ab', 'ALPHA', 'nul', '%00', 'x'.repeat(41), '.%2E', '%E0%A4%A'];
    const routes: Array<[string, (id: string) => string]> = [['DELETE', (id) => `/api/mods/${id}`], ['PUT', (id) => `/api/mods/${id}`], ['POST', (id) => `/api/mods/${id}/reinstall`]];
    const out: unknown[] = [];
    for (const id of bad) {
      for (const [method, url] of routes) {
        const r = await w.call(method, url(id), { body: { label: 'x' } });
        out.push([method, id, r.status, r.json?.error]);
      }
    }
    // The redactor that hides secrets in every answer looks at secrets.json's time on each response; that is not the mod id at work.
    const spied = touched.filter((c) => !c.includes('secrets.json'));
    vi.restoreAllMocks();
    expect(out.every((x) => (x as unknown[])[2] === 400 || (x as unknown[])[2] === 404)).toBe(true);
    expect(out.filter((x) => (x as unknown[])[2] === 400 && (x as unknown[])[3] !== BAD_ID_WORDS)).toEqual([]);
    // the ids that are not an id at all never reach a file call (the 404s are plain no-route answers)
    expect(spied).toEqual([]);
    expect(read(victim).toString()).toBe('keep me');
    expect(read(path.join(w.root, 'outside.txt')).toString()).toBe('keep me too');
    expect(ids(await w.list())).toContain('alpha');
  });

  it('removing a provider a session uses: the running turn finishes, the next reply is refused with the 9.4 words', async () => {
    const f = await startFakeProvider();
    closers.push(() => f.close());
    const w = await boot({ prep: (dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'live'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'live', 'mod.json'), JSON.stringify(prov('live', { baseUrl: `${f.url}/v1`, auth: { style: 'none', keyEnv: [] }, price: { input: 0, output: 0 } })));
    } });
    const s = await w.call('POST', '/api/sessions', { body: { cwd: w.proj, engine: 'live' } });
    expect(s.status, s.text).toBe(200);
    const id = s.json.id as string;
    f.push({ text: 'the whole answer', hangMs: 500 });
    const first = await w.call('POST', `/api/sessions/${id}/message`, { body: { text: 'hello' } });
    expect(first.status, first.text).toBe(200);
    await until(() => f.requests.some((r) => r.path.endsWith('/chat/completions')));
    const gone = await w.call('DELETE', '/api/mods/live');
    expect(gone.status).toBe(200);
    const mid = (await w.state()).sessions.find((x) => x.id === id)!;
    expect(mid.provider.status).toBe('missing');
    await until(() => w.store.readLog(id).some((r) => r.type === 'turn_ended'), 10_000);
    // a job ends with its restore point: the next message is refused only once the chat is idle
    await until(() => { const last = w.store.readLog(id).at(-1); return last?.type === 'status' && (last.data as { status?: string }).status === 'idle'; }, 10_000);
    expect(JSON.stringify(w.store.readLog(id))).toContain('the whole answer');
    const next = await w.call('POST', `/api/sessions/${id}/message`, { body: { text: 'again' } });
    expect([next.status, next.json.error]).toEqual([409, 'This session uses live, which is not installed. Add it in Settings > Mods, or start a new session.']);
    expect(f.requests.filter((r) => r.path.endsWith('/chat/completions'))).toHaveLength(1);
  });
});

describe('POST /api/mods/:id/reinstall', () => {
  it('replaces the installed copy from the catalog and leaves the secrets file untouched', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    setKey(w.dir, 'alpha', KEY);
    const secrets = path.join(w.dir, 'secrets.json');
    const secretsBytes = read(secrets);
    const secretsTime = fs.statSync(secrets).mtimeMs;
    const catalogBytes = read(path.join(w.catalogDir, 'alpha', 'mod.json'));
    expect((await w.call('PUT', '/api/mods/alpha', { body: { label: 'My own label', baseUrl: 'https://mine.test/v1' } })).status).toBe(200);
    expect(read(w.modFile('alpha'))).not.toEqual(catalogBytes);
    const r = await w.call('POST', '/api/mods/alpha/reinstall');
    expect([r.status, r.json]).toEqual([200, { ok: true, id: 'alpha', reloaded: true }]);
    expect(read(w.modFile('alpha'))).toEqual(catalogBytes);
    expect((await w.state()).providers.find((p) => p.id === 'alpha')!.label).toBe('ALPHA');
    expect(read(secrets)).toEqual(secretsBytes);
    expect(fs.statSync(secrets).mtimeMs).toBe(secretsTime);
    expect(readSecrets(w.dir).get('alpha')).toBe(KEY);
    expect(fs.readdirSync(w.dir).filter((n) => n.startsWith('.mod-'))).toEqual([]);
    expect(fs.readdirSync(path.join(w.dir, 'mods'))).toEqual(['alpha']);
  });

  it('refuses a built-in mod, a custom endpoint, a missing mod, and a catalog copy that is invalid; the old copy stays', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    await w.call('POST', '/api/mods/custom', { body: { id: 'mine', label: 'Mine', baseUrl: 'https://x.test/v1', protocol: 'openai-chat', defaultModel: 'm' } });
    const post = async (id: string) => { const r = await w.call('POST', `/api/mods/${id}/reinstall`); return [r.status, r.json.error]; };
    expect(await post('claude-sub')).toEqual([409, '`claude-sub` is built in and has no catalog copy to install.']);
    expect(await post('mine')).toEqual([404, '`mine` is not in the catalog, so there is nothing to install again.']);
    expect(await post('nothere')).toEqual([404, 'No mod `nothere` is installed.']);
    const before = read(w.modFile('alpha'));
    fs.writeFileSync(path.join(w.catalogDir, 'alpha', 'mod.json'), JSON.stringify(prov('alpha', { baseUrl: 'file:///x' })));
    expect(await post('alpha')).toEqual([400, '`alpha`: `baseUrl` must be an http or https address (got "file:///x").']);
    expect(read(w.modFile('alpha'))).toEqual(before);
  });
});

describe('reload', () => {
  it('a read that fails as a whole keeps the old registry and reports the problem; the next good read recovers', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    expect(ids(w.mods)).toContain('alpha');
    // the mods folder becomes a file: it cannot be read
    fs.rmSync(path.join(w.dir, 'mods'), { recursive: true });
    fs.writeFileSync(path.join(w.dir, 'mods'), 'not a folder');
    const r = await w.call('DELETE', '/api/mods/claude-sub');
    expect(r.status).toBe(200);
    expect(r.json.reloaded).toBe(false);
    expect(r.json.problems.join(' ')).toMatch(/mods folder could not be read/);
    // the old state still answers
    expect((await w.list()).mods.find((m) => m.id === 'claude-sub')).toMatchObject({ enabled: true });
    expect(await providerIds(w)).toEqual(['alpha', 'chatgpt-sub', 'claude-sub']);
    expect(ids(w.mods)).toContain('alpha');
    fs.rmSync(path.join(w.dir, 'mods'));
    // the folder is readable again: any change reads it, and the removal made before shows (the old state said claude-sub was still installed)
    const stale = await w.call('POST', '/api/mods/install', { body: { ids: ['claude-sub'] } });
    expect([stale.json.reloaded, stale.json.results]).toEqual([true, [{ id: 'claude-sub', ok: false, error: 'is already installed.' }]]);
    expect(await providerIds(w)).toEqual(['chatgpt-sub']);
    expect((await w.call('POST', '/api/mods/install', { body: { ids: ['claude-sub'] } })).json.reloaded).toBe(true);
    expect(await providerIds(w)).toEqual(['chatgpt-sub', 'claude-sub']); // the folder of alpha is gone; claude-sub was removed and added back
  });

  it('swaps the registry inside the same Mods object, so an engine factory built earlier sees it', async () => {
    const w = await boot();
    const factory = makeEngineFrom(w.mods, { env: {}, home: w.dir });
    expect(() => factory({ provider: 'alpha', onApprove: async () => ({ behavior: 'deny' }), onLive: () => {} } as never)).toThrow('The provider "alpha" is not installed.');
    await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } });
    expect(() => factory({ provider: 'alpha', onApprove: async () => ({ behavior: 'deny' }), onLive: () => {} } as never)).not.toThrow();
  });

  it('error bodies are plain words: no stack, no path, no key', async () => {
    const w = await boot();
    const probes = [
      await w.call('PUT', '/api/mods/nothere', { body: { label: 'x' } }),
      await w.call('POST', '/api/mods/custom', { body: { id: 'a', label: 'A', baseUrl: 'file:///etc/passwd', protocol: 'openai-chat', defaultModel: 'm', key: KEY } }),
      await w.call('DELETE', '/api/mods/claude-sub'),
      await w.call('POST', '/api/mods/install', { body: { ids: ['nope', 'badcat'] } }),
    ];
    for (const r of probes) {
      expect(r.text).not.toContain(w.root);
      expect(r.text).not.toContain(KEY);
      expect(r.text).not.toMatch(/\bat \S+ \(|\.ts:\d+/);
    }
  });
});

describe('size caps', () => {
  it('an edit that would make the manifest larger than 256 KB is refused and writes nothing', async () => {
    const w = await boot();
    await w.call('POST', '/api/mods/custom', { body: { id: 'mine', label: 'Mine', baseUrl: 'http://127.0.0.1:9/v1', protocol: 'openai-chat', defaultModel: 'm1' } });
    const before = read(w.modFile('mine'));
    const r = await w.call('PUT', '/api/mods/mine', { body: { description: 'x'.repeat(300_000) } });
    expect([r.status, r.json.error]).toEqual([400, 'The manifest is larger than 256 KB.']);
    expect(read(w.modFile('mine'))).toEqual(before);
  });

  it('an install list longer than 50 ids is refused as a whole', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/install', { body: { ids: Array.from({ length: 51 }, (_, i) => `p${i}`) } });
    expect([r.status, r.json.error]).toEqual([400, 'ids must be a list of mod ids.']);
  });
});

describe('GET /api/mods/:id/icon and the kind glyphs (D1)', () => {
  const SVG = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M1 1h22v22H1z"/></svg>';
  const SECRET = 'not-a-logo-secret';
  const withLogo = async () => {
    const w = await boot();
    fs.writeFileSync(path.join(w.catalogDir, 'alpha', 'logo.svg'), SVG);
    fs.writeFileSync(path.join(w.catalogDir, 'alpha', 'mod.json'), JSON.stringify(prov('alpha', { icon: 'logo.svg' })));
    return w;
  };

  it('serves the logo of a shipped mod as an svg, with its own security header', async () => {
    const w = await boot();
    const r = await new Promise<{ status: number; type: string; csp: string; text: string }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: w.srv.port, path: '/api/mods/claude-sub/icon', headers: { authorization: `Bearer ${w.srv.token}` }, agent: false }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), csp: String(res.headers['content-security-policy']), text }));
      }).on('error', reject);
    });
    expect(r.status).toBe(200);
    expect(r.type).toBe('image/svg+xml');
    expect(r.csp).toContain("default-src 'none'");
    expect(r.text.startsWith('<svg')).toBe(true);
  });

  it('serves the logo of a catalog mod that is not installed, and an install brings the file along', async () => {
    const w = await withLogo();
    expect((await w.call('GET', '/api/mods/alpha/icon')).text).toBe(SVG);
    expect((await w.call('POST', '/api/mods/install', { body: { ids: ['alpha'] } })).status).toBe(200);
    expect(fs.readFileSync(path.join(w.dir, 'mods', 'alpha', 'logo.svg'), 'utf8')).toBe(SVG);
    expect((await w.call('GET', '/api/mods/alpha/icon')).text).toBe(SVG);
  });

  it('still serves the logo of a shipped mod that was removed', async () => {
    const w = await boot();
    expect((await w.call('DELETE', '/api/mods/claude-sub')).status).toBe(200);
    expect((await w.call('GET', '/api/mods/claude-sub/icon')).status).toBe(200);
  });

  it('refuses an id that is a path, a mod with no logo, an unknown id and a call with no token', async () => {
    const w = await boot();
    expect((await w.call('GET', '/api/mods/..%2F..%2Fsecret/icon')).status).toBe(400);
    expect((await w.call('GET', '/api/mods/say/icon')).status).toBe(404);
    expect((await w.call('GET', '/api/mods/nothing-here/icon')).status).toBe(404);
    expect((await w.call('GET', '/api/mods/claude-sub/icon', { auth: false })).status).toBe(401);
  });

  it('never reads a file outside the mod folder or one that is not svg: such a mod does not load, and has no logo', async () => {
    const w = await boot({
      prep: (dir) => {
        fs.writeFileSync(path.join(dir, 'secret.svg'), SECRET);
        for (const [id, icon] of [['escape', '../../secret.svg'], ['notsvg', 'logo.png'], ['deep', 'sub/logo.svg']] as const) {
          fs.mkdirSync(path.join(dir, 'mods', id), { recursive: true });
          fs.writeFileSync(path.join(dir, 'mods', id, 'mod.json'), JSON.stringify(prov(id, { icon })));
          fs.writeFileSync(path.join(dir, 'mods', id, 'logo.png'), SECRET);
        }
      },
    });
    for (const id of ['escape', 'notsvg', 'deep']) {
      const r = await w.call('GET', `/api/mods/${id}/icon`);
      expect(r.status, id).toBe(404);
      expect(r.text, id).not.toContain(SECRET);
    }
  });

  it('never follows a link: a logo.svg that is a link to a file elsewhere is not served (skipped where links cannot be made)', async (ctx) => {
    let linked = false;
    const w = await boot({
      prep: (dir) => {
        const outside = path.join(dir, 'outside.svg');
        fs.writeFileSync(outside, SECRET);
        fs.mkdirSync(path.join(dir, 'mods', 'linked'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'mods', 'linked', 'mod.json'), JSON.stringify(prov('linked', { icon: 'logo.svg' })));
        try { fs.symlinkSync(outside, path.join(dir, 'mods', 'linked', 'logo.svg')); linked = true; } catch { /* no link rights here */ }
      },
    });
    if (!linked) return ctx.skip();
    const r = await w.call('GET', '/api/mods/linked/icon');
    expect(r.status).toBe(404);
    expect(r.text).not.toContain(SECRET);
  });

  it('the list of kinds carries one glyph per kind: a path of drawing commands only, different for every kind', async () => {
    const w = await boot();
    const { kinds } = await w.list() as unknown as { kinds: Array<{ id: string; glyph?: string }> };
    expect(kinds.length).toBeGreaterThanOrEqual(11);
    for (const k of kinds) expect(k.glyph, k.id).toMatch(/^[MmLlHhVvCcSsAaZz0-9 .,-]+$/);
    expect(new Set(kinds.map((k) => k.glyph)).size).toBe(kinds.length);
  });
});

describe('no kind label map in the app', () => {
  // The labels come from the server (`kinds`); the app must not keep its own copy. Comments are cut as no-kind-branch.test.ts does.
  const code = (text: string) => text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') ? '' : line.replace(/\s\/\/.*$/, '');
  }).join('\n');
  const quoted = (labels: string[], text: string) => labels.filter((l) => new RegExp(`(['"\`])${l}\\1`).test(code(text)));
  // Providers is also the section name and the provider list's name, and providers are not an Add-ons group. Roles is the Settings section's name (W34 O4).
  const labels = kindsInOrder().filter((k) => k.id !== 'provider' && k.id !== 'roles').map((k) => k.label);
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

  it('the matcher bites on a planted map, and ignores a comment', () => {
    expect(quoted(labels, "const L = { x: 'Playbook steps' };")).toEqual(['Playbook steps']);
    expect(quoted(labels, '// the "Playbook steps" link')).toEqual([]);
    expect(quoted(labels, "const a = 1; // the 'Playbook steps' link")).toEqual([]);
  });

  it('no file under packages/app/src holds a kind label as a quoted literal', () => {
    const files = walk(fileURLToPath(new URL('../../app/src/', import.meta.url)));
    expect(files.length).toBeGreaterThan(10);
    const hits = files.flatMap((f) => quoted(labels, fs.readFileSync(f, 'utf8')).map((l) => `${path.basename(f)}: ${l}`));
    expect(hits).toEqual([]);
  });
});

describe('skills in the store list', () => {
  const skillDir = (base: string, name: string, desc = 'Write release notes') => {
    const d = path.join(base, name);
    fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\nBody.\n`);
    fs.writeFileSync(path.join(d, 'scripts', 'run.sh'), 'echo hi\n');
    return d;
  };
  const rows = (j: any) => (j.mods as Array<Record<string, any>>).filter((m) => m.kind === 'skill');
  const BUNDLED_SKILLS = ['ffmpeg', 'subtitles', 'dispatching-parallel-agents', 'requesting-code-review', 'systematic-debugging', 'test-driven-development', 'using-git-worktrees', 'writing-plans'].map((n) => `skill:${n}`);
  const claude = (w: World) => path.join(w.root, '.claude', 'skills');

  it('the list has the skill rows of the home and the kind; ?cwd= adds the project ones', async () => {
    const w = await boot();
    skillDir(path.join(w.dir, 'skills'), 'mine');
    skillDir(path.join(w.proj, '.agents', 'skills'), 'theirs');
    const plain = (await w.call('GET', '/api/mods')).json;
    const own = (j: any) => rows(j).filter((m) => !BUNDLED_SKILLS.includes(m.id)); // the bundled mods list theirs (skills-media.test.ts, skills-build.test.ts)
    expect(own(plain).map((m) => m.id)).toEqual(['skill:mine']);
    expect(own(plain)[0]).toMatchObject({ kind: 'skill', label: 'mine', description: 'Write release notes', installed: true, from: 'Yours' });
    expect(plain.kinds.find((k: { id: string }) => k.id === 'skill')).toMatchObject({ label: 'Skills' });
    const scoped = (await w.call('GET', `/api/mods?cwd=${encodeURIComponent(w.proj)}`)).json;
    expect(own(scoped).map((m) => m.id).sort()).toEqual(['skill:mine', 'skill:theirs']);
    expect(rows(scoped).find((m) => m.id === 'skill:theirs')).toMatchObject({ from: 'From this project', note: 'Part of this project. Delete its folder in the project to remove it.' });
  });

  it('a project skill hidden by a home one says so', async () => {
    const w = await boot();
    skillDir(path.join(w.dir, 'skills'), 'same');
    skillDir(path.join(w.proj, '.agents', 'skills'), 'same');
    const list = rows((await w.call('GET', `/api/mods?cwd=${encodeURIComponent(w.proj)}`)).json);
    expect(list.filter((m) => m.note === 'Hidden by your skill of the same name.')).toHaveLength(1);
  });

  it('Browse lists the skills of other apps, not installed', async () => {
    const w = await boot();
    skillDir(claude(w), 'from-claude');
    const j = (await w.call('GET', '/api/mods')).json;
    expect(rows(j)).toEqual([]);
    expect(j.chooser.find((c: { id: string }) => c.id === 'skill:from-claude')).toMatchObject({ kind: 'skill', installed: false, from: 'From Claude Code' });
  });

  it('install copies a Browse skill into the home; a linked one copies its target; a taken name is refused', async () => {
    const w = await boot();
    skillDir(claude(w), 'plain-one');
    const target = skillDir(path.join(w.root, 'elsewhere'), 'linked-one');
    fs.symlinkSync(target, path.join(claude(w), 'linked-one'), 'junction');
    const r = await w.call('POST', '/api/mods/install', { body: { ids: ['skill:plain-one', 'skill:linked-one'] } });
    expect(r.status).toBe(200);
    expect(r.json.results).toEqual([{ id: 'skill:plain-one', ok: true }, { id: 'skill:linked-one', ok: true }]);
    const mine = path.join(w.dir, 'skills', 'linked-one');
    expect(fs.lstatSync(mine).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(mine, 'scripts', 'run.sh'), 'utf8')).toBe('echo hi\n');
    expect(rows((await w.call('GET', '/api/mods')).json).map((m) => m.id).sort()).toEqual(['skill:linked-one', 'skill:plain-one']);
    const again = await w.call('POST', '/api/mods/install', { body: { ids: ['skill:plain-one', 'skill:nope'] } });
    expect(again.json.results[0]).toMatchObject({ ok: false, error: 'You already have a skill named plain-one.' });
    expect(again.json.results[1]).toMatchObject({ ok: false });
    expect(fs.existsSync(target)).toBe(true);
  });

  it('DELETE removes Reins\' copy only; a project skill cannot be removed; an unknown one is 404', async () => {
    const w = await boot();
    const copy = skillDir(path.join(w.dir, 'skills'), 'mine');
    skillDir(path.join(w.proj, '.agents', 'skills'), 'theirs');
    const mine = await w.call('DELETE', '/api/mods/skill:mine');
    expect(mine.status).toBe(200);
    expect(fs.existsSync(copy)).toBe(false);
    const theirs = await w.call('DELETE', `/api/mods/skill:theirs?cwd=${encodeURIComponent(w.proj)}`);
    expect(theirs.status).toBe(409);
    expect(theirs.json.error).toBe('Part of this project. Delete its folder in the project to remove it.');
    expect(fs.existsSync(path.join(w.proj, '.agents', 'skills', 'theirs'))).toBe(true);
    expect((await w.call('DELETE', '/api/mods/skill:nope')).status).toBe(404);
  });
});

// W24 T7: the store side of MCP servers and hooks, called as functions over a real home and a stub env (no route).
describe('MCP servers and hooks in the store', () => {
  type Row = Record<string, any>;
  interface Room { root: string; dir: string; mods: Mods; env: ModEnv }
  const rooms: Room[] = [];
  afterEach(() => { for (const r of rooms.splice(0)) { r.mods.dispose(); rm(r.root); } });

  async function room(status?: ModEnv['status']): Promise<Room> {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-mcpstore-')));
    vi.stubEnv('USERPROFILE', root);
    vi.stubEnv('HOME', root);
    const dir = path.join(root, '.reins');
    fs.mkdirSync(dir, { recursive: true });
    const mods = await startMods({ dir, env: {} });
    const env = {
      home: dir, catalogDir: path.join(root, 'catalog'), mods, consent: { has: () => false, grant() {}, revoke() {} }, send: (async () => { throw new Error('no send'); }) as never,
      env: { USERPROFILE: root, HOME: root }, redact: (t: string) => t, holdsSecret: (t: string) => t.includes(KEY), ...(status ? { status } : {}),
    } as ModEnv;
    const r = { root, dir, mods, env };
    rooms.push(r);
    return r;
  }
  const list = (r: Room) => listMods(r.env).body as { mods: Row[]; chooser: Row[] };
  const found = (r: Room) => list(r).chooser.filter((c) => c.kind === 'mcp-server');
  const manifest = (r: Room, id: string) => JSON.parse(fs.readFileSync(path.join(r.dir, 'mods', id, 'mod.json'), 'utf8')) as Row;
  const claudeFile = (r: Room, servers: Record<string, unknown>) => fs.writeFileSync(path.join(r.root, '.claude.json'), JSON.stringify({ mcpServers: servers }));
  const UNITY = 'C:\\Program Files\\Unity MCP\\server.exe';
  const PAT = `ghp_${'a'.repeat(36)}`;
  const SERVERS = {
    'unity-mcp': { command: UNITY, args: ['--port', '8080'] },
    Blender_X: { type: 'stdio', command: 'uvx', args: ['blender-mcp'], env: { BLENDER_HOST: 'localhost', BLENDER_API_TOKEN: 'abcdef-token-value', GH_PAT: PAT, FROM_ENV: '${HOME}/x' } },
    remote: { type: 'http', url: 'https://x.test/mcp' },
    old: { type: 'sse', url: 'https://x.test/sse' },
    'bad name!': { command: 'x' },
    tpl: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/s.js'] },
  };
  const q = (s: string) => (process.platform === 'win32' ? `"${s}"` : `'${s}'`);

  it('Browse lists the servers of Claude Code\'s file: the id rule, the full command line, env names and never a value, http and sse with words and no Add', async () => {
    const r = await room();
    claudeFile(r, SERVERS);
    const rows = found(r);
    expect(rows.map((c) => c.id)).toEqual(['mcp:unity-mcp', 'mcp:blender-x', 'mcp:remote', 'mcp:old', 'mcp:bad name!', 'mcp:tpl']);
    expect(rows[0]).toMatchObject({ label: 'unity-mcp', installed: false, from: 'From Claude Code', trustLines: [`Runs: ${q(UNITY)} --port 8080`] });
    expect(rows[1]!.trustLines).toEqual(['Runs: uvx blender-mcp', 'Sets: BLENDER_HOST', 'Keys sent to it: BLENDER_API_TOKEN, GH_PAT']);
    expect(rows[2]).toMatchObject({ installed: false, trustLines: ['Talks to: https://x.test/mcp'] });
    expect(rows[2]!.noAdd).toBeUndefined();
    expect(rows[3]!.noAdd).toBeUndefined();
    expect(rows[4]).toMatchObject({ noAdd: true });
    expect(rows[0]!.noAdd).toBeUndefined();
    expect(JSON.stringify(list(r))).not.toContain('abcdef-token-value');
    expect(JSON.stringify(list(r))).not.toContain(PAT);
  });

  it('Add writes the manifest, moves each key (by look or by name) to the key store as <id>:<VAR>, records trust, and the row is then Installed and hidden from Browse', async () => {
    const r = await room();
    claudeFile(r, SERVERS);
    const got = await installMods(r.env, ['mcp:blender-x']);
    expect((got.body as Row).results).toEqual([{ id: 'mcp:blender-x', ok: true }]);
    const m = manifest(r, 'blender-x');
    expect(m).toMatchObject({ kind: 'mcp-server', id: 'blender-x', label: 'Blender_X', command: 'uvx blender-mcp', env: { BLENDER_HOST: 'localhost' }, keys: [{ env: 'BLENDER_API_TOKEN' }, { env: 'GH_PAT' }] });
    expect(Object.keys(m.env)).toEqual(['BLENDER_HOST']);
    const text = fs.readFileSync(path.join(r.dir, 'mods', 'blender-x', 'mod.json'), 'utf8');
    expect(text).not.toContain('abcdef-token-value');
    expect(text).not.toContain(PAT);
    const secrets = readSecrets(r.dir);
    expect(secrets.get('blender-x:BLENDER_API_TOKEN')).toBe('abcdef-token-value');
    expect(secrets.get('blender-x:GH_PAT')).toBe(PAT);
    const row = list(r).mods.find((x) => x.id === 'blender-x')!;
    expect(row).toMatchObject({ kind: 'mcp-server', trust: 'trusted', installed: true });
    expect(found(r).map((c) => c.id)).not.toContain('mcp:blender-x');
  });

  it('Add takes an http or sse server by its address, and refuses a ${X} in the command, with words', async () => {
    const r = await room();
    claudeFile(r, SERVERS);
    const got = ((await installMods(r.env, ['mcp:remote', 'mcp:old', 'mcp:tpl', 'mcp:bad name!'])).body as Row).results as Row[];
    expect(got.map((x) => x.ok)).toEqual([true, true, false, false]);
    expect(got[2]!.error).toBe("This server's command uses ${X}; add it with the form.");
    expect(manifest(r, 'remote')).toMatchObject({ kind: 'mcp-server', url: 'https://x.test/mcp' });
    expect(manifest(r, 'old')).toMatchObject({ kind: 'mcp-server', url: 'https://x.test/sse' });
    expect(fs.existsSync(path.join(r.dir, 'mods', 'tpl'))).toBe(false);
    expect(readSecrets(r.dir).size).toBe(0);
  });

  it('the first mod added to a fresh home (no Reins folder yet) is written', async () => {
    const r = await room();
    fs.rmSync(r.dir, { recursive: true, force: true });
    expect((await addMcp(r.env, { id: 'first', label: 'First', command: 'node s.js' })).status).toBe(200);
    expect(manifest(r, 'first')).toMatchObject({ kind: 'mcp-server', command: 'node s.js' });
  });

  it('a found server whose id is already installed is hidden', async () => {
    const r = await room();
    claudeFile(r, SERVERS);
    expect((await addMcp(r.env, { id: 'unity-mcp', label: 'Mine', command: 'node s.js' })).status).toBe(200);
    expect(found(r).map((c) => c.id)).not.toContain('mcp:unity-mcp');
    expect(found(r).map((c) => c.id)).toContain('mcp:remote');
  });

  it('addMcp checks, writes the manifest, keeps each key in the key store and records trust; an empty key line stores nothing', async () => {
    const r = await room();
    const ok = await addMcp(r.env, {
      id: 'gh', label: 'GitHub', command: 'node server.js', env: { GITHUB_HOST: 'github.com' }, timeout: 30, tools: ['create_issue'],
      keys: [{ env: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: 'ghp-secret-value-1' }, { env: 'OTHER_KEY' }],
    });
    expect(ok.status).toBe(200);
    expect(JSON.stringify(ok.body)).not.toContain('ghp-secret-value-1');
    expect(manifest(r, 'gh')).toMatchObject({ kind: 'mcp-server', command: 'node server.js', env: { GITHUB_HOST: 'github.com' }, timeout: 30, tools: ['create_issue'], keys: [{ env: 'GITHUB_PERSONAL_ACCESS_TOKEN' }, { env: 'OTHER_KEY' }] });
    expect(fs.readFileSync(path.join(r.dir, 'mods', 'gh', 'mod.json'), 'utf8')).not.toContain('ghp-secret-value-1');
    const secrets = readSecrets(r.dir);
    expect(secrets.get('gh:GITHUB_PERSONAL_ACCESS_TOKEN')).toBe('ghp-secret-value-1');
    expect(secrets.has('gh:OTHER_KEY')).toBe(false);
    expect(list(r).mods.find((x) => x.id === 'gh')).toMatchObject({ trust: 'trusted', trustLines: ['Runs: node server.js', 'Sets: GITHUB_HOST', 'Keys sent to it: GITHUB_PERSONAL_ACCESS_TOKEN, OTHER_KEY'] });
  });

  it('addMcp refuses a bad id, an unknown field, no command, a key-looking env value, a short key, a key in a field and a taken id; nothing is written', async () => {
    const r = await room();
    const base = { id: 'x1', label: 'X', command: 'node s.js' };
    const bad = async (b: Record<string, unknown>, status: number, words?: string) => {
      const got = await addMcp(r.env, b);
      expect(got.status, JSON.stringify(b)).toBe(status);
      if (words) expect(JSON.stringify(got.body)).toContain(words);
    };
    await bad({ ...base, id: 'Bad Id' }, 400, 'The id must be');
    await bad({ ...base, color: 'red' }, 400, 'is not a field');
    await bad({ id: 'x1', label: 'X' }, 400, 'command');
    await bad({ ...base, env: { SECRET_THING: PAT } }, 400, 'looks like a key');
    await bad({ ...base, keys: [{ env: 'A_KEY', value: 'short' }] }, 400, 'at least');
    await bad({ ...base, command: `node ${KEY}` }, 400, 'holds a key');
    await bad({ ...base, keys: [{ env: 'bad name' }] }, 400, 'variable name');
    expect(fs.existsSync(path.join(r.dir, 'mods', 'x1'))).toBe(false);
    expect(readSecrets(r.dir).size).toBe(0);
    expect((await addMcp(r.env, base)).status).toBe(200);
    await bad(base, 409, 'already exists');
  });

  it('addHook writes the manifest, records trust and lists its command line; a bad event, regex or empty command is refused', async () => {
    const r = await room();
    const ok = await addHook(r.env, { id: 'no-rm', label: 'No rm', event: 'PreToolUse', matcher: 'Bash|PowerShell', command: 'node check.js', timeout: 10 });
    expect(ok.status).toBe(200);
    expect(manifest(r, 'no-rm')).toMatchObject({ kind: 'hook', hooks: [{ event: 'PreToolUse', matcher: 'Bash|PowerShell', command: 'node check.js', timeout: 10 }] });
    expect(list(r).mods.find((x) => x.id === 'no-rm')).toMatchObject({ trust: 'trusted', trustLines: ['PreToolUse (Bash|PowerShell): node check.js'] });
    for (const b of [{ event: 'Nope', command: 'x' }, { event: 'Stop', command: 'x', matcher: '(' }, { event: 'Stop', command: '' }, { event: 'Stop', command: 'x', color: 1 }]) {
      expect((await addHook(r.env, { id: 'h2', label: 'H', ...b })).status, JSON.stringify(b)).toBe(400);
    }
    expect(fs.existsSync(path.join(r.dir, 'mods', 'h2'))).toBe(false);
    expect((await addHook(r.env, { id: 'no-rm', label: 'No rm', event: 'Stop', command: 'x' })).status).toBe(409);
  });

  it('the trust prompt of a mod that runs a command lists its command lines; a folder put in by hand needs trust; the import preview says the same', async () => {
    const r = await room();
    const raw = { reins: 1, id: 'hand', kind: 'mcp-server', version: '1.0.0', label: 'Hand', order: 10, command: 'node s.js', env: { A_B: 'x' } };
    fs.mkdirSync(path.join(r.dir, 'mods', 'hand'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, 'mods', 'hand', 'mod.json'), JSON.stringify(raw));
    await r.mods.reload?.();
    const row = list(r).mods.find((x) => x.id === 'hand')!;
    expect(row).toMatchObject({ trust: 'needs-trust', trustLines: ['Runs: node s.js', 'Sets: A_B'] });
    expect(typeof row.hash).toBe('string');
    expect(row.codePrompt).toBe(`${CODE_PROMPT} Runs: node s.js Sets: A_B`);
    const sum = (importPreview(r.env, { reinsMod: 1, files: { 'mod.json': JSON.stringify({ ...raw, id: 'hand2' }) } }).body as Row).summary as Row;
    expect(sum).toMatchObject({ hasCode: true, trusted: false, trustLines: ['Runs: node s.js', 'Sets: A_B'], codePrompt: `${CODE_PROMPT} Runs: node s.js Sets: A_B` });
    expect(typeof sum.hash).toBe('string');
  });

  it('rows carry the status a stub ModEnv.status gives, and none otherwise', async () => {
    const r = await room((m) => (m.id === 'gh' ? { text: 'Running · 6 tools', tone: 'ok' } : undefined));
    await addMcp(r.env, { id: 'gh', label: 'GitHub', command: 'node s.js' });
    const rows = list(r).mods;
    expect(rows.find((x) => x.id === 'gh')!.status).toEqual({ text: 'Running · 6 tools', tone: 'ok' });
    expect(rows.filter((x) => x.id !== 'gh').every((x) => x.status === undefined)).toBe(true);
  });

  it('Remove deletes the folder and the trust; the key stays', async () => {
    const r = await room();
    await addMcp(r.env, { id: 'gh', label: 'GitHub', command: 'node s.js', keys: [{ env: 'GH_TOKEN', value: 'ghp-secret-value-1' }] });
    expect(JSON.parse(fs.readFileSync(path.join(r.dir, 'mod-trust.json'), 'utf8'))).toHaveProperty('gh');
    expect((await removeMod(r.env, 'gh')).status).toBe(200);
    expect(fs.existsSync(path.join(r.dir, 'mods', 'gh'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(r.dir, 'mod-trust.json'), 'utf8'))).not.toHaveProperty('gh');
    expect(readSecrets(r.dir).get('gh:GH_TOKEN')).toBe('ghp-secret-value-1');
    expect(list(r).mods.some((x) => x.id === 'gh')).toBe(false);
  });
});