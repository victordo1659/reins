// web_search (W32 F1, W33 W1): the backends are `search` data mods, ready ones tried by `order` alone; `fetch.searchOrder` ids (then `fetch.search`) first.
// A backend that throws, answers non-2xx, shows a bot page, is rate limited or gives 0 results passes to the next; the words name each one that failed.
import { randomBytes } from 'node:crypto';
import { mcpCall, parseExaText } from './mcp.js';
import type { GetOpts, GetResult } from './net.js';

export interface SearchMod {
  id: string;
  label: string;
  order: number;
  /** None on a `native` row. */
  url?: string;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  keys?: Array<{ env: string }>;
  format: 'json' | 'ddg-html' | 'rss' | 'native' | 'mcp';
  results?: { list: string; title: string; url: string; text: string };
  /** `native`: the provider whose own search this row uses. */
  provider?: string;
  /** `mcp`: the tool, its arguments (`{query}` and `{count}` filled) and how its text is read. */
  tool?: string;
  args?: unknown;
  inner?: 'exa-text' | 'json';
  /** How web_fetch reads a page through this backend (W2). */
  extract?: Record<string, unknown>;
}
/** A `search` manifest as a row, or undefined when it is not one the formats here can run. */
export function searchModOf(id: string, m: Record<string, unknown>): SearchMod | undefined {
  const f = m.format;
  if (f !== 'json' && f !== 'ddg-html' && f !== 'rss' && f !== 'native' && f !== 'mcp') return undefined;
  if (f === 'native' ? typeof m.provider !== 'string' : typeof m.url !== 'string') return undefined;
  return {
    id, label: typeof m.label === 'string' ? m.label : id, order: typeof m.order === 'number' ? m.order : 100, format: f,
    ...(typeof m.url === 'string' ? { url: m.url } : {}), ...(m.method === 'POST' ? { method: 'POST' as const } : {}), ...(typeof m.body === 'string' ? { body: m.body } : {}),
    ...(m.headers ? { headers: m.headers as Record<string, string> } : {}), ...(Array.isArray(m.keys) ? { keys: m.keys as Array<{ env: string }> } : {}),
    ...(m.results ? { results: m.results as SearchMod['results'] } : {}), ...(typeof m.provider === 'string' ? { provider: m.provider } : {}),
    ...(typeof m.tool === 'string' ? { tool: m.tool } : {}), ...(m.args !== undefined ? { args: m.args } : {}), ...(m.inner ? { inner: m.inner as SearchMod['inner'] } : {}),
    ...(m.extract ? { extract: m.extract as Record<string, unknown> } : {}),
  };
}
export interface Hit { title: string; url: string; text: string }
export interface SearchEnv {
  mods: SearchMod[];
  /** The saved key for `<id>:<NAME>`, else the env var `NAME`. */
  key(mod: SearchMod, name: string): string | undefined;
  /** The one GET; the caller binds the timeout, the caps and the allowed host of the mod's own address. */
  get(url: string, o: Pick<GetOpts, 'method' | 'body' | 'headers'>): Promise<Pick<GetResult, 'status' | 'bytes'>>;
  has(s: string): boolean;
  /** The `fetch.search` setting. */
  first?: string;
  /** The `fetch.searchOrder` setting: row ids tried before the rest. */
  searchOrder?: string[];
  /** The chat's provider id. A `native` row is ready only when it is the row's `provider` (or `nativeOk` says its protocol may use it). */
  provider?: string;
  nativeOk?(provider: string): boolean;
  /** One search on the chat's own provider: the reply text and its result blocks. Not given where the host cannot (W2 supplies it through `ctx.ask`). */
  native?(query: string, count: number): Promise<{ text: string; raw?: unknown }>;
  now?(): number;
  /** Per backend: when it may be asked again. Module-wide unless a test passes its own. */
  backoff?: Map<string, number>;
}

const BACKOFF_MS = 10 * 60_000;
const SNIPPET_MAX = 300;
const THE_BACKOFF = new Map<string, number>();
export const KEY_QUERY_WORDS = 'That search holds a saved key, so it was not sent.';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s: string): string =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) => {
    if (n) return ENTITIES[String(n).toLowerCase()] ?? m;
    const c = d ? Number(d) : parseInt(h, 16);
    try { return String.fromCodePoint(c); } catch { return m; }
  });
const plain = (s: string) => decodeEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

