// The fetch mod (W32): web_search and web_fetch.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSecrets } from '../../secrets.js';
import { readDisabled } from '../actions.js';
import type { Media } from '@reins/core';
import type { ModApi, ToolRunCtx } from '../types.js';
import { dumpDom, findBrowser } from './browser.js';
import { maskUrl, safeGet } from './net.js';
import { parse } from './parse-worker.js';
import { sniffBody } from './sniff.js';
import { webSearch, type SearchMod } from './search.js';

const BUNDLED = fileURLToPath(new URL('../', import.meta.url));
const FORMATS = ['json', 'ddg-html', 'rss'];

/**
 * The enabled `search` mods, a user mod over the bundled one of the same id. The loader has checked each manifest already; this only keeps what it can use.
 * ponytail: read from the folders on each search (a few small files); the tool context has no registry yet, so this is the one door.
 */
export function searchMods(home: string): SearchMod[] {
  const off = readDisabled(home);
  const found = new Map<string, SearchMod>();
  for (const dir of [BUNDLED, path.join(home, 'mods')]) {
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(dir, name, 'mod.json'), 'utf8')) as Record<string, unknown>;
        if (m.kind !== 'search' || typeof m.id !== 'string' || off.has(m.id) || typeof m.url !== 'string' || !FORMATS.includes(m.format as string)) { if (m.kind === 'search' && typeof m.id === 'string') found.delete(m.id); continue; }
        found.set(m.id, { id: m.id, label: typeof m.label === 'string' ? m.label : m.id, order: typeof m.order === 'number' ? m.order : 100, url: m.url, ...(m.method === 'POST' ? { method: 'POST' as const } : {}), ...(typeof m.body === 'string' ? { body: m.body } : {}), ...(m.headers ? { headers: m.headers as Record<string, string> } : {}), ...(Array.isArray(m.keys) ? { keys: m.keys as Array<{ env: string }> } : {}), format: m.format as SearchMod['format'], ...(m.results ? { results: m.results as SearchMod['results'] } : {}) });
      } catch { /* not a mod folder */ }
    }
  }
  return [...found.values()];
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);

export function runSearch(input: Record<string, unknown>, ctx: ToolRunCtx, env: NodeJS.ProcessEnv): Promise<string> {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (!query) return Promise.reject(new Error('Say what to search for.'));
  const count = Math.min(10, Math.max(1, Math.floor(num(input.count, 5))));
  const secrets = readSecrets(ctx.home);
  const timeoutMs = num(ctx.setting('fetch.timeoutMs'), 30_000), maxBytes = num(ctx.setting('fetch.maxBytes'), 10_485_760);
  const first = ctx.setting('fetch.search');
  return webSearch(query, count, {
    mods: searchMods(ctx.home),
    key: (m, name) => secrets.get(`${m.id}:${name}`) || env[name] || undefined,
    // A search mod's own address is the one place a private host (the user's SearXNG) may be asked: its host is allowed, nothing else.
    get: (url, o) => safeGet(url, { ...o, timeoutMs, maxBytes, allowHosts: [new URL(url).host], allowPrivate: false, has: ctx.has }),
    has: ctx.has,
    ...(typeof first === 'string' && first ? { first } : {}),
  });
}

const TEXT_CAP = 2_000_000;
const NO_BROWSER = 'This page needs JavaScript and no browser was found; set fetch.browser.';

interface FetchDeps {
  parse: typeof parse;
  dumpDom: typeof dumpDom;
  browser: (setting: string) => string | undefined;
}
const realDeps: FetchDeps = { parse, dumpDom, browser: (s) => findBrowser(s, process.platform, fs.existsSync) };

const hostOf = (input: Record<string, unknown>): string | undefined => {
  try { return new URL(String(input.url)).host || undefined; } catch { return undefined; }
};

