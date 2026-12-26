// W24 T6b: the add routes for the two kinds that run a command (`POST /api/mods/mcp`, `POST /api/mods/hook`) and the state words of their rows
// (`GET /api/mods`), through a real server over HTTP on a temp Reins folder. No network.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { keyEnvNames, makeEngineFrom, startMods } from '../src/engines.js';
import { Redactor, readSecrets, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type Store } from '../src/store.js';
import type { Mods } from '../src/mods/types.js';
import { PROBE } from './http-helpers.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/mcp-fake.mjs', import.meta.url));
const KEY = 'sk-test-0123456789abcdef';
const rm = (d: string) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left for the OS */ } };

interface Res { status: number; json: any; text: string }
interface World { root: string; dir: string; proj: string; mods: Mods; store: Store; srv: Server; call: (method: string, url: string, body?: unknown) => Promise<Res> }
const worlds: World[] = [];
afterEach(async () => { for (const w of worlds.splice(0)) { await w.srv.close(); w.store.close(); w.mods.dispose(); rm(w.root); } });

async function boot(before?: (dir: string) => void): Promise<World> {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-mcp-routes-')));
  const dir = path.join(root, '.reins');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(proj);
  before?.(dir);
  setKey(dir, 'claude-sub', KEY); // a login the server finds, so a chat can open
  const mods = await startMods({ dir, env: {} });
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => keyEnvNames(mods) });
  const send = makeSend({ secrets: () => readSecrets(dir), env: {}, redactor, consent: () => true });
  const store = openStore(':memory:');
  const srv = await startServer({
    store, dir, mods, env: {}, catalogDir: path.join(root, 'no-catalog'), redactor, send, consent: () => undefined, probe: async () => PROBE,
    makeEngine: makeEngineFrom(mods, { env: {}, home: dir, send }),
  });
  const call: World['call'] = (method, url, body) => new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request({
      host: '127.0.0.1', port: srv.port, path: url, method, agent: false,
      headers: { authorization: `Bearer ${srv.token}`, ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (text += d));
      res.on('end', () => { let json: unknown; try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; } resolve({ status: res.statusCode ?? 0, json, text }); });
    });
    req.on('error', reject);
    req.end(payload);
  });
  const w: World = { root, dir, proj, mods, store, srv, call };
  worlds.push(w);
  return w;
}

