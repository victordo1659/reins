// The browser fallback of web_fetch (W32 F3): the system's Edge, Chrome or Chromium dumps the page after its scripts ran. No new dependency.
// The page's host is pinned to the address the plain read already checked, so a name cannot change its answer between the check and the browser.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { killTree } from '../../proc.js';

const TIMEOUT_MS = 30_000;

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

/** The argv of one dump. `ip` pins the host (a literal host needs no rule). */
export function browserArgs(url: string, ip: string, userDir: string): string[] {
  const host = new URL(url).hostname;
  const literal = /^\[|^[\d.]+$/.test(host);
  return [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-crash-reporter',
    `--user-data-dir=${userDir}`, '--virtual-time-budget=8000',
    ...(ip && !literal ? [`--host-resolver-rules=MAP ${host} ${ip.includes(':') ? `[${ip}]` : ip}`] : []),
    '--dump-dom', url,
  ];
}

/** The page's DOM as HTML. Throws words. The process tree is killed at 30 s or on `signal`; the temp profile is removed after. */
export async function dumpDom(exe: string, url: string, ip: string, signal: AbortSignal | undefined, o: { maxBytes: number }): Promise<string> {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-browser-'));
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(exe, browserArgs(url, ip, userDir), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' });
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
    fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 5 }); // a browser that was just killed may hold a file for a moment
  }
}
