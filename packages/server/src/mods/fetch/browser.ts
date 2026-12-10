// The browser fallback of web_fetch (W32 F3): the system's Edge, Chrome or Chromium dumps the page after its scripts ran. No new dependency.
// Every connection the browser makes goes through a small proxy of ours that checks the host as `safeGet` does, so a redirect or a script
// cannot reach a private address, and the checked address is the one connected to.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { killTree } from '../../proc.js';
import { checkedAddress, type GetOpts } from './net.js';

const TIMEOUT_MS = 30_000;

/** What the proxy checks a host against: the same allow list and lookup as the plain read. */
export type BrowserNet = Pick<GetOpts, 'allowHosts' | 'allowPrivate' | 'lookup'>;

/** The browser to use: `setting` when set, else the first usual install path (or PATH name) that exists. */
export function findBrowser(setting: string, platform: NodeJS.Platform, exists: (p: string) => boolean, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (setting) return exists(setting) ? setting : undefined;
  let list: string[];
  if (platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', env.ProgramFiles ?? 'C:\\Program Files', env.LOCALAPPDATA].filter((r): r is string => !!r);
    const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'Chromium\\Application\\chrome.exe'];
    list = rel.flatMap((r) => roots.map((root) => path.win32.join(root, r)));
  } else if (platform === 'darwin') {
    list = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Chromium.app/Contents/MacOS/Chromium'].map((a) => `/Applications/${a}`);
  } else {
    const dirs = (env.PATH ?? '').split(':').filter(Boolean);
    list = ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap((n) => dirs.map((d) => path.posix.join(d, n)));
  }
  return list.find(exists);
}

/** The argv of one dump. `proxyPort` is our checking proxy; `<-loopback>` sends loopback through it too. */
export function browserArgs(url: string, proxyPort: number, userDir: string): string[] {
  return [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-crash-reporter',
    `--user-data-dir=${userDir}`, '--virtual-time-budget=8000',
    `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>',
    '--dump-dom', url,
  ];
}

/** A proxy on a free loopback port that refuses any host the plain read would refuse. `close` ends it and every connection through it. */
export async function checkProxy(o: BrowserNet): Promise<{ port: number; close(): void }> {
  const socks = new Set<net.Socket>();
  const keep = (s: net.Socket) => { socks.add(s); s.on('close', () => socks.delete(s)); s.on('error', () => s.destroy()); };
  const server = http.createServer(async (req, res) => { // a plain http request: the browser sends the whole address
    try {
      const u = new URL(req.url ?? '');
      if (u.protocol !== 'http:') throw new Error('web_fetch opens only http and https addresses.');
      const ip = await checkedAddress(u.hostname, u.port || '80', o);
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith('proxy-')));
      const up = http.request({ host: ip, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers, agent: false }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
      up.on('error', () => res.destroy());
      res.on('close', () => up.destroy());
      req.pipe(up);
    } catch (e) {
      res.writeHead(403, { 'content-type': 'text/plain' }).end(e instanceof Error ? e.message : String(e));
    }
  });
  server.on('connection', keep);
  server.on('connect', async (req, client: net.Socket, head) => { // https: a tunnel to host:port
    try {
      const i = req.url?.lastIndexOf(':') ?? -1;
      if (!req.url || i < 0) throw new Error('That is not a web address.');
      const ip = await checkedAddress(req.url.slice(0, i), req.url.slice(i + 1), o);
      const up = net.connect(Number(req.url.slice(i + 1)), ip, () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
      keep(up);
      up.on('close', () => client.destroy());
      client.on('close', () => up.destroy());
    } catch (e) {
      client.end(`HTTP/1.1 403 Forbidden\r\n\r\n${e instanceof Error ? e.message : String(e)}`);
    }
  });
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { port: (server.address() as net.AddressInfo).port, close: () => { server.close(); for (const s of socks) s.destroy(); } };
}

/** The page's DOM as HTML. Throws words. The process tree is killed at 30 s or on `signal`; the proxy and the temp profile go after. */
export async function dumpDom(exe: string, url: string, allow: BrowserNet, signal: AbortSignal | undefined, o: { maxBytes: number }): Promise<string> {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-browser-'));
  const proxy = await checkProxy(allow).catch((e: unknown) => { fs.rmSync(userDir, { recursive: true, force: true }); throw e; });
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(exe, browserArgs(url, proxy.port, userDir), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });
      const parts: Buffer[] = [];
      let size = 0, done = false;
      const end = (f: () => void) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); killTree(child.pid); f(); };
      const timer = setTimeout(() => end(() => reject(new Error('The browser took too long.'))), TIMEOUT_MS);
      const onAbort = () => end(() => reject(new Error('Stopped.')));
      signal?.addEventListener('abort', onAbort);
      if (signal?.aborted) return onAbort();
      child.stdout.on('data', (c: Buffer) => {
        size += c.length;
        if (size <= o.maxBytes) parts.push(c);
        else end(() => resolve(Buffer.concat(parts).toString('utf8')));
      });
      child.on('error', (e) => end(() => reject(new Error(`The browser did not start (${e.message}).`))));
      child.on('close', () => end(() => resolve(Buffer.concat(parts).toString('utf8'))));
    });
  } finally {
    proxy.close();
    fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 5 }); // a browser that was just killed may hold a file for a moment
  }
}
