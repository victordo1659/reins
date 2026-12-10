// The MCP client over HTTP and SSE (W34 M1a): a local server that speaks both transports, driven through `openClient`.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Client, openClient } from '../src/mcp/client.js';
import { httpPipes } from '../src/mcp/http.js';

const FIX = path.join(import.meta.dirname, 'fixtures', 'mcp');
const fixture = (n: string) => fs.readFileSync(path.join(FIX, n), 'utf8');

interface Cfg {
  /** The answer shape for initialize and tools/list. */
  as?: 'json' | 'sse';
  /** The version the server answers in initialize. */
  version?: string;
  /** Answer POST /mcp with this status instead (405: a legacy server). */
  postStatus?: number;
  /** Serve the legacy SSE flow at GET /sse. */
  legacy?: boolean;
  redirect?: boolean;
  /** A tools/call of this name gets a 500. */
  boom?: boolean;
  /** A tools/call of `gone` gets a 404. */
  gone?: boolean;
  initBody?: string;
  /** The legacy event stream is cut when a tools/call arrives. */
  cut?: boolean;
}
interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; body: any }

let srv: http.Server | undefined;
const pipes: Array<ReturnType<typeof httpPipes>> = [];
afterEach(async () => {
  for (const p of pipes.splice(0)) p.kill();
  srv?.closeAllConnections();
  await new Promise<void>((r) => (srv ? srv.close(() => r()) : r()));
  srv = undefined;
});