class Blocked extends Error {}
/** What a rate limit says (Hermes web/keyless_mcp.py:39). */
const RATE_LIMIT = /rate.?limit|too many requests|\b429\b|quota exceeded|slow down/i;
// Parallel's free tier wants a random id per process (rate limiting only); no user id is ever sent.
const SESSION_ID = randomBytes(16).toString('hex');

export function parseDdg(html: string): Hit[] {
  const out: Hit[] = [];
  const tags = [...html.matchAll(/<a\b[^>]*\bclass="[^"]*\bresult__a\b[^"]*"[^>]*>/g)];
  tags.forEach((m, i) => {
    const href = /\bhref="([^"]*)"/.exec(m[0])?.[1];
    if (!href) return;
    const at = m.index! + m[0].length;
    const close = html.indexOf('</a>', at);
    const next = i + 1 < tags.length ? tags[i + 1]!.index! : html.length;
    let url: string;
    try {
      const u = new URL(decodeEntities(href), 'https://duckduckgo.com');
      url = u.pathname === '/l/' ? (u.searchParams.get('uddg') ?? '') : u.href;
      if (u.hostname.endsWith('duckduckgo.com') && u.pathname !== '/l/') return; // an ad or an inner link
    } catch { return; }
    if (!/^https?:\/\//.test(url)) return;
    const snip = /\bclass="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/.exec(html.slice(close, next));
    out.push({ title: plain(html.slice(at, close)), url, text: snip ? plain(snip[1]!) : '' });
  });
  return out;
}

export function parseRss(xml: string): Hit[] {
  const out: Hit[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const f = (tag: string) => plain(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(m[1]!)?.[1] ?? '');
    const url = f('link');
    if (/^https?:\/\//.test(url)) out.push({ title: f('title'), url, text: f('description') });
  }
  return out;
}

const dot = (v: unknown, p: string): unknown => p.split('.').reduce<unknown>((x, k) => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>)[k] : undefined), v);
export function parseJson(text: string, r: NonNullable<SearchMod['results']>): Hit[] {
  const list = dot(JSON.parse(text), r.list);
  if (!Array.isArray(list)) return [];
  const s = (v: unknown) => (typeof v === 'string' ? plain(v) : Array.isArray(v) ? plain(v.filter((x) => typeof x === 'string').join(' ')) : '');
  return list.map((x) => ({ title: s(dot(x, r.title)), url: s(dot(x, r.url)), text: s(dot(x, r.text)) })).filter((h) => /^https?:\/\//.test(h.url));
}

const jsonText = (s: string) => JSON.stringify(s).slice(1, -1);
function fill(mod: SearchMod, query: string, count: number, key: string | undefined): { url: string; body?: string; headers: Record<string, string> } {
  const json = Object.entries(mod.headers ?? {}).some(([k, v]) => /^content-type$/i.test(k) && /json/i.test(v));
  const hole = (s: string, q: (x: string) => string) => s.replaceAll('{query}', q(query)).replaceAll('{count}', String(count)).replaceAll('{key}', key ?? '');
  return {
    url: mod.url!.replaceAll('{query}', encodeURIComponent(query)).replaceAll('{count}', String(count)),
    ...(mod.body !== undefined ? { body: hole(mod.body, json ? jsonText : encodeURIComponent) } : {}),
    headers: Object.fromEntries(Object.entries(mod.headers ?? {}).map(([k, v]) => [k, v.replaceAll('{key}', key ?? '')])),
  };
}

/** `args` with `{query}` and `{count}` filled; a string that is only `{count}` becomes a number, and `session_id` is the process's random id. */
function fillArgs(v: unknown, query: string, count: number): unknown {
  if (typeof v === 'string') return v === '{count}' ? count : v.replaceAll('{query}', query).replaceAll('{count}', String(count));
  if (Array.isArray(v)) return v.map((x) => fillArgs(x, query, count));
  if (typeof v === 'object' && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'session_id' ? SESSION_ID : fillArgs(x, query, count)]));
  return v;
}

/** The urls a native reply's result blocks name (Messages `web_search_result`, Responses `web_search_call` sources): any `url` string inside. */
function urlsIn(v: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => urlsIn(x, into));
  else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) { if (k === 'url' && typeof x === 'string') into.add(x); else urlsIn(x, into); }
  return into;
}

