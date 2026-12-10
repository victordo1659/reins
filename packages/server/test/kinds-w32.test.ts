// W32 T2: the search, delivery and scheduler mod kinds (manifest rules, `registerDelivery`, `registerScheduler`, `activeScheduler`), the W32 settings
// (defaults, refusals, the `desktop.tray` route, the one-time pin merge), and a search mod's key through the key routes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { startMods } from '../src/engines.js';
import { kindOf } from '../src/mods/kinds.js';
import { loadMods } from '../src/mods/loader.js';
import { deleteKey, putKey, type ModEnv } from '../src/mods/actions.js';
import { Registry } from '../src/mods/registry.js';
import type { DeliveryFn, LoadedMod, Mods, RegisteredTool, SchedulerFactory } from '../src/mods/types.js';
import { activeScheduler } from '../src/scheduler-host.js';
import { readSecrets } from '../src/secrets.js';
import { mergeWebPins, readSetting, SETTINGS } from '../src/settings.js';
import { openStore } from '../src/store.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { tempHome } from './mods-harness.js';
import { usePack } from './pack-helper.js';

usePack();

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods');
let h: ReturnType<typeof tempHome>;
let bundledDir: string;
beforeEach(() => {
  h = tempHome();
  bundledDir = path.join(h.home, 'bundled');
  fs.mkdirSync(bundledDir);
});
afterEach(async () => {
  h.cleanup();
  await cleanup();
});

