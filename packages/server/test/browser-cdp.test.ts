// W33 B1: the browser mod's core against a real system browser (skipped when none is found): open, read, screenshot, tabs per chat,
// the address rules, the checking proxy, the fence, attach mode, and a hard kill of the server leaving no browser behind.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import { killTree } from '../src/proc.js';
import { findBrowser } from '../src/mods/fetch/browser.js';
import activate from '../src/mods/browser/index.js';
import { closeBrowser, launchArgs } from '../src/mods/browser/launch.js';
import type { ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { until } from './helpers.js';

const exe = findBrowser('', process.platform, fs.existsSync);
const suite = exe ? describe : describe.skip;

let tool!: ToolDef;
activate({ registerTool: (t: ToolDef) => { tool = t; return () => {}; } } as never);

const dirs: string[] = [];
const closers: Array<() => void> = [];
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const servers: http.Server[] = [];
afterAll(async () => {
  closeBrowser();
  for (const f of closers.splice(0)) f();
  for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); }
  await new Promise((r) => setTimeout(r, 1500)); // the browser was just killed and may hold a profile file for a moment
  for (const d of dirs.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* scratch */ } }
});

const listen = (h: http.RequestListener) => new Promise<{ port: number; server: http.Server }>((ok) => {
  const server = http.createServer(h);
  servers.push(server);
  server.listen(0, '127.0.0.1', () => ok({ port: (server.address() as { port: number }).port, server }));
});

interface CtxOpts { home: string; session?: string; settings?: Record<string, unknown>; fenced?: boolean; images?: boolean }
const ctxOf = (o: CtxOpts): ToolRunCtx => ({
  cwd: o.home, sessionId: o.session ?? 'c1', home: o.home, fenced: o.fenced, signal: new AbortController().signal,
  redact: (s: string) => s, has: () => false, accepts: (m: string) => o.images !== false && m === 'image/jpeg',
  putMedia: async (buf: Buffer, name: string) => ({ name, buf }) as never,
  setting: (k: string) => ({ 'browser.idleMinutes': 10, ...o.settings })[k],
  loaded: () => [], env: () => process.env, onClose: (f: () => void) => closers.push(f),
}) as unknown as ToolRunCtx;
const call = async (ctx: ToolRunCtx, input: Record<string, unknown>) => {
  const r = await tool.run(input, ctx);
  return typeof r === 'string' ? { text: r, media: [] as Array<{ buf: Buffer }> } : (r as unknown as { text: string; media: Array<{ buf: Buffer }> });
};