async function boot(cfg: Cfg = {}) {
  const seen: Seen[] = [];
  let stream: http.ServerResponse | undefined;
  const reply = (res: http.ServerResponse, msg: unknown, headers: Record<string, string> = {}) => {
    if (cfg.as === 'sse') res.writeHead(200, { 'content-type': 'text/event-stream', ...headers }).end(`event: message\ndata: ${JSON.stringify(msg)}\n\n`);
    else res.writeHead(200, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(msg));
  };
  const answer = (b: any): unknown => {
    if (b.method === 'initialize') return { jsonrpc: '2.0', id: b.id, result: { protocolVersion: cfg.version ?? '2025-03-26', capabilities: {}, serverInfo: { name: 's', version: '9.9' } } };
    if (b.method === 'tools/list') return { jsonrpc: '2.0', id: b.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } };
    return { jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: `ok ${b.params?.arguments?.x ?? ''}` }] } };
  };
  srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
      if (req.method === 'GET' && req.url === '/sse' && cfg.legacy) {
        stream = res;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: endpoint\ndata: /messages?s=1\n\n');
        return;
      }
      if (req.url!.startsWith('/messages')) {
        res.writeHead(202).end('Accepted');
        if (cfg.cut && body.method === 'tools/call') { stream?.destroy(); return; }
        stream?.write(`event: message\ndata: ${JSON.stringify(answer(body))}\n\n`);
        return;
      }
      if (cfg.redirect) { res.writeHead(302, { location: '/elsewhere' }).end(); return; }
      if (cfg.postStatus) { res.writeHead(cfg.postStatus).end('no'); return; }
      if (req.headers.authorization === 'Bearer bad') { res.writeHead(401).end('no'); return; }
      if (body.id === undefined) { res.writeHead(202).end(); return; }
      if (body.method === 'tools/call') {
        if (cfg.boom && body.params.name === 'boom') { res.writeHead(500).end('broken'); return; }
        if (cfg.gone && body.params.name === 'gone') { res.writeHead(404).end(); return; }
      }
      if (body.method === 'initialize' && cfg.initBody !== undefined) {
        res.writeHead(200, { 'content-type': cfg.as === 'sse' ? 'text/event-stream' : 'application/json', 'mcp-session-id': 'sess-1' }).end(cfg.initBody);
        return;
      }
      reply(res, answer(body), body.method === 'initialize' ? { 'mcp-session-id': 'sess-1' } : {});
    });
  });
  await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv!.address() as AddressInfo).port}`;
  return { base, seen };
}

const connect = (url: string, extra: { transport?: 'http' | 'sse'; headers?: Record<string, string>; maxLine?: number } = {}): { client: Promise<Client>; io: ReturnType<typeof httpPipes> } => {
  const io = httpPipes({ url, headers: {}, signal: new AbortController().signal, maxLine: 1 << 20, label: 'Fake', ...extra });
  pipes.push(io);
  return { client: openClient(io, new AbortController().signal, {}, extra.maxLine), io };
};
const until = async (f: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};
const text = (a: { content: Array<{ text?: string }> }) => a.content[0]?.text;

describe('Streamable HTTP', () => {
  it('initializes, lists tools and calls them from JSON bodies; the 202 is nothing', async () => {
    const { base, seen } = await boot();
    const c = await connect(`${base}/mcp`).client;
    expect(c.serverVersion).toBe('9.9');
    expect(c.tools.map((t) => t.name)).toEqual(['echo']);
    expect(text(await c.call('echo', { x: 'a' }))).toBe('ok a');
    expect(seen.find((s) => s.body?.method === 'notifications/initialized')).toBeTruthy();
    expect(seen[0]!.headers.accept).toBe('application/json, text/event-stream');
  });

  it('reads SSE bodies', async () => {
    const { base } = await boot({ as: 'sse' });
    const c = await connect(`${base}/mcp`).client;
    expect(c.tools.map((t) => t.name)).toEqual(['echo']);
    expect(text(await c.call('echo', { x: 'b' }))).toBe('ok b');
  });

  it('sends back the session id and the protocol version the server answered', async () => {
    const { base, seen } = await boot({ version: '2025-03-26' });
    const c = await connect(`${base}/mcp`).client;
    await c.call('echo', {});
    const call = seen.find((s) => s.body?.method === 'tools/call')!;
    expect(call.headers['mcp-session-id']).toBe('sess-1');
    expect(call.headers['mcp-protocol-version']).toBe('2025-03-26');
    expect(seen[0]!.headers['mcp-session-id']).toBeUndefined();
  });

  it('sends the headers it was given', async () => {
    const { base, seen } = await boot();
    await connect(`${base}/mcp`, { headers: { 'X-Org-Id': 'o1' } }).client;
    expect(seen[0]!.headers['x-org-id']).toBe('o1');
  });

  it('a 500 on one call rejects that call at once, and the next call works', async () => {
    const { base } = await boot({ boom: true });
    const c = await connect(`${base}/mcp`).client;
    await expect(Promise.race([c.call('boom', {}), new Promise((_, no) => setTimeout(() => no(new Error('hung')), 2000))])).rejects.toThrow(/answered 500/);
    expect(text(await c.call('echo', { x: 'n' }))).toBe('ok n');
  });

  it('a 404 with a session id closes the connection', async () => {
    const { base } = await boot({ gone: true });
    const { client, io } = connect(`${base}/mcp`);
    const c = await client;
    const closed = new Promise<void>((r) => io.on('close', () => r()));
    await expect(c.call('gone', {})).rejects.toThrow();
    await closed;
    expect(c.stderrTail).toContain('ended the session (404)');
  });

  it('DELETE with the session id at kill', async () => {
    const { base, seen } = await boot();
    const { client, io } = connect(`${base}/mcp`);
    await client;
    io.kill();
    await until(() => seen.some((s) => s.method === 'DELETE'));
    expect(seen.find((s) => s.method === 'DELETE')!.headers['mcp-session-id']).toBe('sess-1');
  });

  it('refuses a redirect', async () => {
    const { base } = await boot({ redirect: true });
    await expect(connect(`${base}/mcp`).client).rejects.toThrow(/could not be reached/);
  });

  it('a 401 gives the OAuth words and closes', async () => {
    const { base } = await boot();
    const { client, io } = connect(`${base}/mcp`, { headers: { Authorization: 'Bearer bad' } });
    const closed = new Promise<void>((r) => io.on('close', () => r()));
    const e = await client.catch((x) => x);
    await closed;
    expect(e.stderrTail).toContain('MCP server Fake refused the sign-in (401). If it uses OAuth, Reins cannot sign in to it yet');
  });

  it('parses the P0 fixtures (JSON and SSE)', async () => {
    for (const [as, n] of [['json', 'deepwiki-init.json'], ['sse', 'deepwiki-init.sse'], ['sse', 'exa-init.sse']] as const) {
      const { base } = await boot({ as, initBody: fixture(n) });
      const c = await connect(`${base}/mcp`).client;
      expect(c.serverVersion, n).toMatch(/^\d/);
      pipes.splice(0).forEach((p) => p.kill());
      srv?.closeAllConnections();
      await new Promise<void>((r) => srv!.close(() => r()));
      srv = undefined;
    }
  });
});

describe('legacy SSE', () => {
  it('follows the endpoint event and reads answers from the stream', async () => {
    const { base, seen } = await boot({ legacy: true });
    const c = await connect(`${base}/sse`, { transport: 'sse' }).client;
    expect(c.tools.map((t) => t.name)).toEqual(['echo']);
    expect(text(await c.call('echo', { x: 's' }))).toBe('ok s');
    expect(seen.filter((s) => s.url === '/messages?s=1' && s.method === 'POST').length).toBeGreaterThan(2);
  });

  it('a stream that drops after the endpoint rejects the waiting call', async () => {
    const { base } = await boot({ legacy: true, cut: true });
    const c = await connect(`${base}/sse`, { transport: 'sse' }).client;
    const r = await Promise.race([c.call('echo', {}).then(() => 'answered', (e: Error) => e.message), new Promise((ok) => setTimeout(() => ok('hung'), 2000))]);
    expect(r).not.toBe('hung');
  });

  it('with no transport given, a 405 to the first POST falls back to SSE', async () => {
    const { base, seen } = await boot({ legacy: true, postStatus: 405 });
    // the legacy server has one address: POST /sse is the 405, GET /sse is the stream
    const c = await connect(`${base}/sse`).client;
    expect(c.tools.map((t) => t.name)).toEqual(['echo']);
    expect(seen[0]!.method).toBe('POST');
    expect(seen.some((s) => s.method === 'GET')).toBe(true);
  });
});