const bundle = (...ids: string[]) => { for (const id of ids) fs.cpSync(path.join(FIX, id), path.join(bundledDir, id), { recursive: true }); };
const load = () => loadMods({ bundledDir, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
const modOf = (mods: Mods, id: string): LoadedMod => mods.mods.find((m) => m.id === id)!;
const code = (...lines: string[]) => `export default function activate(api) { ${lines.join(' ')} }`;
const manifest = (id: string, kind: string, extra: object = {}) => ({ reins: 1, id, kind, version: '1.0.0', label: id, ...extra });
const problems = (kind: string, raw: Record<string, unknown>) => kindOf(kind)!.validate({ ...raw, kind }, { id: String(raw.id ?? 'x'), registry: new Registry() }).join(' ');

const SEARCH = JSON.parse(fs.readFileSync(path.join(FIX, 'toy-search', 'mod.json'), 'utf8')) as Record<string, unknown>;
const search = (over: Record<string, unknown>) => problems('search', { ...SEARCH, ...over });

describe('the search kind', () => {
  it('the toy search mod loads and is recorded under its kind', async () => {
    bundle('toy-search');
    const mods = await load();
    expect(modOf(mods, 'toy-search').problems).toEqual([]);
    expect(mods.registry.get('search', 'toy-search')).toBeDefined();
    expect(modOf(mods, 'toy-search').hasCode).toBe(false);
  });

  it('http to localhost is allowed (searxng); other http, a user name, and a hole other than query and count are refused', () => {
    expect(search({ url: 'http://localhost:8888/search?q={query}&format=json&n={count}', keys: undefined, headers: undefined })).toBe('');
    expect(search({ url: 'http://example.test/s?q={query}' })).toContain('`url` must be an https address');
    expect(search({ url: 'https://u:p@example.test/s?q={query}' })).toContain('no user name or password');
    expect(search({ url: 'https://example.test/s?q={query}&k={key}' })).toContain('only {query} and {count} can be in the address');
    expect(search({ url: 'ftp://example.test/s' })).toContain('`url` must be an https address');
  });

  it('`body` is for POST only and fills only query, count and key; a POST with a JSON body loads', () => {
    expect(search({ body: 'q={query}' })).toContain('`body` goes with `method` "POST"');
    expect(search({ method: 'POST', body: 'q={query}&x={secret}' })).toContain('only {query}, {count} and {key} are filled');
    expect(search({ method: 'POST', body: '{"query": "{query}", "max_results": {count}}' })).toBe('');
    expect(search({ method: 'PUT' })).toContain('`method` must be "GET" or "POST"');
  });

  it('a header that looks like a key, a {key} with no `keys`, and a bad header are refused', () => {
    expect(search({ headers: { 'X-Token': `Bearer sk-${'a1'.repeat(10)}` } })).toContain('holds what looks like a key');
    expect(search({ headers: { 'X-Token': '{other}' } })).toContain('only {key} is filled');
    expect(search({ headers: { 'bad name': 'x' } })).toContain('not a valid header name');
    expect(search({ keys: undefined })).toContain('`{key}` is used but `keys` lists no variable');
    expect(search({ keys: [{ env: 'lower case' }] })).toContain('`env` must be a variable name');
    expect(search({ keys: [{ env: 'A_KEY' }, { env: 'A_KEY' }] })).toContain('listed twice');
  });

  it('`format` must be known, and `results` is required for json and refused for the others', () => {
    expect(search({ format: 'xml' })).toContain('`format` must be one of json, ddg-html, rss');
    expect(search({ results: undefined })).toContain('`results` must be');
    expect(search({ results: { list: 'a', title: 'b', url: 'c' } })).toContain('`results` must be');
    expect(search({ results: { list: 'a b', title: 'b', url: 'c', text: 'd' } })).toContain('dot path');
    expect(search({ format: 'rss' })).toContain('`results` is for the "json" format only');
    expect(search({ format: 'rss', results: undefined, keys: undefined, headers: undefined })).toBe('');
    expect(search({ format: 'ddg-html', results: undefined, method: 'POST', body: 'q={query}', keys: undefined, headers: undefined })).toBe('');
  });

  it('a search mod is data: `main` is refused and `order` is needed', () => {
    expect(search({ main: 'index.js' })).toContain('is data only');
    expect(search({ order: undefined })).toContain('`order` must be a number');
  });
});

describe('a search mod key through the key routes', () => {
  const room = async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, 'mods', 'toy-search'), { recursive: true });
    fs.copyFileSync(path.join(FIX, 'toy-search', 'mod.json'), path.join(dir, 'mods', 'toy-search', 'mod.json'));
    return dir;
  };

  it('PUT /api/mods/<id>/key saves `<id>:<NAME>` and reads back as set; a name the manifest does not list is refused', async () => {
    const dir = await room();
    const w = await bootLoop([], { dir });
    const key = 'brave-test-key-0123456789';
    const r = await w.api('PUT', '/api/mods/toy-search/key', { body: { key, env: 'TOY_SEARCH_API_KEY' } });
    expect(r.status).toBe(200);
    expect(r.json.keyStatus).toEqual({ state: 'set' });
    expect(r.text).not.toContain(key);
    expect(readSecrets(dir).get('toy-search:TOY_SEARCH_API_KEY')).toBe(key);
    expect(readSecrets(dir).has('toy-search')).toBe(false);
    const bad = await w.api('PUT', '/api/mods/toy-search/key', { body: { key, env: 'OTHER_API_KEY' } });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toContain('TOY_SEARCH_API_KEY');
  });

  it('with one key variable the `env` may be left out, and DELETE clears it', async () => {
    const dir = await room();
    const mods = await startMods({ dir, env: {} });
    const env = { home: dir, mods, env: {}, redact: (t: string) => t } as unknown as ModEnv;
    expect((await putKey(env, 'toy-search', { key: 'brave-test-key-0123456789' })).status).toBe(200);
    expect(readSecrets(dir).get('toy-search:TOY_SEARCH_API_KEY')).toBe('brave-test-key-0123456789');
    expect((await deleteKey(env, 'toy-search')).body).toMatchObject({ keyStatus: { state: 'missing' } });
    expect(readSecrets(dir).size).toBe(0);
    mods.dispose();
  });
});