/** `title | url | one line` lines, kept only when the url is one the provider's result blocks hold (the small model's lines are never trusted alone). */
export function parseNative(text: string, raw: unknown): Hit[] {
  const known = urlsIn(raw);
  const out: Hit[] = [];
  for (const line of text.split(/\r\n|\r|\n/)) {
    const parts = line.split('|').map((p) => p.trim());
    const at = parts.findIndex((p) => /^https?:\/\/\S+$/.test(p));
    if (at < 0 || !known.has(parts[at]!)) continue;
    out.push({ title: plain(parts.slice(0, at).join(' | ').replace(/^(?:\d+[.)]|[-*])\s*/, '')), url: parts[at]!, text: plain(parts.slice(at + 1).join(' | ')) });
  }
  return out;
}

async function ask(mod: SearchMod, query: string, count: number, env: SearchEnv, key: string | undefined): Promise<Hit[]> {
  if (mod.format === 'native') {
    const r = await env.native!(query, count);
    const hits = parseNative(r.text, r.raw);
    if (hits.length === 0) throw new Error('it gave no results');
    return hits.slice(0, count);
  }
  if (mod.format === 'mcp') {
    const text = await mcpCall(env.get, mod.url!, mod.tool!, fillArgs(mod.args, query, count));
    const hits = mod.inner === 'exa-text' ? parseExaText(text) : parseJson(text, mod.results!);
    if (hits.length === 0) throw new Error('it gave no results');
    return hits.slice(0, count);
  }
  const f = fill(mod, query, count, key);
  const res = await env.get(f.url, { method: mod.method ?? 'GET', ...(f.body !== undefined ? { body: f.body } : {}), headers: f.headers });
  if (res.status === 202 && mod.format === 'ddg-html') throw new Blocked('it showed a bot check');
  if (res.status < 200 || res.status > 299) throw new Error(`it answered ${res.status}`);
  const text = res.bytes.toString('utf8');
  const hits = mod.format === 'json' ? parseJson(text, mod.results!) : mod.format === 'rss' ? parseRss(text) : parseDdg(text);
  if (hits.length === 0) throw new Error('it gave no results');
  return hits.slice(0, count);
}

/** The backends in the order they are tried. */
export function backendsOf(mods: SearchMod[], env: Pick<SearchEnv, 'key' | 'first' | 'searchOrder' | 'provider' | 'nativeOk' | 'native'>): SearchMod[] {
  const keyOf = (m: SearchMod) => (m.keys ?? []).map((k) => env.key(m, k.env)).find(Boolean);
  const ready = mods
    .filter((m) => (m.format === 'native' ? !!env.native && !!m.provider && (m.provider === env.provider || !!env.nativeOk?.(m.provider)) : !m.keys?.length || keyOf(m)))
    .sort((a, b) => a.order - b.order);
  const firsts = [...(env.searchOrder ?? []), ...(env.first ? [env.first] : [])].flatMap((id) => ready.filter((m) => m.id === id));
  return [...new Set([...firsts, ...ready])];
}

export async function webSearch(query: string, count: number, env: SearchEnv): Promise<string> {
  if (env.has(query)) throw new Error(KEY_QUERY_WORDS);
  const now = env.now?.() ?? Date.now();
  const backoff = env.backoff ?? THE_BACKOFF;
  const order = backendsOf(env.mods, env);
  if (order.length === 0) throw new Error('No search backend is ready. Add a search mod or set its key.');
  const failed: string[] = [];
  for (const mod of order) {
    if ((backoff.get(mod.id) ?? 0) > now) { failed.push(`${mod.label}: skipped for a while after it failed`); continue; }
    try {
      const key = (mod.keys ?? []).map((k) => env.key(mod, k.env)).find(Boolean);
      const hits = await ask(mod, query, count, env, key);
      return [...hits.map((h, i) => `${i + 1}. ${h.title || h.url}\n   ${h.url}${h.text ? `\n   ${h.text.length > SNIPPET_MAX ? `${h.text.slice(0, SNIPPET_MAX - 3)}...` : h.text}` : ''}`), ...(failed.length ? [`Failed first: ${failed.join('; ')}.`] : []), `Search by ${mod.label}.`].join('\n');
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ');
      // A bot check, a rate limit, or a native call the provider refuses (400) will fail again soon: do not pay for it each search. `pause_turn` is not backed off.
      if (e instanceof Blocked || RATE_LIMIT.test(why) || (mod.format === 'native' && /\banswered 400\b/.test(why))) backoff.set(mod.id, now + BACKOFF_MS);
      failed.push(`${mod.label}: ${why.slice(0, 200)}`);
    }
  }
  throw new Error(`Search failed. ${failed.join('; ')}.`);
}
