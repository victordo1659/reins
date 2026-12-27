// A login whose page sends the browser back to this computer (`http://localhost:<port>/...`): Reins answers there, so nothing has to be pasted.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Caught { ok: boolean; message: string }
export interface LoginCatch { close(): void; /** Settles when the browser has got the page that says the login worked. */ served: Promise<void> }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (r: Caught) => `<!doctype html><meta charset="utf-8"><title>Reins</title><body style="font:16px system-ui;max-width:32em;margin:20vh auto;padding:0 1em">`
  + `<h1>${r.ok ? 'Logged in' : 'The login did not work'}</h1><p>${esc(r.message)}${r.ok ? ' You can close this tab and go back to Reins.' : ''}</p>`;

/**
 * Listens at `redirect` and gives `finish` the address the browser came with (`finish` checks its state). Undefined when the address is not on this
 * computer, or its port is taken: the person pastes the address then. Only this computer can reach it. It stops after a login that worked, or after `ms`.
 */
export async function catchLogin(redirect: string, finish: (address: string) => Promise<Caught>, ms = 10 * 60_000): Promise<LoginCatch | undefined> {
  const u = new URL(redirect);
  // `localhost` is either of the two, as the browser likes
  const hosts = u.protocol !== 'http:' ? [] : ({ localhost: ['127.0.0.1', '::1'], '127.0.0.1': ['127.0.0.1'], '[::1]': ['::1'] } as Record<string, string[]>)[u.hostname] ?? [];
  let served!: () => void;
  const done = new Promise<void>((r) => { served = r; });
  const servers: http.Server[] = [];
  const close = () => { clearTimeout(timer); for (const s of servers) s.close(); };
  const timer = setTimeout(() => close(), ms);
  timer.unref();
  const answer = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const at = `${u.origin}${req.url ?? '/'}`;
    if (req.method !== 'GET' || !URL.canParse(at) || new URL(at).pathname !== u.pathname) { res.writeHead(404, { connection: 'close' }).end(); return; }
    const r = await finish(at).catch((): Caught => ({ ok: false, message: 'Go back to Reins and press Log in again.' }));
    if (r.ok) res.once('close', () => { close(); served(); });
    res.writeHead(r.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' }).end(page(r));
  };
  for (const host of hosts) {
    const s = http.createServer((req, res) => void answer(req, res));
    const up = await new Promise<boolean>((r) => { s.once('error', () => r(false)); s.listen(Number(u.port || 80), host, () => r(true)); });
    if (!up) continue;
    s.on('error', () => undefined);
    s.unref();
    servers.push(s);
  }
  if (!servers.length) { close(); return undefined; }
  return { close, served: done };
}

/** A port that is free now (tests). */
export const freePort = (): Promise<number> => new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => r(port)); }); });
