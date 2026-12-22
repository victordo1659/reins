// The Cua Driver download (W54 T2). Every test has its own temp home, a local http server, small made-up bytes and a fake unpack: nothing here
// reaches the internet, starts tar.exe or runs a driver.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureDriver, type DriverOptions } from '../src/mods/cua-driver/download.js';

const GOOD = Buffer.from('made-up zip bytes, long enough to be sent in two parts');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const BAD_FILE = 'The Cua Driver download is not the file Reins expects, so it was deleted and not opened. Try again.';
const ZIP = 'cua-driver-rs-0.76.3-windows-x86_64.zip';

let home: string;
let server: http.Server;
let port = 0;
let requests = 0;
let serve: (res: http.ServerResponse) => void;
let unpacked: string[] = [];

const listen = (at: number) => new Promise<void>((done) => server.listen(at, '127.0.0.1', done));
const close = () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); });

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-cua-dl-'));
  requests = 0;
  unpacked = [];
  serve = (res) => { res.end(GOOD); };
  server = http.createServer((_req, res) => { requests++; serve(res); });
  await listen(0);
  port = (server.address() as AddressInfo).port;
});
afterEach(async () => {
  if (server.listening) await close();
  fs.rmSync(home, { recursive: true, force: true });
});

const url = () => `http://127.0.0.1:${port}/${ZIP}`;
const tools = () => path.join(home, 'tools');
const folder = () => path.join(tools(), 'cua-driver-0.76.3');
const left = () => (fs.existsSync(tools()) ? fs.readdirSync(tools()) : []);
const fakeUnpack = async (zip: string, dir: string) => {
  unpacked.push(zip);
  expect(fs.readFileSync(zip).equals(GOOD)).toBe(true);
  fs.writeFileSync(path.join(dir, 'cua-driver.exe'), 'not a program');
};
const opts = (more: DriverOptions = {}): DriverOptions => ({ url: url(), bytes: GOOD.length, sha256: sha(GOOD), unpack: fakeUnpack, platform: 'win32', arch: 'x64', ...more });
const offline = (reason = '.+') => new RegExp(
  `^Reins could not download Cua Driver \\(33 MB from github\\.com\\): ${reason}\\. Check the internet connection or the firewall\\. Or download ${esc(url())} yourself and put it in ${esc(tools())}\\. Then try again\\.$`,
);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('it did not fail'); }, (e: Error) => e.message);