/** web_fetch: one safe GET, then HTML and PDF through the parse worker; a thin page is read again in a browser. */
export async function runFetch(input: Record<string, unknown>, ctx: ToolRunCtx, deps: FetchDeps = realDeps): Promise<string | { text: string; media: Media[] }> {
  const url = typeof input.url === 'string' ? input.url.trim() : '';
  if (!url) throw new Error('Say which address to read.');
  const timeoutMs = num(ctx.setting('fetch.timeoutMs'), 30_000), maxBytes = num(ctx.setting('fetch.maxBytes'), 10_485_760);
  const minChars = Number(ctx.setting('fetch.minChars') ?? 500);
  const allow = ctx.setting('fetch.allowHosts');
  const r = await safeGet(url, { timeoutMs, maxBytes, allowHosts: Array.isArray(allow) ? allow.map(String) : [], allowPrivate: ctx.setting('fetch.allowPrivate') === true, has: ctx.has });
  const head = (title: string, how: string, chars: number, extra: string[] = []) =>
    [`URL: ${maskUrl(r.finalUrl)}`, ...(title ? [`Title: ${title}`] : []), `Read with: ${how}`, `${chars} chars`, ...(r.cut ? [`The page was cut at ${Math.round(maxBytes / 1_048_576)} MB.`] : []), ...extra].join('\n');
  const cap = (s: string) => (s.length > TEXT_CAP ? `${s.slice(0, TEXT_CAP)}\n\n[The text was cut at ${TEXT_CAP} chars.]` : s);
  if (r.status >= 400) return `The page answered ${r.status}, so there is nothing to read at ${maskUrl(r.finalUrl)}.`;

  const body = sniffBody(r.bytes, String(r.headers['content-type'] ?? ''));
  if (body.kind === 'binary') return `This is ${body.label} (${Math.max(1, Math.round(r.bytes.length / 1024))} KB); web_fetch reads pages and PDFs.`;
  if (body.kind === 'text') { const t = cap(r.bytes.toString('utf8')); return `${head('', 'plain', t.length)}\n\n${t}`; }
  if (body.kind === 'pdf') {
    const p = await deps.parse('pdf', r.bytes, r.finalUrl, { timeoutMs });
    if ('error' in p) return p.error;
    if (p.scan) {
      if (!ctx.accepts('application/pdf')) return `${head('', 'pdf', p.text.length)}\n\nThis PDF is a scan with no text, and this model cannot read a PDF file directly.`;
      return { text: `${head('', 'pdf', p.text.length)}\n\nThis PDF is a scan with no text; the file is attached.`, media: [await ctx.putMedia(r.bytes, 'page.pdf')] };
    }
    const t = cap(p.text);
    return `${head('', 'pdf', t.length, [`${p.pages} pages`])}\n\n${t}`;
  }

  let page = await deps.parse('html', r.bytes, r.finalUrl, { timeoutMs });
  if ('error' in page) return page.error;
  let how = 'plain', note = '';
  if (page.chars < minChars || input.browser === true) {
    const exe = deps.browser(String(ctx.setting('fetch.browser') ?? ''));
    if (!exe) note = NO_BROWSER;
    else {
      try {
        const dom = await deps.dumpDom(exe, r.finalUrl, r.ip, ctx.signal, { maxBytes });
        const again = await deps.parse('html', Buffer.from(dom), r.finalUrl, { timeoutMs });
        if (!('error' in again) && again.chars > page.chars) { page = again; how = 'browser'; }
      } catch (e) { note = `The browser could not read this page (${e instanceof Error ? e.message : String(e)}).`; }
    }
  }
  const t = cap(page.markdown);
  return `${head(page.title, how, page.chars, note ? [note] : [])}\n\n${t}`;
}

export default function activate(api: ModApi): void {
  api.registerTool({
    spec: {
      name: 'web_fetch',
      description: 'Read a web page or PDF as Markdown text. Big pages are saved to a file you can Read or Grep. Pages that need JavaScript open in a browser. No local or private addresses.',
      schema: { type: 'object', properties: { url: { type: 'string', description: 'The http or https address.' }, browser: { type: 'boolean', description: 'Open it in a browser, for a page that needs JavaScript.' } }, required: ['url'], additionalProperties: false },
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
