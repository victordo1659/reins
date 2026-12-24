// The safe GET of the fetch mod (W32 F1): stdlib http/https only. A private address is refused (IP literals before any socket, names inside the
// request's own lookup, so the checked address is the one connected to), every redirect passes the same checks, a saved key in a URL is refused
// before any socket, and the body is counted after decompression. The caps are technical guards for the server, not user limits.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import type { Readable } from 'node:stream';

export const PRIVATE_WORDS = 'web_fetch does not open local or private addresses. To allow one, add it to fetch.allowHosts.';
export const KEY_URL_WORDS = 'That address holds a saved key, so it was not fetched.';
const MAX_REDIRECTS = 5;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const BLOCKED = new net.BlockList();
for (const [a, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) BLOCKED.addSubnet(a, bits, 'ipv4');
// `64:ff9b:1::`, `2002::` and `::ffff:0:0:0` carry an IPv4 address inside (which may be a private one); `fec0::` is the old site-local range.
for (const [a, bits] of [['::', 128], ['::1', 128], ['::', 96], ['::ffff:0:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) BLOCKED.addSubnet(a, bits, 'ipv6');

/** `::ffff:a.b.c.d` and `::ffff:aabb:ccdd` as the plain IPv4 address; anything else as it is. */
function unmap(ip: string): string {
  const m = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(ip);
  if (!m) return ip;
  if (m[1]) return m[1];
  const hi = parseInt(m[2]!, 16), lo = parseInt(m[3]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}
/** Whether an address is local or private (the ranges of spec D9). An unreadable address counts as blocked. */
export function isBlocked(ip: string): boolean {
  const a = unmap(ip.replace(/%.*$/, ''));
  const family = net.isIP(a);
  return family === 0 ? true : BLOCKED.check(a, family === 4 ? 'ipv4' : 'ipv6');
}

export interface GetOpts {
  method?: string;
  body?: string | Buffer;
  headers?: Record<string, string>;
  /** 0 or less arms no timer (media rows: Stop is the limit). */
  timeoutMs: number;
  /** Ends the read with "Stopped." */
  signal?: AbortSignal;
  maxBytes: number;
  /** `host` or `host:port` entries the user allows. */
  allowHosts: string[];
  allowPrivate: boolean;
  /** Whether a text holds a saved key. */
  has(s: string): boolean;
  /** Answers every address of a name; tests inject it. */
  lookup?: (host: string) => Promise<Array<{ address: string; family: number }>>;
}
export interface GetResult { status: number; finalUrl: string; headers: http.IncomingHttpHeaders; bytes: Buffer; cut: boolean; ip: string }

const defaultLookup = (host: string) => dns.promises.lookup(host, { all: true });

/** Query values named like a secret are written `***` (what a header may show of an address). */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...new Set(u.searchParams.keys())]) if (/key|token|secret|password|sig|auth|code/i.test(k)) u.searchParams.set(k, '***');
    u.username = '';
    u.password = '';
    return u.href;
  } catch { return url; }
}

const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
function allowed(u: URL, o: GetOpts): boolean {
  if (o.allowPrivate) return true;
  const h = hostOf(u), port = u.port || (u.protocol === 'https:' ? '443' : '80');
  return o.allowHosts.some((e) => { const x = e.toLowerCase().replace(/^\[([^\]]*)\]/, '$1'); return x === h || x === `${h}:${port}` || x === `[${h}]:${port}`; });
}

/**
 * The address to connect to for `host:port`, checked as `safeGet` checks a request (the same lookup, `isBlocked` and allow list); throws the words.
 * The browser's proxy asks this for every host the page touches.
 */
export async function checkedAddress(host: string, port: string, o: Pick<GetOpts, 'allowHosts' | 'allowPrivate' | 'lookup'>): Promise<string> {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  let u: URL;
  try { u = new URL(`http://${h.includes(':') ? `[${h}]` : h}:${port}`); } catch { throw new Error('That is not a web address.'); }
  const skip = allowed(u, o as GetOpts);
  if (net.isIP(h)) {
    if (isBlocked(h) && !skip) throw new Error(PRIVATE_WORDS);
    return h;
  }
  const list = await (o.lookup ?? defaultLookup)(h);
  if (list.length === 0) throw new Error(`The address ${h} was not found.`);
  if (!skip && list.some((a) => isBlocked(a.address))) throw new Error(PRIVATE_WORDS);
  return list[0]!.address;
}

function check(raw: string, o: GetOpts): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('That is not a web address.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('web_fetch opens only http and https addresses.');
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* a bad escape counts as the raw text */ }
  if (o.has(raw) || o.has(decoded) || o.has(u.href)) throw new Error(KEY_URL_WORDS);
  const host = hostOf(u);
  if (net.isIP(host) && isBlocked(host) && !allowed(u, o)) throw new Error(PRIVATE_WORDS);
  return u;
}