describe('ensureDriver', () => {
  it('unpacks a good file once for two callers at the same time', async () => {
    const [a, b] = await Promise.all([ensureDriver(home, undefined, opts()), ensureDriver(home, undefined, opts())]);
    expect(a).toBe(path.join(folder(), 'cua-driver.exe'));
    expect(b).toBe(a);
    expect(fs.existsSync(a)).toBe(true);
    expect(requests).toBe(1);
    expect(unpacked).toHaveLength(1);
    expect(left()).toEqual(['cua-driver-0.76.3']); // no zip, no part file, no temp folder
    await ensureDriver(home, undefined, opts());
    expect(requests).toBe(1);
  });

  it('refuses a wrong checksum and leaves nothing', async () => {
    serve = (res) => { res.end(Buffer.alloc(GOOD.length, 1)); };
    expect(await failure(ensureDriver(home, undefined, opts()))).toBe(BAD_FILE);
    expect(left()).toEqual([]);
    expect(unpacked).toEqual([]);
  });

  it('stops a file that is too long, without waiting for its end, and leaves nothing', async () => {
    serve = (res) => { res.write(Buffer.concat([GOOD, GOOD])); }; // never ends
    expect(await failure(ensureDriver(home, undefined, opts()))).toBe(BAD_FILE);
    expect(left()).toEqual([]);
  });

  it('says so when the server cannot be reached, and works on the next call', async () => {
    const o = opts();
    await close();
    expect(await failure(ensureDriver(home, undefined, o))).toMatch(offline());
    expect(left()).toEqual([]);
    await listen(port);
    await expect(ensureDriver(home, undefined, o)).resolves.toBe(path.join(folder(), 'cua-driver.exe'));
  });

  it('gives the same words for an error answer', async () => {
    serve = (res) => { res.statusCode = 404; res.end('no'); };
    expect(await failure(ensureDriver(home, undefined, opts()))).toMatch(offline('HTTP 404'));
    expect(left()).toEqual([]);
  });

  it('fails a download with no new bytes', async () => {
    serve = (res) => { res.write(GOOD.subarray(0, 5)); };
    expect(await failure(ensureDriver(home, undefined, opts({ stallMs: 100 })))).toMatch(offline('no new data for 0\\.1 s'));
    expect(left()).toEqual([]);
  });

  it('does not fail a slow download that keeps sending', async () => {
    serve = (res) => {
      let at = 0;
      const t = setInterval(() => {
        res.write(GOOD.subarray(at, at + 10));
        at += 10;
        if (at >= GOOD.length) { clearInterval(t); res.end(); }
      }, 100);
    };
    await expect(ensureDriver(home, undefined, opts({ stallMs: 400 }))).resolves.toContain('cua-driver.exe'); // 0.6 s in all
  });

  it('uses a zip that is already there, with no request', async () => {
    fs.mkdirSync(tools(), { recursive: true });
    fs.writeFileSync(path.join(tools(), ZIP), GOOD);
    await ensureDriver(home, undefined, opts());
    expect(requests).toBe(0);
    expect(left()).toEqual(['cua-driver-0.76.3']);
  });

  it('refuses a zip that is already there with a wrong checksum', async () => {
    fs.mkdirSync(tools(), { recursive: true });
    fs.writeFileSync(path.join(tools(), ZIP), Buffer.alloc(GOOD.length, 1));
    expect(await failure(ensureDriver(home, undefined, opts()))).toBe(BAD_FILE);
    expect(requests).toBe(0);
    expect(unpacked).toEqual([]);
    expect(left()).toEqual([]);
  });

  it('makes no final folder when the unpack fails, and keeps the checked zip', async () => {
    const broken = async (_zip: string, dir: string) => {
      fs.writeFileSync(path.join(dir, 'half'), 'x');
      throw new Error('tar ended with 1');
    };
    expect(await failure(ensureDriver(home, undefined, opts({ unpack: broken })))).toBe('Reins could not unpack Cua Driver: tar ended with 1. Try again.');
    expect(left()).toEqual([ZIP]);
    await ensureDriver(home, undefined, opts());
    expect(requests).toBe(1);
  });

  it('makes no final folder when the program is not in the zip', async () => {
    expect(await failure(ensureDriver(home, undefined, opts({ unpack: async () => {} })))).toBe('Reins could not unpack Cua Driver: cua-driver.exe is not in it. Try again.');
    expect(left()).toEqual([ZIP]);
  });

  it('gets the driver again when the folder has lost the program', async () => {
    const exe = await ensureDriver(home, undefined, opts());
    fs.rmSync(exe);
    await expect(ensureDriver(home, undefined, opts())).resolves.toBe(exe);
    expect(fs.existsSync(exe)).toBe(true);
    expect(requests).toBe(2);
  });

  it('ends only the wait of the caller that stops', async () => {
    let send!: () => void;
    const asked = new Promise<void>((got) => { serve = (res) => { send = () => res.end(GOOD); got(); }; });
    const stop = new AbortController();
    const first = failure(ensureDriver(home, stop.signal, opts()));
    const second = ensureDriver(home, undefined, opts());
    await asked;
    stop.abort(new Error('stopped'));
    expect(await first).toBe('stopped');
    send();
    await expect(second).resolves.toContain('cua-driver.exe');
    expect(requests).toBe(1);
  });

  it('follows the redirect that github.com answers with', async () => {
    serve = (res) => {
      if (requests === 1) { res.writeHead(302, { location: '/elsewhere' }); res.end(); } else res.end(GOOD);
    };
    await expect(ensureDriver(home, undefined, opts())).resolves.toContain('cua-driver.exe');
    expect(requests).toBe(2);
  });

  it('names the part file after its process, so two processes do not write one file', async () => {
    let send!: () => void;
    serve = (res) => { res.write(GOOD.subarray(0, 5)); send = () => res.end(GOOD.subarray(5)); };
    const job = ensureDriver(home, undefined, opts());
    await expect.poll(left).toEqual([`${ZIP}.${process.pid}.part`]);
    send();
    await job;
  });

  it('keeps the folder another process finished first', async () => {
    const theirs = async (zip: string, dir: string) => {
      await fakeUnpack(zip, dir);
      fs.mkdirSync(folder(), { recursive: true });
      fs.writeFileSync(path.join(folder(), 'cua-driver.exe'), 'theirs');
    };
    const exe = await ensureDriver(home, undefined, opts({ unpack: theirs }));
    expect(fs.readFileSync(exe, 'utf8')).toBe('theirs');
    expect(left()).toEqual(['cua-driver-0.76.3']);
  });

  /** Another Node process that runs `ensureDriver` against a server that never finishes; resolves with what it printed, when it ends by itself. */
  function shortCommand(waits: boolean): Promise<string> {
    serve = (res) => { res.write(GOOD.subarray(0, 5)); };
    const module_ = new URL('../src/mods/cua-driver/download.ts', import.meta.url).href;
    const o = { url: url(), bytes: GOOD.length, sha256: sha(GOOD), platform: 'win32', arch: 'x64', stallMs: waits ? 1000 : 60_000 };
    const code = `const { ensureDriver } = await import(${JSON.stringify(module_)});
      const job = ensureDriver(${JSON.stringify(home)}, ${waits ? 'new AbortController().signal' : 'undefined'}, ${JSON.stringify(o)});
      job.catch((e) => console.log(e.message));
      ${waits ? '' : 'setTimeout(() => {}, 500);'}`;
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      const late = setTimeout(() => { child.kill(); reject(new Error('the process stayed open')); }, 15_000);
      child.on('close', () => { clearTimeout(late); resolve(out); });
    });
  }

  it('does not hold a process open when nobody waits, and leaves no half file', async () => {
    expect(await shortCommand(false)).toBe('');
    expect(requests).toBe(1);
    expect(left()).toEqual([]);
  }, 30_000);

  it('holds the process open while a caller waits', async () => {
    expect(await shortCommand(true)).toContain('no new data for 1 s');
    expect(left()).toEqual([]);
  }, 30_000);

  it('works on Windows x64 only, and asks for nothing elsewhere', async () => {
    for (const where of [{ platform: 'linux' as const }, { platform: 'darwin' as const }, { arch: 'arm64' }]) {
      expect(await failure(ensureDriver(home, undefined, opts(where)))).toBe('The computer tool works on Windows (x64) for now.');
    }
    expect(requests).toBe(0);
    expect(left()).toEqual([]);
  });
});