suite('browser core (a real browser)', () => {
  it('open, read, screenshot, new_tab, tabs, close_tab; two chats see only their own tabs', async () => {
    const home = tmp('reins-b1-home-');
    const a = await listen((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Alpha</title><h1>Alpha heading</h1><p>Alpha page text is here and it is plain.</p><p>A second paragraph of the alpha page.</p>'); });
    const b = await listen((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Beta</title><h1>Beta heading</h1><p>Beta page text is here and it is plain.</p><p>A second paragraph of the beta page.</p>'); });
    const settings = { 'fetch.allowHosts': ['127.0.0.1'] };
    const c1 = ctxOf({ home, session: 'c1', settings });
    const c2 = ctxOf({ home, session: 'c2', settings });
    const t0 = Date.now();
    const o1 = await call(c1, { action: 'open', url: `http://127.0.0.1:${a.port}/` });
    console.log(`first launch + open: ${Date.now() - t0} ms`);
    expect(o1.text).toContain('Page: Alpha');
    expect((await call(c1, { action: 'read' })).text).toContain('Alpha page text is here');
    const shot = await call(c1, { action: 'screenshot' });
    expect(shot.media).toHaveLength(1);
    expect([...shot.media[0]!.buf.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    console.log(`screenshot: ${shot.media[0]!.buf.length} bytes`);
    expect((await call(ctxOf({ home, session: 'c1', settings, images: false }), { action: 'screenshot' })).media).toHaveLength(0);
    await call(c1, { action: 'new_tab', url: `http://127.0.0.1:${b.port}/` });
    const tabs = (await call(c1, { action: 'tabs' })).text;
    expect(tabs).toContain('Alpha');
    expect(tabs).toContain('Beta');
    await call(c2, { action: 'open', url: `http://127.0.0.1:${b.port}/` });
    const t2 = (await call(c2, { action: 'tabs' })).text;
    expect(t2).toContain('Beta');
    expect(t2).not.toContain('Alpha');
    expect((await call(c1, { action: 'close_tab' })).text).toContain('closed');
    expect((await call(c1, { action: 'tabs' })).text).not.toContain('Beta');
    await call(c1, { action: 'back' }).catch(() => {});
    closeBrowser();
  }, 90_000);

  it('file: and chrome: addresses are refused and no file text comes back', async () => {
    const home = tmp('reins-b1-home-');
    const dir = tmp('reins-b1-file-');
    const secret = path.join(dir, 'secret.txt');
    fs.writeFileSync(secret, 'TOPSECRET-FILE-TEXT');
    const c = ctxOf({ home, settings: { 'fetch.allowPrivate': true } });
    for (const url of [pathToFileURL(secret).href, 'chrome://version', 'javascript:alert(1)']) {
      const e = await call(c, { action: 'open', url }).then(() => undefined, (x: Error) => x.message);
      expect(e, url).toMatch(/only http and https/);
      expect(e ?? '').not.toContain('TOPSECRET');
    }
    expect(await call(c, { action: 'new_tab', url: pathToFileURL(secret).href }).then(() => 'opened', () => 'refused')).toBe('refused');
    expect((await call(c, { action: 'tabs' })).text).not.toContain('TOPSECRET');
    closeBrowser();
  }, 60_000);

  it('a page script reaches a private address only when fetch.allowHosts has it (the proxy answers 403 otherwise)', async () => {
    let hits = 0;
    const other = await listen((_q, r) => { hits++; r.setHeader('access-control-allow-origin', '*'); r.end('secret'); });
    const page = await listen((_q, r) => {
      r.setHeader('content-type', 'text/html');
      r.end(`<title>wait</title><script>fetch('http://127.0.0.1:${other.port}/x').then(r => r.text()).then(t => document.title = 'got:' + t).catch(() => document.title = 'blocked')</script>`);
    });
    const title = async (c: ToolRunCtx) => {
      let t = '';
      for (let i = 0; i < 100 && !/(got:|blocked)/.test(t); i++) { t = (await call(c, { action: 'tabs' })).text; await new Promise((r) => setTimeout(r, 100)); }
      return t;
    };
    const home1 = tmp('reins-b1-home-');
    const c1 = ctxOf({ home: home1, settings: { 'fetch.allowHosts': [`127.0.0.1:${page.port}`] } });
    await call(c1, { action: 'open', url: `http://127.0.0.1:${page.port}/` });
    expect(await title(c1)).toContain('blocked');
    expect(hits).toBe(0);
    closeBrowser();
    const home2 = tmp('reins-b1-home-');
    const c2 = ctxOf({ home: home2, settings: { 'fetch.allowHosts': ['127.0.0.1'] } });
    await call(c2, { action: 'open', url: `http://127.0.0.1:${page.port}/` });
    expect(await title(c2)).toContain('got:secret');
    expect(hits).toBe(1);
    closeBrowser();
  }, 90_000);

  it('a fenced chat with auto-approve off cannot open; with auto-approve on it can', async () => {
    const home = tmp('reins-b1-home-');
    const page = await listen((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Fence</title><p>fence page</p>'); });
    const url = `http://127.0.0.1:${page.port}/`;
    const settings = { 'fetch.allowHosts': ['127.0.0.1'] };
    await expect(call(ctxOf({ home, fenced: true, settings }), { action: 'open', url })).rejects.toThrow(/fenced/);
    await expect(call(ctxOf({ home, fenced: true, settings }), { action: 'new_tab', url })).rejects.toThrow(/fenced/);
    expect((await call(ctxOf({ home, fenced: true, settings: { ...settings, autoApprove: true } }), { action: 'open', url })).text).toContain('Page: Fence');
    closeBrowser();
  }, 60_000);

  it('attach mode drives a browser Reins did not start, and still checks the address', async () => {
    const profile = tmp('reins-b1-attach-');
    const child = spawn(exe!, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu'], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
    try {
      const portFile = path.join(profile, 'DevToolsActivePort');
      await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').includes('/devtools/'), 20_000);
      const port = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
      const page = await listen((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Attached</title><p>attached page</p>'); });
      const home = tmp('reins-b1-home-');
      const c = ctxOf({ home, settings: { 'browser.cdpUrl': `http://127.0.0.1:${port}`, 'fetch.allowHosts': [`127.0.0.1:${page.port}`] } });
      expect((await call(c, { action: 'open', url: `http://127.0.0.1:${page.port}/` })).text).toContain('Page: Attached');
      await expect(call(c, { action: 'open', url: 'http://127.0.0.1:9/' })).rejects.toThrow(/private/);
      closeBrowser();
      expect(fs.existsSync(path.join(home, 'browser'))).toBe(false); // nothing was launched or given a profile
    } finally { killTree(child.pid); }
  }, 90_000);

  it('a hard kill of the server leaves no browser with the profile', async () => {
    const home = tmp('reins-b1-home-');
    const bundle = path.join(tmp('reins-b1-bundle-'), 'launch.mjs');
    await build({ entryPoints: [path.resolve(import.meta.dirname, '../src/mods/browser/launch.ts')], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: bundle, logLevel: 'silent' });
    const runner = path.join(path.dirname(bundle), 'run.mjs');
    fs.writeFileSync(runner, `import { getBrowser } from ${JSON.stringify(pathToFileURL(bundle).href)};
const ctx = { home: process.argv[2], env: () => process.env, setting: (k) => ({ 'browser.idleMinutes': 10 })[k] };
await getBrowser(ctx); console.log('READY'); setInterval(() => {}, 1000);`);
    const server = spawn(process.execPath, [runner, home], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    let out = '';
    server.stdout.on('data', (d) => (out += d));
    const profile = path.join(home, 'browser', 'profile');
    const running = (): number => {
      try {
        if (process.platform === 'win32') return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' }).Count`], { encoding: 'utf8', windowsHide: true }).trim());
        return execFileSync('pgrep', ['-fc', profile], { encoding: 'utf8' }).trim() ? Number(execFileSync('pgrep', ['-fc', profile], { encoding: 'utf8' }).trim()) : 0;
      } catch { return 0; }
    };
    await until(() => out.includes('READY'), 40_000);
    expect(running()).toBeGreaterThan(0);
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(server.pid), '/F'], { windowsHide: true }); else process.kill(server.pid!, 'SIGKILL');
    const t = Date.now();
    while (running() > 0 && Date.now() - t < 10_000) await new Promise((r) => setTimeout(r, 250));
    if (running() > 0 && process.platform === 'win32') console.log(execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${profile}*' } | ForEach-Object { "$($_.Name) $($_.ProcessId) $($_.CommandLine.Substring(0, 120))" }`], { encoding: 'utf8', windowsHide: true }));
    expect(running()).toBe(0);
  }, 90_000);
});

describe('browser launch flags', () => {
  it('has the checking proxy, no WebRTC or QUIC, the profile, and is hidden unless shown', () => {
    const a = launchArgs('/p', 4321, false);
    expect(a).toEqual(expect.arrayContaining(['--proxy-server=http://127.0.0.1:4321', '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic', '--user-data-dir=/p', '--remote-debugging-port=0', '--headless=new']));
    expect(launchArgs('/p', 1, true)).not.toContain('--headless=new');
  });

  it('the tool is quiet for reads and asks per site for open', () => {
    expect(tool.quiet?.({ action: 'read' })).toBe(true);
    expect(tool.quiet?.({ action: 'open', url: 'https://a.test/' })).toBe(false);
    expect(tool.askKey?.({ action: 'open', url: 'https://a.test/x' })).toBe('a.test');
  });
});
