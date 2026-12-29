// The fetch mod (W32): web_search and web_fetch.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { readSecrets } from '../../secrets.js';
import type { Media } from '@reins/core';
import type { LoadedMod, ModApi, ToolRunCtx } from '../types.js';
import { dumpDom, findBrowser } from './browser.js';
import { mcpCall } from './mcp.js';
import { checkedAddress, maskUrl, safeGet, type GetOpts, type GetResult } from './net.js';
import { decode, parse } from './parse-worker.js';
import { previews } from './preview.js';
import { readLong, wantsReader } from './reader.js';
import { webSearch, searchModOf, type SearchMod } from './search.js';
import { headerCharset, sniffBody } from './sniff.js';

/** The enabled `search` mods, as the loader loaded them (its manifest checks and its `problems` already applied). */
export function searchMods(loaded: LoadedMod[]): SearchMod[] {
  return loaded.flatMap((l) => {
    const m = l.manifest as Record<string, unknown> | undefined;
    if (!m || !l.enabled || l.problems.length || l.kind !== 'search') return [];
    const row = searchModOf(l.id, m);
    return row ? [row] : [];
  });
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);

export function runSearch(input: Record<string, unknown>, ctx: ToolRunCtx, env: NodeJS.ProcessEnv): Promise<string> {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (!query) return Promise.reject(new Error('Say what to search for.'));
  const count = Math.min(10, Math.max(1, Math.floor(num(input.count, 5))));
  const secrets = readSecrets(ctx.home);
  const timeoutMs = num(ctx.setting('fetch.timeoutMs'), 30_000), maxBytes = num(ctx.setting('fetch.maxBytes'), 10_485_760);
  const first = ctx.setting('fetch.search'), order = ctx.setting('fetch.searchOrder');
  const provider = ctx.provider;
  const protocolOf = (id: string) => (ctx.loaded('provider').find((l) => l.id === id)?.manifest as { protocol?: string } | undefined)?.protocol;
  return webSearch(query, count, {
    mods: searchMods(ctx.loaded('search')),
    key: (m, name) => secrets.get(`${m.id}:${name}`) || env[name] || undefined,
    // A search mod's own address is the one place a private host (the user's SearXNG) may be asked: its host is allowed, nothing else.
    get: (url, o) => safeGet(url, { ...o, timeoutMs, maxBytes, allowHosts: [new URL(url).host], allowPrivate: false, has: ctx.has }),
    has: ctx.has,
    ...(typeof first === 'string' && first ? { first } : {}),
    ...(Array.isArray(order) ? { searchOrder: order.map(String) } : {}),
    ...(provider ? {
      provider,
      // A chat on another provider of the same protocol that has a `nativeSearch` tool may use the row too (an API-key `anthropic` chat and `search-native-claude`).
      nativeOk: (rowProvider: string) => {
        const mine = ctx.loaded('provider').find((l) => l.id === provider)?.manifest as { nativeSearch?: unknown } | undefined;
        return !!mine?.nativeSearch && !!protocolOf(provider) && protocolOf(provider) === protocolOf(rowProvider);
      },
      native: (q: string, n: number) => ctx.ask({ prompt: `Search the web for: ${q}\nGive up to ${n} results, one per line, as: title | url | one short sentence. No other text.`, native: 'search' }),
    } : {}),
  });
}

const TEXT_CAP = 2_000_000;
const NO_BROWSER = 'This page needs JavaScript and no browser was found; set fetch.browser.';
const SLOW = 'The page took too long to answer.'; // net.ts: the one throw that is the site, not the address

interface FetchDeps {
  parse: typeof parse;
  dumpDom: typeof dumpDom;
  browser: (setting: string) => string | undefined;
}
const realDeps: FetchDeps = { parse, dumpDom, browser: (s) => findBrowser(s, process.platform, fs.existsSync) };

const hostOf = (input: Record<string, unknown>): string | undefined => {
  try { return new URL(String(input.url)).host || undefined; } catch { return undefined; }
};

const walk = (v: unknown, p: string): unknown => p.split('.').reduce<unknown>((x, k) => (typeof x === 'object' && x !== null ? (x as Record<string, unknown>)[k] : undefined), v);
/** `extract` args with `{url}` filled; Parallel's `session_id` is a random id for this call (rate limiting only). */
const fillUrl = (v: unknown, url: string): unknown => {
  if (typeof v === 'string') return v.replaceAll('{url}', url);
  if (Array.isArray(v)) return v.map((x) => fillUrl(x, url));
  if (typeof v === 'object' && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'session_id' ? randomBytes(16).toString('hex') : fillUrl(x, url)]));
  return v;
};

