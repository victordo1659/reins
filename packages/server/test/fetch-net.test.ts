// W32 F1: the safe GET. Every network case runs against a local server; names resolve through an injected lookup, so nothing leaves this machine.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBlocked, KEY_URL_WORDS, maskUrl, PRIVATE_WORDS, safeGet, type GetOpts } from '../src/mods/fetch/net.js';

const servers: http.Server[] = [];
async function serve(handler: http.RequestListener, host = '127.0.0.1'): Promise<{ port: number; hits: () => number; closed: () => number }> {
  let hits = 0, closed = 0;
  const s = http.createServer((req, res) => { hits++; handler(req, res); });
  s.on('connection', (sock) => sock.on('close', () => closed++));
  await new Promise<void>((r) => s.listen(0, host, r));
  servers.push(s);
  return { port: (s.address() as AddressInfo).port, hits: () => hits, closed: () => closed };
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise((r) => s.close(r)); }
});

const opts = (o: Partial<GetOpts> = {}): GetOpts => ({ timeoutMs: 5000, maxBytes: 1_000_000, allowHosts: [], allowPrivate: false, has: () => false, ...o });
const ok = (_: http.IncomingMessage, res: http.ServerResponse) => { res.end('hello'); };
const until = async (f: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); };

describe('private addresses', () => {
  it('an IP literal is refused before any request: dotted, IPv6 and the decimal form', async () => {
    const s = await serve(ok);
    for (const host of [`127.0.0.1:${s.port}`, `[::1]:${s.port}`, `2130706433:${s.port}`]) {
      await expect(safeGet(`http://${host}/`, opts())).rejects.toThrow(PRIVATE_WORDS);
    }
    expect(s.hits()).toBe(0);
  });

  it('the same server passes through allowHosts, with the address that was connected to', async () => {
    const s = await serve(ok);
    const r = await safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: [`127.0.0.1:${s.port}`] }));
    expect(r.status).toBe(200);
    expect(r.bytes.toString()).toBe('hello');
    expect(r.ip).toBe('127.0.0.1');
    expect(r.finalUrl).toBe(`http://127.0.0.1:${s.port}/`);
    await expect(safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: ['127.0.0.1:1'] }))).rejects.toThrow(PRIVATE_WORDS); // another port is not allowed
    expect((await safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: ['127.0.0.1'] }))).status).toBe(200);
  });

  it('a name whose lookup answers a private address is refused, every address checked', async () => {
    const s = await serve(ok);
    for (const address of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '::1', '::ffff:192.168.1.1', '::ffff:c0a8:101', 'fd00::1']) {
      const lookup = async () => [{ address, family: address.includes(':') ? 6 : 4 }];
      await expect(safeGet(`http://evil.test:${s.port}/`, opts({ lookup })), address).rejects.toThrow(PRIVATE_WORDS);
    }
    // one bad address among good ones is enough
    await expect(safeGet(`http://evil.test:${s.port}/`, opts({ lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }] }))).rejects.toThrow(PRIVATE_WORDS);
    expect(s.hits()).toBe(0);
  });

  it('a public answer is not blocked, and the connection goes to the address the lookup gave', async () => {
    for (const a of ['93.184.216.34', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946']) expect(isBlocked(a), a).toBe(false);
    for (const a of ['100.64.0.1', '172.16.5.5', '192.168.0.1', '0.0.0.0', '224.0.0.1', 'fe80::1', '::ffff:7f00:1', '::7f00:1', '::127.0.0.1', '::a00:1', '::ffff:0:7f00:1', '64:ff9b:1::7f00:1', '2002:c0a8:101::', 'fec0::1', 'not an address']) expect(isBlocked(a), a).toBe(true);
    const s = await serve(ok); // the lookup sends the name to this server; allowHosts lets it through
    const r = await safeGet(`http://docs.test:${s.port}/`, opts({ allowHosts: ['docs.test'], lookup: async () => [{ address: '127.0.0.1', family: 4 }] }));
    expect(r.bytes.toString()).toBe('hello');
  });

  it('a redirect to a private host is refused, a literal and a name', async () => {
    const lit = await serve((_, res) => { res.writeHead(302, { location: 'http://10.0.0.5/admin' }).end(); });
    const named = await serve((_, res) => { res.writeHead(302, { location: 'http://inner.test/x' }).end(); });
    const allow = (p: number) => ({ allowHosts: [`127.0.0.1:${p}`] });
    await expect(safeGet(`http://127.0.0.1:${lit.port}/`, opts(allow(lit.port)))).rejects.toThrow(PRIVATE_WORDS);
    await expect(safeGet(`http://127.0.0.1:${named.port}/`, opts({ ...allow(named.port), lookup: async () => [{ address: '10.1.2.3', family: 4 }] }))).rejects.toThrow(PRIVATE_WORDS);
  });

  it('five redirects pass, six are refused', async () => {
    const s = await serve((req, res) => {
      const n = Number(/\/r(\d+)/.exec(req.url ?? '')?.[1] ?? NaN);
      if (Number.isNaN(n)) return void res.end('end');
      res.writeHead(302, { location: n >= 9 ? '/' : `/r${n + 1}` }).end();
    });
    const o = opts({ allowHosts: [`127.0.0.1:${s.port}`] });
    // /r5 -> /r6 -> ... : the count is the redirects followed, so start where 5 are left
    const redirectsToEnd = (n: number) => safeGet(`http://127.0.0.1:${s.port}/r${9 - n + 1}`, o);
    expect((await redirectsToEnd(5)).bytes.toString()).toBe('end');
    await expect(redirectsToEnd(6)).rejects.toThrow('redirects too many times');
  });

  it('what the caller set does not follow a redirect to another site; a POST becomes a GET', async () => {
    let seen: http.IncomingHttpHeaders = {}, method = '';
    const b = await serve((req, res) => { seen = req.headers; method = req.method ?? ''; res.end('b'); });
    const a = await serve((_, res) => { res.writeHead(302, { location: `http://127.0.0.1:${b.port}/` }).end(); });
    await safeGet(`http://127.0.0.1:${a.port}/`, opts({ method: 'POST', body: 'q=1', headers: { 'X-Token': 'secret-value' }, allowHosts: [`127.0.0.1:${a.port}`, `127.0.0.1:${b.port}`] }));
    expect(seen['x-token']).toBeUndefined();
    expect(method).toBe('GET');
  });

  it('a 307 or 308 does not carry a request body to another site', async () => {
    for (const code of [307, 308]) {
      let got = '';
      const b = await serve((req, res) => { req.on('data', (d) => { got += d; }); req.on('end', () => res.end('b')); });
      const a = await serve((req, res) => { req.resume(); res.writeHead(code, { location: `http://127.0.0.1:${b.port}/` }).end(); });
      const allow = [`127.0.0.1:${a.port}`, `127.0.0.1:${b.port}`];
      await expect(safeGet(`http://127.0.0.1:${a.port}/`, opts({ method: 'POST', body: '{"key":"k"}', allowHosts: allow }))).rejects.toThrow('request body to another site');
      expect(got).toBe('');
      expect(b.hits()).toBe(0);
    }
  });
});