/** The body, decompressed and counted after that; at the cap the response and its socket are destroyed. */
function readBody(res: http.IncomingMessage, o: GetOpts, signal: AbortSignal): Promise<{ bytes: Buffer; cut: boolean }> {
  return new Promise((resolve, reject) => {
    const enc = String(res.headers['content-encoding'] ?? '').toLowerCase().trim();
    const src: Readable = enc === 'gzip' || enc === 'x-gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
    const parts: Buffer[] = [];
    let size = 0, done = false;
    const end = (f: () => void) => { if (!done) { done = true; signal.removeEventListener('abort', onAbort); f(); } };
    const stop = () => { src.destroy(); res.destroy(); res.socket?.destroy(); };
    const onAbort = () => end(() => { stop(); reject(new Error(o.signal?.aborted ? 'Stopped.' : 'The page took too long to answer.')); });
    signal.addEventListener('abort', onAbort);
    if (signal.aborted) return onAbort();
    src.on('data', (c: Buffer) => {
      if (done) return;
      const room = o.maxBytes - size;
      if (c.length >= room) { // at the cap
        parts.push(room > 0 ? c.subarray(0, room) : Buffer.alloc(0));
        size = o.maxBytes;
        end(() => { stop(); resolve({ bytes: Buffer.concat(parts), cut: true }); });
        return;
      }
      parts.push(c);
      size += c.length;
    });
    src.on('end', () => end(() => resolve({ bytes: Buffer.concat(parts), cut: false })));
    src.on('error', (e) => end(() => reject(new Error(`The page could not be read (${e.message}).`))));
    res.on('error', (e) => end(() => reject(new Error(`The page could not be read (${e.message}).`))));
    res.on('close', () => { if (!res.complete) end(() => reject(new Error('The connection closed before the page was read.'))); }); // a complete one ends through `src`, after the decoder has flushed
  });
}

/** One GET (or POST), redirects by hand. Throws plain words. */
export async function safeGet(url: string, o: GetOpts): Promise<GetResult> {
  const ctl = new AbortController();
  const timer = o.timeoutMs > 0 ? setTimeout(() => ctl.abort(), o.timeoutMs) : undefined; // one timer for the whole read, redirects included
  const onStop = () => ctl.abort();
  o.signal?.addEventListener('abort', onStop);
  try {
    if (o.signal?.aborted) throw new Error('Stopped.');
    let cur = check(url, o);
    let method = (o.method ?? 'GET').toUpperCase();
    let body = o.body;
    let extra = o.headers ?? {};
    for (let hop = 0; ; hop++) {
      const u = cur;
      const lookup = o.lookup ?? defaultLookup;
      const skipCheck = allowed(u, o);
      const headers: Record<string, string> = {
        'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,*/*;q=0.8', 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en-US,en;q=0.8',
        ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k.toLowerCase(), v])),
        ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}),
      };
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = (u.protocol === 'https:' ? https : http).request(u, {
          method, headers, agent: false, signal: ctl.signal,
          // The check sits here so the address that was checked is the one connected to.
          lookup: ((host: string, opts: dns.LookupOptions, cb: (...a: unknown[]) => void) => {
            lookup(host).then((list) => {
              if (list.length === 0) throw new Error(`The address ${host} was not found.`);
              if (!skipCheck && list.some((a) => isBlocked(a.address))) throw new Error(PRIVATE_WORDS);
              if (opts?.all) cb(null, list.map((a) => ({ address: a.address, family: a.family })));
              else cb(null, list[0]!.address, list[0]!.family);
            }).catch((e) => cb(e instanceof Error ? e : new Error(String(e))));
          }) as never,
        }, resolve);
        req.on('error', (e) => reject(ctl.signal.aborted ? new Error(o.signal?.aborted ? 'Stopped.' : 'The page took too long to answer.') : e));
        if (body !== undefined) req.write(body);
        req.end();
      });
      const loc = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume();
        res.socket?.destroy();
        if (hop >= MAX_REDIRECTS) throw new Error('The address redirects too many times.');
        let next: string;
        try { next = new URL(loc, u).href; } catch { throw new Error('The address redirects to something that is not an address.'); }
        const nu = check(next, o);
        if (nu.origin !== u.origin) {
          extra = {}; // what the caller set (a search key) does not follow to another site
          if (body !== undefined && (res.statusCode === 307 || res.statusCode === 308)) throw new Error('The address redirects the request body to another site, so it was not sent.'); // the body may hold a key
        }
        if (res.statusCode !== 307 && res.statusCode !== 308) { method = 'GET'; body = undefined; }
        cur = nu;
        continue;
      }
      const ip = res.socket?.remoteAddress ?? '';
      const { bytes, cut } = await readBody(res, o, ctl.signal);
      return { status: res.statusCode ?? 0, finalUrl: u.href, headers: res.headers, bytes, cut, ip: unmap(ip) };
    }
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onStop);
  }
}