/** The page through the keyless backends that read pages, in rank order; the first that gives text wins. Only called for an address that passed `safeGet`'s check and holds no saved key. */
async function extractVia(url: string, ctx: ToolRunCtx, o: { timeoutMs: number; maxBytes: number }): Promise<{ label: string; title: string; text: string } | undefined> {
  if (ctx.has(url)) return undefined;
  // The user's allow list and `allowPrivate` let the first read reach an intranet host; a third party must never be sent that address.
  try { const u = new URL(url); await checkedAddress(u.hostname, u.port || (u.protocol === 'https:' ? '443' : '80'), { allowHosts: [], allowPrivate: false }); } catch { return undefined; }
  const get = (u: string, g: Pick<GetOpts, 'method' | 'body' | 'headers'>) => safeGet(u, { ...g, ...o, allowHosts: [new URL(u).host], allowPrivate: false, has: ctx.has });
  for (const m of searchMods(ctx.loaded('search')).filter((s) => s.extract).sort((a, b) => a.order - b.order)) {
    const ex = m.extract!;
    try {
      let text: unknown;
      if (typeof ex.tool === 'string' && m.url) {
        const raw = await mcpCall(get, m.url, ex.tool, fillUrl(ex.args, url));
        text = typeof ex.text === 'string' ? walk(JSON.parse(raw), ex.text) : raw;
      } else if (typeof ex.url === 'string') {
        const res = await get(ex.url.replaceAll('{url}', encodeURIComponent(url)), { method: 'GET', ...(m.headers ? { headers: m.headers } : {}) });
        if (res.status < 200 || res.status > 299) continue;
        text = typeof ex.text === 'string' ? walk(JSON.parse(res.bytes.toString('utf8')), ex.text) : res.bytes.toString('utf8');
      }
      if (typeof text === 'string' && text.trim()) return { label: m.label, title: /^# (.+)$/m.exec(text)?.[1]?.trim() ?? '', text: text.trim() };
    } catch { /* this backend failed or is rate limited: the next one */ }
  }
  return undefined;
}

/** web_fetch: one safe GET, then HTML and PDF through the parse worker; a thin page is read again in a browser. A long page, or one with a question, goes through the reader. */
export async function runFetch(input: Record<string, unknown>, ctx: ToolRunCtx, deps: FetchDeps = realDeps): Promise<string | { text: string; media: Media[] }> {
  const url = typeof input.url === 'string' ? input.url.trim() : '';
  if (!url) throw new Error('Say which address to read.');
  const question = typeof input.question === 'string' && input.question.trim() ? input.question.trim() : undefined;
  const timeoutMs = num(ctx.setting('fetch.timeoutMs'), 30_000), maxBytes = num(ctx.setting('fetch.maxBytes'), 10_485_760);
  const minChars = Number(ctx.setting('fetch.minChars') ?? 500);
  const allow = ctx.setting('fetch.allowHosts');
  const allowHosts = Array.isArray(allow) ? allow.map(String) : [], allowPrivate = ctx.setting('fetch.allowPrivate') === true;
  const digest = ctx.setting('fetch.digest') !== false;
  let r: GetResult | undefined, slow = '';
  try { r = await safeGet(url, { timeoutMs, maxBytes, allowHosts, allowPrivate, has: ctx.has }); } catch (e) { if (!(e instanceof Error) || e.message !== SLOW) throw e; slow = e.message; }
  const shown = r?.finalUrl ?? url;
  const head = (title: string, how: string, chars: number, extra: string[] = []) =>
    [`URL: ${maskUrl(shown)}`, ...(title ? [`Title: ${title}`] : []), `Read with: ${how}`, `${chars} chars`, ...(r?.cut ? [`The page was cut at ${Math.round(maxBytes / 1_048_576)} MB.`] : []), ...extra].join('\n');
  const cap = (s: string) => (s.length > TEXT_CAP ? `${s.slice(0, TEXT_CAP)}\n\n[The text was cut at ${TEXT_CAP} chars.]` : s);
  // The text, whole or through the reader (a question, or a page over 20,000 chars when `fetch.digest` is on).
  const finish = async (title: string, how: string, t: string, extra: string[] = []): Promise<string> => {
    if (!wantsReader({ text: t, question, digest, ctx })) return `${head(title, how, t.length, extra)}\n\n${t}`;
    const o = await readLong({ text: t, title, url: maskUrl(shown), ...(question ? { question } : {}), digest, ctx });
    return `${head(title, how, o.chars, [...extra, ...o.extra])}\n\n${o.body}`;
  };
  const via = async (): Promise<string | undefined> => {
    const x = await extractVia(r?.finalUrl ?? url, ctx, { timeoutMs, maxBytes });
    return x ? finish(x.title, x.label, cap(x.text)) : undefined;
  };

  if (!r || r.status === 401 || r.status === 403 || r.status === 429 || r.status >= 500) {
    const got = await via();
    if (got) return got;
    if (!r) throw new Error(slow);
  }
  if (r.status >= 400) return `The page answered ${r.status}, so there is nothing to read at ${maskUrl(r.finalUrl)}.`;

  const contentType = String(r.headers['content-type'] ?? ''), charset = headerCharset(contentType);
  const body = sniffBody(r.bytes, contentType);
  if (body.kind === 'binary') return `This is ${body.label} (${Math.max(1, Math.round(r.bytes.length / 1024))} KB); web_fetch reads pages and PDFs.`;
  if (body.kind === 'text') return finish('', 'plain', cap(decode(r.bytes, charset ?? 'utf-8')));
  if (body.kind === 'pdf') {
    const p = await deps.parse('pdf', r.bytes, r.finalUrl, { timeoutMs });
    if ('error' in p) return p.error;
    if (p.scan) {
      if (!ctx.accepts('application/pdf')) return `${head('', 'pdf', p.text.length)}\n\nThis PDF is a scan with no text, and this model cannot read a PDF file directly.`;
      return { text: `${head('', 'pdf', p.text.length)}\n\nThis PDF is a scan with no text; the file is attached.`, media: [await ctx.putMedia(r.bytes, 'page.pdf')] };
    }
    return finish('', 'pdf', cap(p.text), [`${p.pages} pages`]);
  }

  let page = await deps.parse('html', r.bytes, r.finalUrl, { timeoutMs, ...(charset ? { charset } : {}) });
  if ('error' in page) return page.error;
  let how = 'plain', note = '';
  if (page.chars < minChars || input.browser === true) {
    const exe = deps.browser(String(ctx.setting('fetch.browser') ?? ''));
    if (!exe) note = NO_BROWSER;
    else {
      try {
        const dom = await deps.dumpDom(exe, r.finalUrl, { allowHosts, allowPrivate }, ctx.signal, { maxBytes });
        const again = await deps.parse('html', Buffer.from(dom), r.finalUrl, { timeoutMs, charset: 'utf-8' }); // the browser's text, whatever the page's <meta> says
        if (!('error' in again) && again.chars > page.chars) { page = again; how = 'browser'; }
      } catch (e) { note = `The browser could not read this page (${e instanceof Error ? e.message : String(e)}).`; }
    }
  }
  // Still thin after the browser: a keyless reader may do better. Its text wins only when it is longer.
  if (page.chars < minChars) {
    const x = await extractVia(r.finalUrl, ctx, { timeoutMs, maxBytes });
    if (x && x.text.length > page.chars) return finish(x.title || page.title, x.label, cap(x.text));
  }
  return finish(page.title, how, cap(page.markdown), note ? [note] : []);
}

export default function activate(api: ModApi): void {
  api.registerRoute('link', (host) => {
    const preview = previews(host);
    return async (r) => {
      const url = r.query.get('url') ?? '';
      if (r.method !== 'GET' || r.sub !== 'preview' || !url) return { status: 404, body: { error: 'Not found.' } };
      return { status: 200, body: await preview(url) };
    };
  });
  api.registerTool({
    spec: {
      name: 'web_fetch',
      description: 'Read a web page or PDF as Markdown text. Pass question to get just the answer from the page. A long page comes back as a digest, with the whole page saved to a file you can Read or Grep. Pages that need JavaScript open in a browser. No local or private addresses.',
      schema: { type: 'object', properties: { url: { type: 'string', description: 'The http or https address.' }, question: { type: 'string', description: 'What you want to know from the page. Gives the answer, not the page.' }, browser: { type: 'boolean', description: 'Open it in a browser, for a page that needs JavaScript.' } }, required: ['url'], additionalProperties: false },
    },
    askKey: hostOf,
    run: (input, ctx) => runFetch(input, ctx),
  });
  api.registerTool({
    spec: {
      name: 'web_search',
      description: 'Search the web. Gives numbered results: a title, an address and a short text each. To read a page, use web_fetch with its address.',
      schema: { type: 'object', properties: { query: { type: 'string', description: 'What to search for.' }, count: { type: 'integer', minimum: 1, maximum: 10, description: 'How many results, 5 if left out.' } }, required: ['query'], additionalProperties: false },
      readOnly: true,
    },
    run: (input, ctx) => runSearch(input, ctx, api.env),
  });
}
