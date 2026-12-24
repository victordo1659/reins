// The CLI's way to the one server: a client of the running one, else the host of its own (spec W12 1). Every command talks HTTP either way.
import path from 'node:path';
import type { CliCtx } from './cli-command.js';
import { serveOptions } from './cli/serve.js';
import { healLock, runningLock, type LockInfo } from './lock.js';
import { hostServer, type Hosted } from './serve.js';
import type { LogRow } from './store.js';

export interface Host {
  /** True when this process started the server. */
  own: boolean;
  url: string;
  /** Never throws on a 4xx or 5xx: the status and the json come back. A server that went away throws `LOST`. */
  call<T = any>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; json: T }>;
  /** The live rows of these chats only (replay first, `after` = the last seq of each chat already seen). `onLost`: the stream ended and we did not stop it. Returns stop. */
  rows(only: string[], onRow: (r: LogRow) => void, after?: Record<string, number>, onLost?: () => void): () => void;
  /** An own host stays up while another job or the app uses it, then closes. A client: nothing to wait for. */
  release(): Promise<void>;
  /** Stops the streams this client opened; an own host also closes. */
  close(): Promise<void>;
}

export interface ConnectOptions {
  /** Start a server in this process when none runs. */
  start: boolean;
  /** How long a lock that does not answer is waited for (default 10 s) and how often it is asked / the release loop polls (default 250 ms / 1 s). Tests shorten them. */
  retryMs?: number;
  stepMs?: number;
  /** The folder the app is served from, instead of the built one (tests). */
  appDir?: string;
}

export const LOST = 'Reins stopped answering: it was closed or it crashed. Open it again with reins; what was done so far is saved in the chat.';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const base = (port: number) => `http://127.0.0.1:${port}`;

/** One request of the CLI. The token goes in the header only, never in a URL. */
async function send(lock: Pick<LockInfo, 'port' | 'token'>, method: string, route: string, body?: unknown, signal?: AbortSignal, headers?: Record<string, string>): Promise<Response> {
  // A Buffer is raw bytes (a media upload); anything else is json.
  const raw = Buffer.isBuffer(body);
  return globalThis.fetch(base(lock.port) + route, {
    method, ...(signal ? { signal } : {}),
    headers: { authorization: `Bearer ${lock.token}`, ...(body !== undefined ? { 'content-type': raw ? 'application/octet-stream' : 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: raw ? new Uint8Array(body) : JSON.stringify(body) } : {}),
  });
}

/** Reads the `data:` lines of an event stream. An end that is not our own stop (the server closed or crashed) calls `onLost`. */
function readRows(lock: Pick<LockInfo, 'port' | 'token'>, only: string[], onRow: (r: LogRow) => void, after: Record<string, number> | undefined, onLost?: () => void): () => void {
  const ctl = new AbortController();
  const query = `only=${encodeURIComponent(only.join(','))}` + (after ? `&after=${encodeURIComponent(Object.entries(after).map(([id, n]) => `${id}:${n}`).join(','))}` : '');
  void (async () => {
    try {
      const res = await send(lock, 'GET', `/api/stream?${query}`, undefined, ctl.signal);
      if (!res.body) return;
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += decoder.decode(chunk, { stream: true });
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (block.startsWith('data: ')) onRow(JSON.parse(block.slice(6)) as LogRow);
        }
      }
    } catch {
      // aborted by stop(), or the server went away
    } finally {
      if (!ctl.signal.aborted) onLost?.();
    }
  })();
  return () => ctl.abort();
}

function clientOf(lock: Pick<LockInfo, 'port' | 'token'>, mine: Hosted | undefined, c: CliCtx, o: ConnectOptions): Host {
  const stops = new Set<() => void>();
  let closed = false;
  const stopStreams = () => { for (const s of [...stops]) s(); stops.clear(); };
  const host: Host = {
    own: mine !== undefined,
    url: base(lock.port),
    async call(method, route, body, headers) {
      const got = await send(lock, method, route, body, undefined, headers).then(async (r) => ({ status: r.status, text: await r.text() })).catch(() => { throw new Error(LOST); });
      let json: unknown;
      try { json = JSON.parse(got.text); } catch { /* an answer that is not json */ }
      return { status: got.status, json: json as never };
    },
    rows(only, onRow, after, onLost) {
      const stop = readRows(lock, only, onRow, after, onLost);
      stops.add(stop);
      return () => { stops.delete(stop); stop(); };
    },
    async release() {
      if (!mine) return;
      stopStreams();
      // the server sees our own stream close a moment after we do: wait that moment, so it is not named as "the app"
      await sleep(Math.min(o.stepMs ?? 1000, 100));
      let shown: string | undefined;
      let said = false;
      while (!closed) {
        const a = mine.active();
        if (a.busy.length === 0 && a.watchers === 0) break;
        if (!said) {
          said = true;
          c.out('Reins stays open while the app or another job uses it. Press Ctrl-C to close it.');
        }
        const lines = [...a.busy.map((b) => `  ${b.title}: ${b.status === 'waiting' ? 'needs you' : 'running'}`), ...(a.watchers > 0 ? ['  the app is open'] : [])].join('\n');
        if (lines !== shown) { shown = lines; c.out(lines); }
        await sleep(o.stepMs ?? 1000);
      }
      // closing waits for the background lanes (notes from a job): measured 30 s after a reply, so say it
      if (!closed) c.out('Closing Reins (it saves any notes first). Press Ctrl-C to skip.');
      await host.close();
    },
    async close() {
      closed = true;
      stopStreams();
      await mine?.close();
    },
  };
  return host;
}

/** Asks the lock's server until it answers. A lock that goes away: undefined. Still silent when `retryMs` is up: 'dead', the words printed. */
async function viaLock(c: CliCtx, file: string, o: ConnectOptions): Promise<Host | 'dead' | undefined> {
  const end = Date.now() + (o.retryMs ?? 10_000);
  await healLock(file);   // a corrected clock makes a running server's lock look old
  let held = runningLock(file);
  while (held) {
    const answered = await send(held, 'GET', '/api/state').then((r) => r.ok, () => false);
    if (answered) return clientOf(held, undefined, c, o);
    if (Date.now() >= end) return dead(c, held.pid);
    await sleep(o.stepMs ?? 250);
    held = runningLock(file);
  }
  return undefined;
}

function dead(c: CliCtx, pid: number): 'dead' {
  c.err(`Reins seems to be running (pid ${pid}) but does not answer. Close it, or delete ~/.reins/serve.lock.`);
  return 'dead';
}

/**
 * A client of the running server, else (`start`) the host of one in this process, else 'none'. 'dead': a lock whose server does not answer; its words are
 * printed and the caller returns 1.
 */
export async function connect(c: CliCtx, o: ConnectOptions): Promise<Host | 'none' | 'dead'> {
  const file = path.join(c.dir, 'serve.lock');
  let pid = 0;
  // Twice: a process that wins the lock between our look and our take makes us its client; losing again is a stuck lock.
  for (let attempt = 0; attempt < 2; attempt++) {
    const found = await viaLock(c, file, o);
    if (found) return found;
    if (!o.start) return 'none';
    try {
      const own = await hostServer({ ...serveOptions(c), ...(o.appDir ? { appDir: o.appDir } : {}) });
      return clientOf({ port: own.port, token: own.token }, own, c, o);
    } catch (e) {
      const running = (e as { running?: LockInfo }).running;
      if (!running) throw e;
      pid = running.pid;
    }
  }
  return dead(c, pid);
}
