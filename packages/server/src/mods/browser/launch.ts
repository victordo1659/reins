// The one browser of this server (W33 D4): launched hidden under a holder with Reins' own saved profile and the checking proxy, or attached by `browser.cdpUrl`.
import fs from 'node:fs';
import path from 'node:path';
import { spawnHeld, stopHeld } from '../../proc.js';
import type { ToolRunCtx } from '../types.js';
import { checkProxy, findBrowser } from '../fetch/browser.js';
import { connect, type Cdp } from './cdp.js';

const START_MS = 20_000;

export interface Running {
  cdp: Cdp;
  attached: boolean;
  /** Runs once when this browser is gone for any reason (it died, was closed by the user, went idle, or `closeBrowser`). */
  onDown(fn: () => void): void;
}

/** The flags: Hermes' base list, a free debug port, the profile, our checking proxy for every request, and no WebRTC or QUIC (they go around an http proxy). */
export function launchArgs(profile: string, proxyPort: number, show: boolean): string[] {
  return [
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-sync', '--disable-features=Translate',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic',
    ...(show ? [] : ['--headless=new']),
  ];
}

let cur: Promise<Running> | undefined;
let stop: (() => void) | undefined;
let idle: NodeJS.Timeout | undefined;
/** Settles when the last browser we launched has ended. */
let lastExit: Promise<void> = Promise.resolve();

/** Ends the browser we hold (or lets go of the attached one). The next `getBrowser` starts again. */
export function closeBrowser(): void { stop?.(); }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function start(ctx: ToolRunCtx): Promise<Running> {
  const down: Array<() => void> = [];
  const make = async (wsUrl: string, attached: boolean, cleanup: () => void): Promise<Running> => {
    const cdp = await connect(wsUrl);
    let done = false;
    const end = () => { if (done) return; done = true; clearTimeout(idle); cur = undefined; stop = undefined; cleanup(); for (const f of down) f(); };
    cdp.onClose(end);
    stop = () => { cdp.close(); end(); };
    return { cdp, attached, onDown: (fn) => { if (done) fn(); else down.push(fn); } };
  };
  const url = String(ctx.setting('browser.cdpUrl') ?? '').trim();
  if (url) {
    let ws: string;
    try {
      const r = await fetch(`${url.replace(/\/$/, '')}/json/version`, { signal: AbortSignal.timeout(5000) });
      ws = ((await r.json()) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl ?? '';
    } catch { throw new Error(`No browser answered at ${url}. Start it with --remote-debugging-port and its own --user-data-dir (Chrome 136 and later ignore the port on the default profile).`); }
    if (!ws) throw new Error(`The browser at ${url} gave no debugging address.`);
    return make(ws, true, () => {});
  }
  const exe = findBrowser(String(ctx.setting('fetch.browser') ?? ''), process.platform, fs.existsSync);
  if (!exe) throw new Error('No browser was found; set fetch.browser.');
  const profile = path.join(ctx.home, 'browser', 'profile');
  fs.mkdirSync(profile, { recursive: true });
  const portFile = path.join(profile, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true }); // a stale one from a dead browser would send us to a dead port
  const allow = ctx.setting('fetch.allowHosts');
  const proxy = await checkProxy({ allowHosts: Array.isArray(allow) ? allow.map(String) : [], allowPrivate: ctx.setting('fetch.allowPrivate') === true });
  await Promise.race([lastExit, wait(5000)]); // a browser that just died still holds the profile; a new one started now would hand off to it and quit
  const held = spawnHeld({ file: exe, args: launchArgs(profile, proxy.port, ctx.setting('browser.show') === true) }, { cwd: profile, env: ctx.env() });
  held.child.stdout.resume();
  held.child.stderr.resume();
  let exited = false;
  lastExit = new Promise((r) => { held.child.on('close', () => { exited = true; r(); }); held.child.on('error', () => { exited = true; r(); }); });
  const cleanup = () => {
    const cancel = stopHeld(held, ctx.env);
    proxy.close();
    if (exited) cancel(); else held.child.once('close', cancel);
  };
  try {
    const t0 = Date.now();
    let ws = '';
    while (!ws) {
      if (exited || Date.now() - t0 > START_MS) throw new Error('The browser did not start. If another Reins uses the same profile, close it first.');
      try { const [port, p] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/); if (port && p) ws = `ws://127.0.0.1:${port}${p}`; } catch { /* not written yet */ }
      if (!ws) await wait(100);
    }
    const running = await make(ws, false, cleanup);
    const forget = stop; // the process ending (not only its socket) forgets the browser, so the next call relaunches
    if (exited) forget?.(); else held.child.once('close', () => forget?.());
    return running;
  } catch (e) { cleanup(); throw e; }
}

/** The running browser, started on first use. Every call restarts the idle timer (`browser.idleMinutes`, 0 never closes it). */
export async function getBrowser(ctx: ToolRunCtx): Promise<Running> {
  if (!cur) {
    const p = start(ctx);
    cur = p;
    p.catch(() => { if (cur === p) cur = undefined; });
  }
  const b = await cur;
  clearTimeout(idle);
  const min = Number(ctx.setting('browser.idleMinutes') ?? 10);
  if (min > 0) { idle = setTimeout(closeBrowser, min * 60_000); idle.unref(); }
  return b;
}
