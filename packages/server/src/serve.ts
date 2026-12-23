import path from 'node:path';
import type { EngineProbe } from '@reins/core';
import { createCatalog } from './catalog.js';
import { answers, healLock, runningLock, type LockInfo } from './lock.js';
import type { Mods } from './mods/types.js';
import { startServer, type Active } from './server.js';
import type { MakeEngine } from './session.js';
import type { Redactor } from './secrets.js';
import type { CatalogModels, ConsentCheck } from './engines.js';
import { openStore, redactingStore } from './store.js';
import { readLast } from './park-address.js';
import { startTrace } from './last-run.js';

export interface ServeOptions {
  home: string;
  /** The loaded mods (cli.ts loads them first: its `makeEngine` and `probe` go through them). */
  mods: Mods;
  port?: number;
  /** The engine factory, given the store's consent check and the model catalog (both are made here, after cli.ts built its options). */
  makeEngine: (consent: ConsentCheck, models: CatalogModels) => MakeEngine;
  probe: (provider: string) => Promise<EngineProbe>;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Resolves to stop. With words: why, when the person did not ask for it (W58, shown at the next start). */
  stop: Promise<string | void>;
  appDir?: string;
  pickFolder?: (signal: AbortSignal) => Promise<string | null>;
  warmPicker?: () => void;
  stopPicker?: () => void;
  open?: (url: string) => void;
  /** How long to wait for a running server that does not answer before saying so (10 s). */
  waitMs?: number;
  /** Gets the in-process auto park once the server serves (cli-command.ts `Io.onPark`). */
  onPark?: (park: () => void) => void;
  /** The network fetch for the model catalog; none = the cached copy only, no network call. */
  fetch?: typeof fetch;
  /** The injected env (cli.ts `io.env`): the source of env keys to hide, and of what workflow commands get. None: this process's. */
  env?: NodeJS.ProcessEnv;
  /** The process's one Redactor (cli.ts makes it); serving makes no other. */
  redactor: Redactor;
}

export interface Hosted { url: string; port: number; token: string; close(): Promise<void>; active(): Active; moved?: { from: number; to: number }; sudden: boolean; park(o?: { auto?: boolean }): Promise<void> }

/** The one way to start the server: opens the store, takes the lock, serves. `close()` stops it and closes the store (twice is fine). A `running` throw (another process holds the lock) leaves nothing open. */
export async function hostServer(o: Omit<ServeOptions, 'stop' | 'open' | 'onPark'>): Promise<Hosted> {
  const dir = path.join(o.home, '.reins');
  const { redactor } = o;
  await healLock(path.join(dir, 'serve.lock'));
  const store = redactingStore(openStore(path.join(dir, 'reins.db')), redactor);
  // An explicit port is that port or nothing. Otherwise: the last start's port and token, moving only if the port is taken.
  const last = o.port === undefined ? readLast(dir) : undefined;
  try {
    const catalog = createCatalog({ file: path.join(dir, 'models-dev-cache.json'), ...(o.fetch ? { fetch: o.fetch } : {}) });
    const server = await startServer({
      store, dir, mods: o.mods, env: o.env ?? process.env, redactor, memory: 'mods', makeEngine: o.makeEngine((id, origin) => store.hasConsent(id, origin), (key) => catalog.models(key)), probe: o.probe, lockFile: path.join(dir, 'serve.lock'),
      catalog,
      ...(o.port !== undefined ? { port: o.port } : { fallback: true, ...(last ? { port: last.port, token: last.token } : {}) }),
      ...(o.appDir ? { appDir: o.appDir } : {}), ...(o.pickFolder ? { pickFolder: o.pickFolder } : {}),
      ...(o.warmPicker ? { warmPicker: o.warmPicker } : {}), ...(o.stopPicker ? { stopPicker: o.stopPicker } : {}),
    });
    let closing: Promise<void> | undefined;
    return {
      url: server.url, port: server.port, token: server.token, active: server.active, sudden: server.sudden, park: server.park,
      ...(server.moved ? { moved: server.moved } : {}),
      close: () => (closing ??= server.close().finally(() => store.close())),
    };
  } catch (e) {
    store.close();
    const code = (e as NodeJS.ErrnoException).code;
    if (o.port && (code === 'EADDRINUSE' || code === 'EACCES')) throw new Error(`Port ${o.port} is taken. Pick another with --port, or leave --port out.`);
    throw e;
  }
}

/** `reins serve`: one server per machine (serve.lock), until `stop`. Returns the exit code. */
export async function runServe(o: ServeOptions): Promise<number> {
  const lockFile = path.join(o.home, '.reins', 'serve.lock');
  const end = Date.now() + (o.waitMs ?? 10_000);
  let got: Hosted | undefined;
  while (!got) {
    try {
      got = await hostServer(o);
    } catch (e) {
      const running = (e as { running?: LockInfo }).running;
      if (!running) throw e;
      if (o.open) {
        // The window is only opened on a server that answers. One that is closing gives its lock up soon: then this start serves.
        let up = await answers(running);
        while (!up && runningLock(lockFile) && Date.now() < end) {
          await new Promise((r) => setTimeout(r, 250));
          up = await answers(running);
        }
        if (!up && !runningLock(lockFile)) continue;
        if (!up) {
          o.err(`Reins seems to be running (pid ${running.pid}) but does not answer. Close it, or delete ${lockFile} and start Reins again.`);
          return 1;
        }
      }
      const url = `http://127.0.0.1:${running.port}/#token=${running.token}`;
      o.out(url);
      if (o.open) {
        o.open(url);
        return 0;
      }
      o.err(`Reins is already serving (pid ${running.pid}). Open the address printed above.`);
      return 1;
    }
  }
  const host = got;
  // W58: only now, with the lock ours, so a second start never writes over the file of the running one. Only here, not in
  // `hostServer`: `reins ask` and the other commands that host a server leave no trace.
  const trace = startTrace(path.join(o.home, '.reins'), { redact: (s) => o.redactor.redact(s) });
  try {
    // The sync part of park (notes, park.json, parked) runs before this call returns; the waits go on after.
    o.onPark?.(() => { void host.park({ auto: true }); });
    if (host.moved) o.out(`Port ${host.moved.from} is taken, so Reins is on ${host.moved.to} now.`);
    o.out(host.url);
    if (o.open) {
      o.open(host.url);
      o.out('If the browser cannot open the page, paste the address above.');
    }
    const why = await o.stop;
    // Written before the park: Windows gives about 10 seconds after the console window is closed.
    trace.end(why || 'quit', !why);
    // W48: Ctrl-C, a signal or Quit parks first: notes and park.json, each run paused at a step (review B2), each turn stopped. No timer of ours: the OS bounds it.
    await host.park({ auto: true });
  } catch (e) {
    // Before the `finally`, which would else write "quit, asked".
    trace.error(e);
    throw e;
  } finally {
    await host.close();
    trace.end('quit', true);
    trace.stop();
  }
  return 0;
}