describe('the delivery kind', () => {
  const del = (over: Record<string, unknown>) => problems('delivery', { ...manifest('d', 'delivery'), order: 1, via: 'file', path: '{home}/cron/output/{job}/{time}.md', ...over });

  it('the toy file delivery and an app delivery load as data', async () => {
    bundle('toy-delivery-data');
    h.writeMod('toy-app', manifest('toy-app', 'delivery', { order: 51, via: 'app' }));
    const mods = await load();
    expect(modOf(mods, 'toy-delivery-data').problems).toEqual([]);
    expect(modOf(mods, 'toy-app').problems).toEqual([]);
    expect(mods.registry.get('delivery', 'toy-delivery-data')).toBeDefined();
  });

  it('a data delivery needs a known `via`, and a `file` one a path with only {home}, {job} and {time} and no ..', () => {
    expect(del({ via: 'discord' })).toContain('`via` must be one of app, file');
    expect(del({ path: undefined })).toContain('`path` must be one line');
    expect(del({ path: '{home}/{user}/x.md' })).toContain('only {home}, {job} and {time} are filled');
    expect(del({ path: '{home}/cron/../../x.md' })).toContain('must not hold `..`');
    expect(del({ order: undefined })).toContain('`order` must be a number');
  });

  it('a delivery with code registers its function under its own id; the id is the `via`', async () => {
    h.writeMod('toy-deliver-code', manifest('toy-deliver-code', 'delivery', { main: 'index.js' }), { 'index.js': code('api.registerDelivery(async () => {});') });
    const mods = await load();
    expect(modOf(mods, 'toy-deliver-code').problems).toEqual([]);
    expect(typeof mods.registry.get<DeliveryFn>('delivery-impl', 'toy-deliver-code')).toBe('function');
  });

  it('data and code together are refused, and `registerDelivery` from a data delivery or another kind is refused', async () => {
    expect(del({ main: 'index.js' })).toContain('data (`via`) or code (`main`), not both');
    h.writeMod('toy-cond', manifest('toy-cond', 'condition', { main: 'index.js', order: 1, provides: { conditions: ['toyc'] } }), { 'index.js': code('api.registerDelivery(() => {});') });
    h.writeMod('toy-both', manifest('toy-both', 'delivery', { main: 'index.js', via: 'app' }), { 'index.js': code('api.registerDelivery(() => {});') });
    const mods = await load();
    expect(modOf(mods, 'toy-cond').problems.join(' ')).toContain('`registerDelivery` is for delivery mods with code; this is a condition mod');
    expect(modOf(mods, 'toy-both').problems.join(' ')).toContain('not both');
    expect(mods.registry.get('delivery-impl', 'toy-both')).toBeUndefined();
  });
});

