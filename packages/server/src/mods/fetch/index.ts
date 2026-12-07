// The fetch mod (W32): web_search now; web_fetch comes with F3.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSecrets } from '../../secrets.js';
import { readDisabled } from '../actions.js';
import type { ModApi, ToolRunCtx } from '../types.js';
import { safeGet } from './net.js';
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

export default function activate(api: ModApi): void {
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