describe('a saved key in the address', () => {
  it('plain and percent-encoded are refused before any socket opens', async () => {
    const spy = vi.spyOn(http, 'request');
    const has = (s: string) => s.includes('SECRETKEY123456');
    const s = await serve(ok);
    for (const q of ['SECRETKEY123456', '%53ECRETKEY123456', 'SECRETKEY123456%']) {
      await expect(safeGet(`http://127.0.0.1:${s.port}/?k=${q}`, opts({ has, allowHosts: ['127.0.0.1'] }))).rejects.toThrow(KEY_URL_WORDS);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(s.hits()).toBe(0);
  });
});

describe('caps', () => {
  it('maxBytes counts after decompression: a gzip bomb ends at the cap, cut, and the server sees the socket close', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(30_000_000)); // about 30 KB on the wire
    expect(bomb.length).toBeLessThan(100_000);
    const s = await serve((_, res) => { res.writeHead(200, { 'content-encoding': 'gzip' }); res.end(bomb); });
    const r = await safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: ['127.0.0.1'], maxBytes: 100_000 }));
    expect(r.cut).toBe(true);
    expect(r.bytes.length).toBe(100_000);
    await until(() => s.closed() === 1);
    expect(s.closed()).toBe(1);
  });

  it('an endless chunked body ends at the cap, cut, and the socket is closed', async () => {
    const s = await serve((_, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      const t = setInterval(() => res.write('x'.repeat(8192)), 1);
      res.on('close', () => clearInterval(t));
    });
    const r = await safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: ['127.0.0.1'], maxBytes: 50_000 }));
    expect(r.cut).toBe(true);
    expect(r.bytes.length).toBe(50_000);
    await until(() => s.closed() === 1);
    expect(s.closed()).toBe(1);
  });

  it('the one timer ends a body that stalls, and closes the socket', async () => {
    const s = await serve((_, res) => { res.writeHead(200); res.write('start'); });
    const t0 = Date.now();
    await expect(safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: ['127.0.0.1'], timeoutMs: 300 }))).rejects.toThrow('too long');
    expect(Date.now() - t0).toBeLessThan(3000);
    await until(() => s.closed() === 1);
    expect(s.closed()).toBe(1);
  });

  it('the timer also covers a server that never answers', async () => {
    const s = await serve(() => { /* never */ });
    await expect(safeGet(`http://127.0.0.1:${s.port}/`, opts({ allowHosts: ['127.0.0.1'], timeoutMs: 200 }))).rejects.toThrow('too long');
  });
});

