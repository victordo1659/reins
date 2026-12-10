// W34 M1b: the pool runs `url` servers (Streamable HTTP and legacy SSE) from a local fake; the `mcp-server` kind's `url` rules; `readFound` on an HTTP entry.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { manifestOf, readFound } from '../src/mcp/found.js';
import { createMcpPool, type McpServer } from '../src/mcp/pool.js';
import { kindOf } from '../src/mods/kinds.js';
import { Registry } from '../src/mods/registry.js';
import { usePack } from './pack-helper.js';

usePack();

const TOKEN = 'tok-SECRET-1234567';
let srv: http.Server | undefined;
let dir: string;
const pools: Array<ReturnType<typeof createMcpPool>> = [];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-mcppoolhttp-')); });
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.stopAll()));
  srv?.closeAllConnections();
  await new Promise<void>((r) => (srv ? srv.close(() => r()) : r()));
  srv = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

interface Cfg { endSession?: boolean }
async function boot(cfg: Cfg = {}) {
  const auth: Array<string | undefined> = [];
  let stream: http.ServerResponse | undefined;
  let inits = 0;
  const answer = (b: any) => {
    if (b.method === 'initialize') return { jsonrpc: '2.0', id: b.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 's', version: '1' } } };
    if (b.method === 'tools/list') return { jsonrpc: '2.0', id: b.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } };
    return { jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: `ok ${b.params?.arguments?.x ?? ''}` }] } };
  };
  srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      auth.push(req.headers.authorization);
      if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
      if (req.method === 'GET' && req.url === '/sse') {
        stream = res;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: endpoint\ndata: /messages\n\n');
        return;
      }
      const body = raw ? JSON.parse(raw) : undefined;
      if (req.url === '/messages') {
        res.writeHead(202).end();
        if (body.id !== undefined) stream?.write(`event: message\ndata: ${JSON.stringify(answer(body))}\n\n`);
        return;
      }
      if (cfg.endSession && req.headers['mcp-session-id']) { cfg.endSession = false; res.writeHead(404).end(); return; }
      if (body.id === undefined) { res.writeHead(202).end(); return; }
      if (body.method === 'initialize') inits++;
      res.writeHead(200, { 'content-type': 'application/json', ...(body.method === 'initialize' ? { 'mcp-session-id': `s${inits}` } : {}) }).end(JSON.stringify(answer(body)));
    });
  });
  await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(srv!.address() as AddressInfo).port}`, auth, inits: () => inits };
}

const mkPool = () => {
  const p = createMcpPool({ env: () => ({}), key: (_id, name) => (name === 'TOKEN' ? TOKEN : undefined), redact: (s) => s.replaceAll(TOKEN, '***'), putMedia: async () => { throw new Error('no media'); }, cacheDir: path.join(dir, 'cache') });
  pools.push(p);
  return p;
};
const server = (url: string, over: Partial<McpServer> = {}): McpServer => ({ id: 'web', label: 'Web', url, headers: { Authorization: 'Bearer ${TOKEN}' }, keys: ['TOKEN'], ...over });
const signal = () => new AbortController().signal;

describe('the pool runs a url server', () => {
  for (const [name, path_, transport] of [['Streamable HTTP', '/mcp', 'http'], ['legacy SSE', '/sse', 'sse']] as const) {
    it(`lists and calls tools over ${name}, and fills the header from the key store`, async () => {
      const f = await boot();
      const sv = server(f.base + path_, { transport });
      const pool = mkPool();
      await pool.sync([sv]);
      const seen = await pool.one(dir, 'web', signal());
      expect(seen.tools.map((t) => t.name)).toEqual(['mcp__web__echo']);
      expect((await pool.call(dir, 'mcp__web__echo', { x: 'a' }, signal())).text).toBe('ok a');
      expect(f.auth.every((a) => a === `Bearer ${TOKEN}`)).toBe(true);
      // the token is on no row, no word, no manifest object and no file
      expect(sv.headers).toEqual({ Authorization: 'Bearer ${TOKEN}' });
      expect(JSON.stringify([seen, pool.status('web'), sv])).not.toContain(TOKEN);
      for (const n of fs.readdirSync(path.join(dir, 'cache'))) expect(fs.readFileSync(path.join(dir, 'cache', n), 'utf8')).not.toContain(TOKEN);
    });
  }

  it('says needs-key when a header key has no value', async () => {
    const f = await boot();
    const pool = createMcpPool({ env: () => ({}), key: () => undefined, putMedia: async () => { throw new Error('no'); } });
    pools.push(pool);
    await pool.sync([server(`${f.base}/mcp`)]);
    expect(pool.status('web').state).toBe('needs-key');
    expect(f.auth).toEqual([]);
  });

  it('tries a server whose session ended again at the next tools()', async () => {
    const f = await boot({ endSession: true });
    const pool = mkPool();
    await pool.sync([server(`${f.base}/mcp`, { transport: 'http' })]);
    await pool.one(dir, 'web', signal());
    // the next call finds the session gone (404 with a session id): the connection closes and the slot fails
    await expect(pool.call(dir, 'mcp__web__echo', {}, signal())).rejects.toThrow();
    for (let i = 0; i < 100 && pool.status('web').state === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
    expect(pool.status('web').state).toBe('failed');
    pool.tools(dir); // a url server is started again here, not only at a chat open
    await pool.one(dir, 'web', signal());
    expect(pool.status('web').state).toBe('running');
    expect(f.inits()).toBe(2);
    expect((await pool.call(dir, 'mcp__web__echo', { x: 'b' }, signal())).text).toBe('ok b');
  });
});

describe('the mcp-server kind: url', () => {
  const check = (extra: Record<string, unknown>, base: Record<string, unknown> = { url: 'https://x.test/mcp' }) =>
    kindOf('mcp-server')!.validate({ kind: 'mcp-server', order: 10, ...base, ...extra }, { id: 'w', registry: new Registry() }).join(' ');
  it('good ones pass', () => {
    expect(check({})).toBe('');
    expect(check({ transport: 'sse' }, { url: 'http://localhost:9/sse' })).toBe('');
    expect(check({ headers: { Authorization: 'Bearer ${TOKEN}' }, keys: [{ env: 'TOKEN' }] })).toBe('');
    expect(check({}, { url: 'http://[::1]:8/mcp' })).toBe('');
  });
  it('refuses http to another host, user info, a fragment, a bad transport', () => {
    expect(check({}, { url: 'http://x.test/mcp' })).toContain('https address');
    expect(check({}, { url: 'https://u:p@x.test/mcp' })).toContain('user name');
    expect(check({}, { url: 'https://x.test/mcp#a' })).toContain('# part');
    expect(check({ transport: 'ws' })).toContain('`transport`');
  });
  it('refuses command with url, a literal key, an unlisted hole, a bad header name, too many headers', () => {
    expect(check({ command: 'node x.js' })).toContain('not both');
    expect(check({ headers: { Authorization: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789' } })).toContain('looks like a key');
    expect(check({ headers: { Authorization: 'Bearer ${TOKEN}' } })).toContain('not in `keys`');
    expect(check({ headers: { 'bad name': 'x' } })).toContain('not a valid header name');
    expect(check({ headers: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`X-${i}`, 'v'])) })).toContain('more than 20');
  });
  it('trust lines name the address, the header names and the keys, never a value', () => {
    const lines = kindOf('mcp-server')!.trustLines!({ url: 'https://x.test/mcp', headers: { Authorization: 'Bearer ${TOKEN}' }, keys: [{ env: 'TOKEN' }] } as never);
    expect(lines).toEqual(['Talks to: https://x.test/mcp', 'Sends headers: Authorization', 'Keys sent to it: TOKEN']);
  });
});

describe('readFound on an HTTP entry', () => {
  it('reads url, type and headers; a bearer token moves to the key store as ${VAR}', () => {
    const file = path.join(dir, '.mcp.json');
    fs.writeFileSync(file, JSON.stringify({ mcpServers: {
      remote: { type: 'http', url: 'https://x.test/mcp', headers: { Authorization: 'Bearer abc123', 'X-Team': 'blue' } },
      legacy: { type: 'sse', url: 'https://x.test/sse' },
      bad: { url: 'http://x.test/mcp' },
    } }));
    const [remote, legacy, bad] = readFound(file);
    expect(remote).toMatchObject({ id: 'remote', url: 'https://x.test/mcp', transport: 'http' });
    expect(remote!.refused).toBeUndefined();
    expect(legacy).toMatchObject({ transport: 'sse' });
    expect(legacy!.refused).toBeUndefined();
    expect(bad!.refused).toMatch(/https/);
    const { raw, secrets } = manifestOf(remote!, 'test');
    expect(secrets).toEqual([['REMOTE_TOKEN', 'abc123']]);
    expect(raw).toMatchObject({ kind: 'mcp-server', url: 'https://x.test/mcp', transport: 'http', headers: { Authorization: 'Bearer ${REMOTE_TOKEN}', 'X-Team': 'blue' }, keys: [{ env: 'REMOTE_TOKEN' }] });
    expect(JSON.stringify(raw)).not.toContain('abc123');
    expect(kindOf('mcp-server')!.validate({ ...raw, kind: 'mcp-server' }, { id: 'remote', registry: new Registry() })).toEqual([]);
  });
});