describe('the scheduler kind', () => {
  it('the toy scheduler loads; its factory is kept under its id and its tool joins the tool registry', async () => {
    bundle('toy-scheduler');
    const mods = await load();
    expect(modOf(mods, 'toy-scheduler').problems).toEqual([]);
    expect(typeof mods.registry.get<SchedulerFactory>('scheduler-impl', 'toy-scheduler')).toBe('function');
    expect(mods.registry.get<RegisteredTool>('tool-impl', 'toy_cron')!.mod).toBe('toy-scheduler');
  });

  it('a scheduler is code, its tool names follow the tool rules, and `provides` may be left out', async () => {
    h.writeMod('toy-nocode', manifest('toy-nocode', 'scheduler'));
    h.writeMod('toy-plain', manifest('toy-plain', 'scheduler', { main: 'index.js' }), { 'index.js': code('api.registerScheduler(() => ({ start() {}, stop() {} }));') });
    h.writeMod('toy-read', manifest('toy-read', 'scheduler', { main: 'index.js', order: 1, provides: { tools: ['Read'] } }), { 'index.js': code() });
    const mods = await load();
    expect(modOf(mods, 'toy-nocode').problems.join(' ')).toContain('needs code');
    expect(modOf(mods, 'toy-plain').problems).toEqual([]);
    expect(modOf(mods, 'toy-read').problems.join(' ')).toContain('a name Reins already has');
  });

  it('`registerScheduler` is for scheduler mods only; a tool mod is refused', async () => {
    h.writeMod('toy-tool-bad', manifest('toy-tool-bad', 'tool', { main: 'index.js', order: 1, provides: { tools: ['one'] } }), { 'index.js': code('api.registerScheduler(() => ({}));') });
    expect(modOf(await load(), 'toy-tool-bad').problems.join(' ')).toContain('`registerScheduler` is for scheduler mods; this is a tool mod');
  });

  it('activeScheduler picks an enabled user mod over the bundled one, and gives words when none is installed', async () => {
    expect(activeScheduler(await load())).toEqual({ words: 'No scheduler mod is installed.' });
    bundle('toy-scheduler');
    expect(activeScheduler(await load())).toMatchObject({ id: 'toy-scheduler' });
    h.writeMod('mine', manifest('mine', 'scheduler', { main: 'index.js' }), { 'index.js': code('api.registerScheduler(() => ({ start() {}, stop() {} }));') });
    const mods = await load();
    expect(activeScheduler(mods)).toMatchObject({ id: 'mine' });
    modOf(mods, 'mine').enabled = false;
    expect(activeScheduler(mods)).toMatchObject({ id: 'toy-scheduler' });
  });
});

describe('the W32 settings', () => {
  it('the defaults: every limit is none, the tray is on, auto-approve is off, the web tools are pinned', () => {
    const s = openStore(':memory:');
    expect(['cron.capUsd', 'cron.dayUsd', 'cron.maxMinutes', 'cron.maxRunning'].map((k) => readSetting(s, k as 'cron.capUsd'))).toEqual([0, 0, 0, 0]);
    expect(readSetting(s, 'desktop.tray')).toBe(true);
    expect(readSetting(s, 'autoApprove')).toBe(false);
    expect(readSetting(s, 'cron.deliver')).toEqual(['delivery-app', 'delivery-file']);
    expect(readSetting(s, 'loader.pinned')).toEqual(['tool:web_search', 'tool:web_fetch']);
    expect(readSetting(s, 'loader.webPinned')).toBe(false);
    expect([readSetting(s, 'fetch.search'), readSetting(s, 'fetch.timeoutMs'), readSetting(s, 'fetch.maxBytes'), readSetting(s, 'fetch.minChars'), readSetting(s, 'fetch.browser'), readSetting(s, 'fetch.allowHosts'), readSetting(s, 'fetch.allowPrivate')])
      .toEqual(['', 30_000, 10_485_760, 500, '', [], false]);
    s.close();
  });

  it.each([
    ['autoApprove', 'yes'], ['desktop.tray', 1], ['cron.capUsd', -1], ['cron.capUsd', Number.NaN], ['cron.dayUsd', '5'], ['cron.maxMinutes', 1.5], ['cron.maxMinutes', -1], ['cron.maxRunning', 0.5],
    ['cron.deliver', ['bad id']], ['cron.deliver', ['ok:line\nbreak']], ['cron.deliver', ['discord:' + 'x'.repeat(201)]], ['cron.deliver', 'delivery-app'],
    ['fetch.allowHosts', ['http://x']], ['fetch.allowHosts', Array.from({ length: 51 }, (_, i) => `h${i}`)], ['fetch.allowPrivate', 'true'], ['fetch.timeoutMs', 5], ['fetch.maxBytes', 10], ['fetch.minChars', -1],
    ['loader.webPinned', 'yes'],
  ])('%s refuses %j', (key, value) => {
    expect((SETTINGS as Record<string, { valid(v: unknown): boolean }>)[key]!.valid(value)).toBe(false);
  });

  it.each([
    ['cron.capUsd', 0.5], ['cron.dayUsd', 0], ['cron.maxMinutes', 30], ['cron.maxRunning', 2], ['cron.deliver', ['delivery-file', 'discord:#general', 'delivery-app:x']], ['fetch.allowHosts', ['localhost:3000', '10.0.0.5', '[::1]:8080', 'dev.box']],
    ['desktop.tray', false], ['autoApprove', true], ['fetch.search', 'search-brave'],
  ])('%s takes %j', (key, value) => {
    expect((SETTINGS as Record<string, { valid(v: unknown): boolean }>)[key]!.valid(value)).toBe(true);
  });
});