describe('bodies and schemes', () => {
  it('gzip, deflate and br bodies decode', async () => {
    const text = 'a page '.repeat(500);
    const enc: Record<string, (b: Buffer) => Buffer> = { gzip: zlib.gzipSync, deflate: zlib.deflateSync, br: zlib.brotliCompressSync };
    const s = await serve((req, res) => { const e = (req.url ?? '').slice(1); res.writeHead(200, { 'content-encoding': e }); res.end(enc[e]!(Buffer.from(text))); });
    for (const e of Object.keys(enc)) {
      const r = await safeGet(`http://127.0.0.1:${s.port}/${e}`, opts({ allowHosts: ['127.0.0.1'] }));
      expect(r.bytes.toString(), e).toBe(text);
      expect(r.cut).toBe(false);
    }
  });

  it('a POST sends its body and headers', async () => {
    let got = '', ct = '';
    const s = await serve((req, res) => { ct = String(req.headers['content-type']); req.on('data', (c) => { got += c; }).on('end', () => res.end('ok')); });
    await safeGet(`http://127.0.0.1:${s.port}/`, opts({ method: 'POST', body: 'q=node', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, allowHosts: ['127.0.0.1'] }));
    expect(got).toBe('q=node');
    expect(ct).toBe('application/x-www-form-urlencoded');
  });

  it('file: and ftp: and a bad address are refused', async () => {
    await expect(safeGet('file:///etc/passwd', opts())).rejects.toThrow('only http and https');
    await expect(safeGet('ftp://example.test/x', opts())).rejects.toThrow('only http and https');
    await expect(safeGet('not a url', opts())).rejects.toThrow('not a web address');
  });

  it('maskUrl hides the values of secret-looking names', () => {
    expect(maskUrl('https://x.test/p?q=cats&api_key=abc&Token=t&page=2&sig=zz&code=9')).toBe('https://x.test/p?q=cats&api_key=***&Token=***&page=2&sig=***&code=***');
    expect(maskUrl('https://u:pw@x.test/')).toBe('https://x.test/');
    expect(maskUrl('nonsense')).toBe('nonsense');
  });
});