const rowOf = async (w: World, id: string) => ((await w.call('GET', '/api/mods')).json.mods as any[]).find((m) => m.id === id);
/** Polls the list until the row's status says `text` (a server starts after the chat opens). */
async function statusIs(w: World, id: string, text: string) {
  let last: unknown;
  for (let i = 0; i < 200; i++) {
    last = (await rowOf(w, id))?.status;
    if ((last as { text?: string } | undefined)?.text === text) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(last).toMatchObject({ text });
}
const nodeLine = `"${process.execPath}" "${FIXTURE}"`;

describe('POST /api/mods/mcp', () => {
  it('adds a server, records trust; a key line with no key says "Needs a key", one with its key says "Starts when needed"', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/mcp', { id: 'fake', label: 'Fake', command: nodeLine, keys: [{ env: 'MCP_FAKE_KEY' }] });
    expect(r.status).toBe(200);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'fake', 'mod.json'))).toBe(true);
    expect(await rowOf(w, 'fake')).toMatchObject({ kind: 'mcp-server', trust: 'trusted', status: { text: 'Needs a key', tone: 'warn' } });
    // A server added with its key: the key goes to the key store, never into the file.
    const again = await w.call('POST', '/api/mods/mcp', { id: 'keyed', command: nodeLine, keys: [{ env: 'MCP_FAKE_KEY', value: 'fake-key-0123456789abcdef' }] });
    expect(again.status).toBe(200);
    expect(readSecrets(w.dir).get('keyed:MCP_FAKE_KEY')).toBe('fake-key-0123456789abcdef');
    expect(fs.readFileSync(path.join(w.dir, 'mods', 'keyed', 'mod.json'), 'utf8')).not.toContain('fake-key-0123456789abcdef');
    expect(await rowOf(w, 'keyed')).toMatchObject({ trust: 'trusted', status: { text: 'Starts when needed', tone: 'ok' } });
  });

  it('a server whose manifest is refused (an id with _) says it will not start, and names why', async () => {
    const w = await boot((dir) => {
      fs.mkdirSync(path.join(dir, 'mods', 'bad_id'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'mods', 'bad_id', 'mod.json'), JSON.stringify({ reins: 1, id: 'bad_id', version: '1.0.0', kind: 'mcp-server', label: 'Bad', command: nodeLine }));
    });
    const row = await rowOf(w, 'bad_id');
    expect(row.status).toEqual({ text: 'Will not start: see the problem', tone: 'warn' });
    expect(JSON.stringify(row.problems)).toContain('lowercase letters, digits and dashes');
  });

  it('refuses a bad body with words and writes nothing', async () => {
    const w = await boot();
    const none = await w.call('POST', '/api/mods/mcp', { id: 'x' });
    expect(none.status).toBe(400);
    expect(none.json.error).toEqual(expect.any(String));
    const other = await w.call('POST', '/api/mods/mcp', { id: 'x', command: 'node s.js', nope: 1 });
    expect(other.status).toBe(400);
    expect((await w.call('POST', '/api/mods/mcp', { id: 'x', command: 'node s.js', env: { A: 'sk-test-0123456789abcdef' } })).status).toBe(400);
    expect(fs.existsSync(path.join(w.dir, 'mods', 'x'))).toBe(false);
  });

  it('a chat opening in a folder starts the server: the row says "Running · N tools"; a server that cannot start says "Failed to start"', async () => {
    const w = await boot();
    expect((await w.call('POST', '/api/mods/mcp', { id: 'fake', command: nodeLine })).status).toBe(200);
    expect((await w.call('POST', '/api/mods/mcp', { id: 'broken', command: `"${process.execPath}" -e "process.exit(3)"` })).status).toBe(200);
    expect((await w.call('POST', '/api/sessions', { cwd: w.proj, engine: 'claude-sub' })).status).toBe(200);
    await statusIs(w, 'fake', 'Running · 6 tools');
    for (let i = 0; i < 200 && (await rowOf(w, 'broken'))?.status?.tone !== 'warn'; i++) await new Promise((r) => setTimeout(r, 50));
    expect((await rowOf(w, 'broken')).status).toEqual({ text: expect.stringMatching(/^Failed to start: ./), tone: 'warn' });
  });

  it('W58: a server that stops while idle writes one row in the chat that used it, none in the other, and the row says Stopped', async () => {
    const w = await boot();
    expect((await w.call('POST', '/api/mods/mcp', { id: 'fake', command: `${nodeLine} --exit-in 4` })).status).toBe(200);
    const open = async () => (await w.call('POST', '/api/sessions', { cwd: w.proj, engine: 'claude-sub' })).json.id as string;
    const used = await open();
    const other = await open();
    await statusIs(w, 'fake', 'Running · 6 tools');
    w.store.appendLog(used, { type: 'engine', data: { type: 'tool_call', tool: 'reins_call', input: { name: 'mcp__fake__echo' } } });
    const watches = (id: string) => w.store.readLog(id).filter((r) => r.type === 'watch').map((r) => (r.data as { words: string }).words);
    for (let i = 0; i < 300 && watches(used).length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(watches(used)).toEqual(['MCP server fake stopped. Its last line was: fake server gave up. Reins starts it again with the next message.']);
    expect(watches(other)).toEqual([]);
    expect((await rowOf(w, 'fake')).status).toEqual({ text: 'Stopped: fake server gave up', tone: 'warn' });
  });
});

describe('POST /api/mods/hook', () => {
  it('adds a hook, records trust, and the row counts its hooks', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/hook', { id: 'no-rm', label: 'No rm', event: 'PreToolUse', matcher: 'Bash|PowerShell', command: 'node check.js' });
    expect(r.status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(w.dir, 'mods', 'no-rm', 'mod.json'), 'utf8'))).toMatchObject({ kind: 'hook', hooks: [{ event: 'PreToolUse', matcher: 'Bash|PowerShell', command: 'node check.js' }] });
    expect(await rowOf(w, 'no-rm')).toMatchObject({ kind: 'hook', trust: 'trusted', status: { text: '1 hook', tone: 'ok' } });
  });

  it('refuses a bad event and writes nothing', async () => {
    const w = await boot();
    const r = await w.call('POST', '/api/mods/hook', { id: 'bad', event: 'Nope', command: 'node check.js' });
    expect(r.status).toBe(400);
    expect(r.json.error).toEqual(expect.any(String));
    expect(fs.existsSync(path.join(w.dir, 'mods', 'bad'))).toBe(false);
  });
});

describe('the other rows', () => {
  it('a mod of another kind has no status', async () => {
    const w = await boot();
    const rows = (await w.call('GET', '/api/mods')).json.mods as any[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((m) => m.kind !== 'mcp-server' && m.kind !== 'hook').every((m) => m.status === undefined)).toBe(true);
  });
});