describe('GET and PUT /api/restore/settings for desktop.tray', () => {
  it('the tray is on by default, the PUT sets it, and a value that is not true or false is refused', async () => {
    const w = await bootLoop();
    expect((await w.api('GET', '/api/restore/settings')).json['desktop.tray']).toBe(true);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'desktop.tray', value: false } })).status).toBe(200);
    expect((await w.api('GET', '/api/restore/settings')).json['desktop.tray']).toBe(false);
    expect(readSetting(w.store, 'desktop.tray')).toBe(false);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'desktop.tray', value: 'off' } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'cron.capUsd', value: 1 } })).status).toBe(400);   // not a Safety setting
  });
});

describe('the one-time web pin merge', () => {
  it('a list saved before W32 gets both web tools once; nothing the user saved is dropped; the marker is set', () => {
    const s = openStore(':memory:');
    s.putSetting('loader.pinned', ['skill:mine']);
    mergeWebPins(s);
    expect(readSetting(s, 'loader.pinned')).toEqual(['skill:mine', 'tool:web_search', 'tool:web_fetch']);
    expect(readSetting(s, 'loader.webPinned')).toBe(true);
    s.close();
  });

  it('a user who removes them after is not given them again', () => {
    const s = openStore(':memory:');
    s.putSetting('loader.pinned', ['skill:mine']);
    mergeWebPins(s);
    s.putSetting('loader.pinned', ['skill:mine']);
    mergeWebPins(s);
    expect(readSetting(s, 'loader.pinned')).toEqual(['skill:mine']);
    s.close();
  });

  it('only the missing one is added, and the 20-pin cap is kept without dropping a saved pin', () => {
    const s = openStore(':memory:');
    s.putSetting('loader.pinned', ['tool:web_search', 'skill:a']);
    mergeWebPins(s);
    expect(readSetting(s, 'loader.pinned')).toEqual(['tool:web_search', 'skill:a', 'tool:web_fetch']);
    const t = openStore(':memory:');
    const full = Array.from({ length: 19 }, (_, i) => `skill:s${i}`);
    t.putSetting('loader.pinned', full);
    mergeWebPins(t);
    expect(readSetting(t, 'loader.pinned')).toEqual([...full, 'tool:web_search']);
    expect(readSetting(t, 'loader.webPinned')).toBe(true);
    s.close();
    t.close();
  });

  it('with no saved list the default has them and only the marker is set', () => {
    const s = openStore(':memory:');
    mergeWebPins(s);
    expect(s.getSetting('loader.pinned')).toBeUndefined();
    expect(readSetting(s, 'loader.pinned')).toEqual(['tool:web_search', 'tool:web_fetch']);
    expect(readSetting(s, 'loader.webPinned')).toBe(true);
    s.close();
  });

  it('the server runs it at start, and a restart does not run it again', async () => {
    const store = openStore(':memory:');
    store.putSetting('loader.pinned', ['skill:mine']);
    const w = await bootLoop([], { store });
    expect(readSetting(store, 'loader.pinned')).toEqual(['skill:mine', 'tool:web_search', 'tool:web_fetch']);
    expect((await w.api('GET', '/api/restore/settings')).json['loader.pinned']).toEqual(['skill:mine', 'tool:web_search', 'tool:web_fetch']);
  });
});
