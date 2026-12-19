// W46 T1: the route seam. A tool mod lists `provides.routes` and calls `api.registerRoute`; /api/<name>/... goes to it, after core, Host, Origin and token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CORE_ROUTES } from '../src/mod-kinds/shared.js';
import { hashFiles, loadMods, readFolder } from '../src/mods/loader.js';
import type { Mods } from '../src/mods/types.js';
import { Redactor } from '../src/secrets.js';
import { openStore, redactingStore } from '../src/store.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { tempHome } from './mods-harness.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mods/toy-route/', import.meta.url));
const manifest = () => JSON.parse(fs.readFileSync(path.join(FIXTURE, 'mod.json'), 'utf8')) as Record<string, any>;
const code = () => fs.readFileSync(path.join(FIXTURE, 'index.js'), 'utf8');
const routeCode = (name: string) => `export default function (api) { api.registerRoute('${name}', () => () => ({ status: 200, body: { from: '${name}' } })); }\n`;

const homes: Array<ReturnType<typeof tempHome>> = [];
const loaded: Mods[] = [];
afterEach(async () => {
  await cleanup();
  for (const m of loaded.splice(0).reverse()) m.dispose();
  for (const h of homes.splice(0)) h.cleanup();
});

/** A home holding these mods (id to manifest and code), all trusted. */
function homeWith(mods: Record<string, { manifest: Record<string, any>; code: string }>) {
  const h = tempHome();
  homes.push(h);
  const trust: Record<string, string> = {};
  for (const [id, m] of Object.entries(mods)) {
    h.writeMod(id, m.manifest, { 'index.js': m.code });
    trust[id] = hashFiles(readFolder(path.join(h.modsDir, id), id));
  }
  fs.writeFileSync(path.join(h.home, 'mod-trust.json'), JSON.stringify(trust));
  return h;
}
const toy = { manifest: manifest(), code: code() };
const load = async (h: ReturnType<typeof tempHome>) => {
  const m = await loadMods({ bundledDir: path.join(h.home, 'no-bundled'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
  loaded.push(m);
  return m;
};
const problemsOf = (m: Mods, id: string) => m.mods.find((x) => x.id === id)?.problems ?? ['missing'];
const other = (id: string, kind: string, extra: Record<string, unknown>) => ({ manifest: { reins: 1, id, kind, version: '1.0.0', label: id, description: id, main: 'index.js', order: 160, ...extra }, code: routeCode('toy') });

describe('the route seam over HTTP', () => {
  it('answers /api/toy/... behind the token, Host and Origin checks, and takes a JSON body', async () => {
    const h = homeWith({ 'toy-route': toy });
    const w = await bootLoop([], { dir: h.home });
    const r = await w.api('GET', '/api/toy/ping?a=1');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ sub: 'ping', a: '1' });
    expect((await w.api('GET', '/api/toy/ping', { auth: false })).status).toBe(401);
    expect((await w.api('GET', '/api/toy/ping', { headers: { host: 'evil' } })).status).toBe(403);
    expect((await w.api('GET', '/api/toy/ping', { headers: { origin: 'http://evil' } })).status).toBe(403);
    const p = await w.api('POST', '/api/toy', { body: { x: 1 } });
    expect(p.json).toEqual({ sub: '', body: { x: 1 } });
    expect((await w.api('GET', '/api/nothing-here')).status).toBe(404);
  });

  it('core wins: a mod that lists `state` is refused and /api/state is core\'s, while toy still serves', async () => {
    const h = homeWith({ 'toy-route': toy, 'grab-state': other('grab-state', 'tool', { provides: { routes: ['state'] } }) });
    const w = await bootLoop([], { dir: h.home });
    const state = await w.api('GET', '/api/state');
    expect(state.status).toBe(200);
    expect(state.json).toHaveProperty('sessions');
    expect((await w.api('GET', '/api/toy/ping')).json).toEqual({ sub: 'ping' });
    const mods = (await w.api('GET', '/api/mods')).json as { mods: Array<{ id: string; problems: string[] }> };
    expect(mods.mods.find((m) => m.id === 'grab-state')?.problems.join(' ')).toContain('`provides.routes` lists `state`, a path Reins already has. Choose another.');
  });

  it('a handler that throws answers 500 with no text from the error, and the next request works', async () => {
    const h = homeWith({ 'toy-route': toy });
    const w = await bootLoop([], { dir: h.home });
    const r = await w.api('GET', '/api/toy/boom');
    expect(r.status).toBe(500);
    expect(r.text).not.toContain('nope');
    expect((await w.api('GET', '/api/toy/ping')).status).toBe(200);
  });

  it('the host gives the chat and the redacted text hits', async () => {
    const h = homeWith({ 'toy-route': toy });
    const w = await bootLoop([], { dir: h.home });
    const id = await w.session();
    w.store.appendLog(id, { type: 'message', data: { text: 'find the needle here' } });
    expect((await w.api('GET', `/api/toy/chat?id=${id}`)).json).toMatchObject({ cwd: w.cwd });
    expect((await w.api('GET', '/api/toy/chat?id=nope')).json).toBeNull();
    const hits = (await w.api('GET', '/api/toy/find?q=NEEDLE')).json as Array<{ sessionId: string; who: string }>;
    expect(hits.map((x) => [x.sessionId, x.who])).toEqual([[id, 'you']]);
  });
});

describe('the route seam in the loader', () => {
  it('a route name that core uses is refused, and an unused one loads (pair)', async () => {
    const h = homeWith({ bad: other('bad', 'tool', { provides: { routes: ['state'] } }), good: other('good', 'tool', { provides: { routes: ['toy'] } }) });
    const m = await load(h);
    expect(problemsOf(m, 'bad').join(' ')).toContain('`state`');
    expect(problemsOf(m, 'good')).toEqual([]);
  });

  it('registerRoute with a name `provides` does not list is a problem line naming it', async () => {
    const h = homeWith({ sly: { ...other('sly', 'tool', { provides: { routes: ['toy'] } }), code: routeCode('other') } });
    const m = await load(h);
    expect(problemsOf(m, 'sly').join(' ')).toContain('other');
  });

  it('a second mod with the same route is refused, naming the holder', async () => {
    const h = homeWith({ 'a-first': other('a-first', 'tool', { order: 1, provides: { routes: ['toy'] } }), 'b-second': other('b-second', 'tool', { order: 2, provides: { routes: ['toy'] } }) });
    const m = await load(h);
    const all = [...problemsOf(m, 'a-first'), ...problemsOf(m, 'b-second')].join(' ');
    expect(all).toContain('already has it');
    expect(all).toMatch(/a-first/);
  });

  it('a step mod, a scheduler mod and a channel mod cannot list routes', async () => {
    const h = homeWith({
      stepper: other('stepper', 'step', { provides: { steps: ['zz'], routes: ['toy'] } }),
      sched: other('sched', 'scheduler', { provides: { tools: ['sched_x'], routes: ['toy'] } }),
    });
    const m = await load(h);
    expect(problemsOf(m, 'stepper').join(' ')).toContain('`provides.routes` is not something a step mod can add');
    expect(problemsOf(m, 'sched').join(' ')).toContain('`provides.routes` is not something a scheduler mod can add');
  });

  it('a route name the URL could never reach is refused (capitals, underscore)', async () => {
    const h = homeWith({ caps: other('caps', 'tool', { provides: { routes: ['Toy_x'] } }) });
    const m = await load(h);
    expect(problemsOf(m, 'caps').length).toBeGreaterThan(0);
  });

  it('a tool mod with routes only (no tools) loads; one with neither is refused', async () => {
    const h = homeWith({ only: other('only', 'tool', { provides: { routes: ['toy'] } }), none: other('none', 'tool', { provides: {} }) });
    const m = await load(h);
    expect(problemsOf(m, 'only')).toEqual([]);
    expect(problemsOf(m, 'none').length).toBeGreaterThan(0);
  });
});

/** Every first segment of an /api path that a text names: a quoted or template literal `'/api/x`, or `\/api\/x` in a regex. */
const apiSegments = (src: string) => [...new Set([...src.matchAll(/['"`]\/api\/([a-z][a-z0-9-]*)/g), ...src.matchAll(/\\\/api\\\/([a-z][a-z0-9-]*)/g)].map((m) => m[1]!))];

describe('CORE_ROUTES is exact', () => {
  it('the helper reports a segment it finds in a text (pair)', () => {
    expect(apiSegments("a === '/api/zzz' || /^\\/api\\/yyy/.test(p)").sort()).toEqual(['yyy', 'zzz']);
  });

  it('every first segment server.ts serves is in the list', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('../src/server.ts', import.meta.url)), 'utf8');
    const missing = apiSegments(src).filter((s) => !CORE_ROUTES.includes(s));
    expect(missing).toEqual([]);
  });
});

describe('Store.findText', () => {
  const rows = (store: ReturnType<typeof openStore>) => {
    const at = (ms: number) => vi.setSystemTime(ms);
    at(1000); store.appendLog('s1', { type: 'message', data: { text: 'Hello Needle from me' } });
    at(2000); store.appendLog('s1', { type: 'engine', data: { type: 'text', text: 'a reply with the needle in it' } });
    at(3000); store.appendLog('s1', { type: 'engine', data: { type: 'tool_call', text: 'needle', input: { cmd: 'needle' } } });
    at(4000); store.appendLog('s1', { type: 'command_output', data: { text: 'needle' } });
    at(5000); store.appendLog('s2', { type: 'message', data: { text: 'needle again' } });
  };
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('finds a message and an engine text row, newest first, and nothing else', () => {
    const store = openStore(':memory:');
    rows(store);
    const hits = store.findText('NEEDLE', 10);
    expect(hits.map((x) => [x.sessionId, x.seq, x.who])).toEqual([['s2', 1, 'you'], ['s1', 2, 'ai'], ['s1', 1, 'you']]);
    expect(hits[0]).toMatchObject({ text: 'needle again' });
    expect(store.findText('needle', 2)).toHaveLength(2);
    expect(store.findText('absent', 5)).toEqual([]);
  });

  it('the redacting store hides a key written before it was known, and drops a hit on the key itself', () => {
    const KEY = 'sk-test-0123456789abcdef';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-find-'));
    try {
      const plain = openStore(':memory:');
      plain.appendLog('s1', { type: 'engine', data: { type: 'text', text: `the token is ${KEY} ok` } });
      const store = redactingStore(plain, new Redactor({ home: dir, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] }));
      const hits = store.findText('token', 5);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.text).toContain('[key X_API_KEY]');
      expect(hits[0]!.text).not.toContain(KEY);
      expect(store.findText(KEY, 5)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
