import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { CliCommand, CliCtx } from '../cli-command.js';
import { makeEngineFrom, probeFrom } from '../engines.js';
import { openUrl } from '../opener.js';
import { createPicker, pickFolder } from '../picker.js';
import { runServe, type ServeOptions } from '../serve.js';

/** What `startServer` needs from the CLI: one place builds it, so every command that hosts a server serves the same one. */
/** warm: start the folder window's helper at once (only the command that serves the UI wants it). */
export function serveOptions(c: CliCtx, warm = false): Omit<ServeOptions, 'stop' | 'open' | 'port'> {
  const { io, mods, redactor } = c;
  // the published package carries the UI in app/; the repo builds it into packages/app/dist
  const appDir = ['../../app/', '../../../app/dist/'].map((u) => fileURLToPath(new URL(u, import.meta.url)))
    .find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (!appDir) c.err('The UI is not built (run npm run build); serving the API only.');
  const host = { env: io.env, home: c.dir };
  // Windows: one PowerShell kept waiting for the folder window (the DLL it loads is cached under the home's .reins).
  const win = process.platform === 'win32' ? createPicker({ cacheDir: path.join(c.home, '.reins', 'picker'), env: c.children() }) : undefined;
  return {
    home: c.home, mods, redactor,
    ...(appDir ? { appDir } : {}),
    pickFolder: win ? (signal) => win.pick(signal) : (signal) => pickFolder(signal, { env: c.children() }),
    ...(win ? { ...(warm ? { warmPicker: win.warm } : {}), stopPicker: win.stop } : {}),
    ...(io.fetch ? { fetch: io.fetch } : {}),
    env: io.env,
    makeEngine: (consent, models) => makeEngineFrom(mods, host, consent, redactor, models),
    probe: (provider) => probeFrom(mods, provider, host, redactor),
    out: c.out, err: c.err,
  };
}

/**
 * The signals that park the server: Ctrl-C, a kill, SIGHUP (the console window closed, a macOS log out) and Ctrl-Break,
 * each with the words the next start shows. Ctrl-C has none: the person asked for it.
 */
const STOP_SIGNALS = [['SIGINT', undefined], ['SIGTERM', 'it was told to stop'], ['SIGHUP', 'the console window was closed'], ['SIGBREAK', 'Ctrl-Break']] as const;

/**
 * Resolves on the first stop signal and says so. Each signal is taken once, so a second Ctrl-C finds no handler and
 * Node's default stops the process at once.
 */
export function signalStop(proc: Pick<NodeJS.EventEmitter, 'once'>, say: (s: string) => void): Promise<string | void> {
  return new Promise<string | void>((resolve) => {
    let said = false;
    for (const [sig, why] of STOP_SIGNALS) proc.once(sig, () => { if (!said) { said = true; say('Parking. Press Ctrl-C again to stop now.'); } resolve(why); });
  });
}

/** `reins serve` and the bare `reins` (which also opens the browser). */
export async function serveCommand(c: CliCtx, bare: boolean): Promise<number> {
  const { io } = c;
  const raw = c.flags.port === undefined ? undefined : String(c.flags.port);
  if (raw !== undefined && !(/^\d+$/.test(raw) && Number(raw) <= 65535)) {
    c.err(`--port must be a whole number from 0 to 65535, not "${raw}".`);
    return 1;
  }
  const open = io.open ?? ((url: string) => {
    try {
      openUrl(url, { platform: process.platform, dir: path.join(c.home, '.reins'), spawn, err: c.err, env: c.children() });
    } catch {
      c.err(`Open this address in your browser: ${url}`);
    }
  });
  return await runServe({
    ...serveOptions(c, true),
    ...(raw !== undefined ? { port: Number(raw) } : {}),
    ...(bare ? { open } : {}),
    ...(io.onPark ? { onPark: io.onPark } : {}),
    stop: io.stop ?? signalStop(process, c.err),
  });
}

export const command: CliCommand = {
  name: 'serve',
  usage: ['  reins serve [--port <n>]   (the local server the UI talks to; prints its address)'],
  order: 150,
  values: ['port'],
  async run(c) {
    return serveCommand(c, false);
  },
};
