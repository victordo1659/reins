// web_search (W32 F1): the backends are `search` data mods. Order: keyed ones with a key set (by `order`), then keyless ones; `fetch.search` first.
// A backend that throws, answers non-2xx, shows a bot page or gives 0 results passes to the next; the words name each one that failed.
import type { GetOpts, GetResult } from './net.js';

export interface SearchMod {
  id: string;
  label: string;
  order: number;
  url: string;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  keys?: Array<{ env: string }>;
  format: 'json' | 'ddg-html' | 'rss';
  results?: { list: string; title: string; url: string; text: string };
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
  const s = (v: unknown) => (typeof v === 'string' ? plain(v) : '');
  return list.map((x) => ({ title: s(dot(x, r.title)), url: s(dot(x, r.url)), text: s(dot(x, r.text)) })).filter((h) => /^https?:\/\//.test(h.url));
}

const jsonText = (s: string) => JSON.stringify(s).slice(1, -1);
function fill(mod: SearchMod, query: string, count: number, key: string | undefined): { url: string; body?: string; headers: Record<string, string> } {
  const json = Object.entries(mod.headers ?? {}).some(([k, v]) => /^content-type$/i.test(k) && /json/i.test(v));
  const hole = (s: string, q: (x: string) => string) => s.replaceAll('{query}', q(query)).replaceAll('{count}', String(count)).replaceAll('{key}', key ?? '');
  return {
    url: mod.url.replaceAll('{query}', encodeURIComponent(query)).replaceAll('{count}', String(count)),
    ...(mod.body !== undefined ? { body: hole(mod.body, json ? jsonText : encodeURIComponent) } : {}),
    headers: Object.fromEntries(Object.entries(mod.headers ?? {}).map(([k, v]) => [k, v.replaceAll('{key}', key ?? '')])),
  };
}

async function ask(mod: SearchMod, query: string, count: number, env: SearchEnv, key: string | undefined): Promise<Hit[]> {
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
export function backendsOf(mods: SearchMod[], env: Pick<SearchEnv, 'key' | 'first'>): SearchMod[] {
  const keyOf = (m: SearchMod) => (m.keys ?? []).map((k) => env.key(m, k.env)).find(Boolean);
  const ready = mods.filter((m) => !m.keys?.length || keyOf(m));
  const keyed = ready.filter((m) => m.keys?.length).sort((a, b) => a.order - b.order);
  const free = ready.filter((m) => !m.keys?.length).sort((a, b) => a.order - b.order);
  const all = [...keyed, ...free];
  const pick = env.first ? all.find((m) => m.id === env.first) : undefined;
  return pick ? [pick, ...all.filter((m) => m !== pick)] : all;
}

export async function webSearch(query: string, count: number, env: SearchEnv): Promise<string> {
  if (env.has(query)) throw new Error(KEY_QUERY_WORDS);
  const now = env.now?.() ?? Date.now();
  const backoff = env.backoff ?? THE_BACKOFF;
  const order = backendsOf(env.mods, env);
  if (order.length === 0) throw new Error('No search backend is ready. Add a search mod or set its key.');
  const failed: string[] = [];
  for (const mod of order) {
    if ((backoff.get(mod.id) ?? 0) > now) { failed.push(`${mod.label}: skipped for a while after a bot check`); continue; }
    try {
      const key = (mod.keys ?? []).map((k) => env.key(mod, k.env)).find(Boolean);
      const hits = await ask(mod, query, count, env, key);
      return [...hits.map((h, i) => `${i + 1}. ${h.title || h.url}\n   ${h.url}${h.text ? `\n   ${h.text.length > SNIPPET_MAX ? `${h.text.slice(0, SNIPPET_MAX - 3)}...` : h.text}` : ''}`), `Search by ${mod.label}.`].join('\n');
    } catch (e) {
      if (e instanceof Blocked) backoff.set(mod.id, now + BACKOFF_MS);
      failed.push(`${mod.label}: ${(e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 200)}`);
    }
  }
  throw new Error(`Search failed. ${failed.join('; ')}.`);
}
