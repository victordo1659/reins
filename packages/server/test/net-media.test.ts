import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { safeGet } from '../src/mods/fetch/net.js';

let srv: http.Server | undefined;
afterEach(() => { srv?.closeAllConnections(); srv?.close(); srv = undefined; });
const serve = async (h: http.RequestListener) => {
  srv = http.createServer(h);
  await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
};
const base = { maxBytes: 1 << 20, allowHosts: [], allowPrivate: true, has: () => false };

describe('safeGet for media rows', () => {
  it('a Buffer body arrives byte for byte', async () => {
    const sent = Buffer.from([0, 255, 1, 254, 0x80, 0xc3, 0x28]);
    let got = Buffer.alloc(0);
    const url = await serve((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (c: Buffer) => parts.push(c));
      req.on('end', () => { got = Buffer.concat(parts); res.end('ok'); });
    });
    const r = await safeGet(url, { ...base, method: 'POST', body: sent, timeoutMs: 5000 });
    expect(r.bytes.toString()).toBe('ok');
    expect(got.equals(sent)).toBe(true);
  });
  it('aborting the signal ends a slow answer with Stopped.', async () => {
    const url = await serve((_req, res) => { res.writeHead(200); res.write('a'); });
    const ctl = new AbortController();
    const p = safeGet(url, { ...base, timeoutMs: 0, signal: ctl.signal });
    setTimeout(() => ctl.abort(), 100);
    await expect(p).rejects.toThrow('Stopped.');
  });
  it('timeoutMs 0 arms no timer', async () => {
    const url = await serve((_req, res) => { setTimeout(() => res.end('late'), 300); });
    expect((await safeGet(url, { ...base, timeoutMs: 0 })).bytes.toString()).toBe('late');
  });
});
