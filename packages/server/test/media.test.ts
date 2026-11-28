import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { pathOf, put, refOf } from '../src/media.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { PROBE, cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
const same = (s: string) => s;
const tmps = (home: string) => fs.readdirSync(path.join(home, 'media')).filter((n) => n.startsWith('.tmp-'));

async function boot() {
  const dir = tmpDir();
  const srv = await startServer({ store: openStore(':memory:'), dir, probe: async () => PROBE, makeEngine: () => { throw new Error('unused'); } });
  const call = (method: string, url: string, body?: Buffer, headers: Record<string, string> = {}, auth = true) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: srv.port, path: url, method, agent: false,
      headers: { ...(auth ? { authorization: `Bearer ${srv.token}` } : {}), ...headers },
    }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const upload = async (bytes: Buffer, name: string) => JSON.parse((await call('POST', '/api/media', bytes, { 'x-name': encodeURIComponent(name) })).body.toString());
  return { srv, dir, call, upload };
}

describe('media store', () => {
  it('put twice gives one file and no temp file', async () => {
    const home = tmpDir();
    const a = await put(home, Readable.from([PNG]), 'a.png', same);
    const b = await put(home, Readable.from([PNG.subarray(0, 20), PNG.subarray(20)]), 'b.png', same);
    expect(b.sha).toBe(a.sha);
    expect(fs.readdirSync(path.join(home, 'media'))).toEqual([a.sha]);
    expect(a).toMatchObject({ kind: 'image', mime: 'image/png', size: PNG.length, tokens: 1600 });
  });

  it('a cut-off upload leaves no temp file', async () => {
    const home = tmpDir();
    const s = new Readable({ read() {} });
    s.push(PNG);
    const p = put(home, s, 'a.png', same);
    s.destroy();
    await expect(p).rejects.toThrow();
    expect(tmps(home)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('keeps the modes 0600 and 0700', async () => {
    const home = tmpDir();
    const m = await put(home, Readable.from([PNG]), 'a.png', same);
    expect(fs.statSync(path.join(home, 'media')).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(home, 'media', m.sha)).mode & 0o777).toBe(0o600);
  });

  it('refuses a bad sha, and never reads a path out of one', async () => {
    const home = tmpDir();
    expect(pathOf(home, '../x')).toBeUndefined();
    expect(pathOf(home, 'A'.repeat(64))).toBeUndefined();
    expect(await refOf(home, '../../etc/passwd', 'x', same)).toBeUndefined();
    expect(await refOf(home, 'a'.repeat(64), 'x', same)).toBeUndefined();
  });

  it('refOf sniffs the bytes: a text file is text/plain whatever the client says', async () => {
    const home = tmpDir();
    const m = await put(home, Readable.from([Buffer.from('hello there')]), 'x.txt', same);
    const r = await refOf(home, m.sha, 'image/png', same);
    expect(r).toMatchObject({ mime: 'text/plain', kind: 'file', size: 11, name: 'image/png' });
  });

  it('redacts and cuts the name', async () => {
    const home = tmpDir();
    const redact = (s: string) => s.replaceAll(KEY, '[hidden]');
    const m = await put(home, Readable.from([PNG]), `${KEY}.png`, redact);
    expect(m.name).toBe('[hidden].png');
    expect((await refOf(home, m.sha, 'n'.repeat(500), redact))!.name).toHaveLength(200);
  });
});

describe('media routes', () => {
  it('uploads, then serves an image inline with the safe headers', async () => {
    const w = await boot();
    const m = await w.upload(PNG, 'shot.png');
    expect(m).toMatchObject({ kind: 'image', mime: 'image/png', name: 'shot.png' });
    const r = await w.call('GET', `/api/media/${m.sha}`);
    expect(r.status).toBe(200);
    expect(r.body.equals(PNG)).toBe(true);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(r.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(r.headers['content-disposition']).toBeUndefined();
    await w.srv.close();
  });

  it('serves a PDF and an SVG as a download with no file name', async () => {
    const w = await boot();
    for (const bytes of [Buffer.from('%PDF-1.4\n/Type /Page\n'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]) {
      const m = await w.upload(bytes, 'evil.svg');
      const r = await w.call('GET', `/api/media/${m.sha}`);
      expect(r.headers['content-disposition']).toBe('attachment');
      expect(r.headers['content-type']).not.toBe('image/svg+xml');
    }
    await w.srv.close();
  });

  it('gives a text file back byte for byte, a key in it too (no hide())', async () => {
    const w = await boot();
    const bytes = Buffer.from(`key ${KEY}\n`);
    const m = await w.upload(bytes, 'notes.txt');
    expect((await w.call('GET', `/api/media/${m.sha}`)).body.equals(bytes)).toBe(true);
    await w.srv.close();
  });

  it('needs the bearer, and a bad or unknown sha is a 404', async () => {
    const w = await boot();
    const m = await w.upload(PNG, 'a.png');
    expect((await w.call('GET', `/api/media/${m.sha}`, undefined, {}, false)).status).toBe(401);
    expect((await w.call('POST', '/api/media', PNG, {}, false)).status).toBe(401);
    expect((await w.call('GET', `/api/media/${m.sha}?token=${w.srv.token}`, undefined, {}, false)).status).toBe(401);
    expect((await w.call('GET', '/api/media/..%2f..%2fx')).status).toBe(404);
    expect((await w.call('GET', `/api/media/${'0'.repeat(64)}`)).status).toBe(404);
    await w.srv.close();
  });

  it('takes an upload over 1 MB (no JSON limit applies)', async () => {
    const w = await boot();
    const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024, 7)]);
    const m = await w.upload(big, 'big.png');
    expect(m.size).toBe(big.length);
    await w.srv.close();
  });
});
