// W32 F1: web_search. The two parsers run on pages saved by hand (test/fixtures/web/); the json shapes are each vendor's documented answer.
// Nothing here reaches the internet: the one GET is a fake that answers from these fixtures.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import { runSearch, searchMods } from '../src/mods/fetch/index.js';
import { backendsOf, KEY_QUERY_WORDS, parseDdg, parseJson, parseNative, parseRss, searchModOf, webSearch, type SearchEnv, type SearchMod } from '../src/mods/fetch/search.js';
import { kindOf } from '../src/mods/kinds.js';
import { Registry } from '../src/mods/registry.js';
import type { LoadedMod, Mods, RegisteredTool, ToolRunCtx } from '../src/mods/types.js';
import { cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const MODS = fileURLToPath(new URL('../src/mods/', import.meta.url));
const WEB = fileURLToPath(new URL('./fixtures/web/', import.meta.url));
const raw = (id: string) => JSON.parse(fs.readFileSync(path.join(MODS, id, 'mod.json'), 'utf8')) as Record<string, unknown>;
/** The search mods as the loader keeps them, for a home (an empty one gives only the bundled ones). */
async function loadSearch(home: string): Promise<SearchMod[]> {
  const loaded = await startMods({ dir: home, env: {} });
  try { return searchMods(loaded.registry.list<LoadedMod>('search')); } finally { loaded.dispose(); }
}
const bundled = await loadSearch(tmpDir());
const mod = (id: string) => bundled.find((m) => m.id === id)!;
const DDG = fs.readFileSync(path.join(WEB, 'ddg-node-fetch.html'), 'utf8');
const BING = fs.readFileSync(path.join(WEB, 'bing-node-fetch.xml'), 'utf8');
const ids = ['search-ddg', 'search-bing', 'search-brave', 'search-tavily', 'search-exa', 'search-searxng'];

type Call = { url: string; method?: string; body?: string; headers?: Record<string, string> };
/** A fake GET: `answers[host]` is the status and text for that host; every call is kept. */
function fake(answers: Record<string, { status: number; text: string } | Error>, calls: Call[] = []): Pick<SearchEnv, 'get'> & { calls: Call[] } {
  return {
    calls,
    get: async (url, o) => {
      calls.push({ url, ...o } as Call);
      const a = answers[new URL(url).hostname];
      if (!a) throw new Error('no answer set');
      if (a instanceof Error) throw a;
      return { status: a.status, bytes: Buffer.from(a.text) };
    },
  };
}
const env = (mods: SearchMod[], g: Pick<SearchEnv, 'get'>, more: Partial<SearchEnv> = {}): SearchEnv => ({ mods, key: () => undefined, has: () => false, backoff: new Map(), ...g, ...more });
const all = () => ids.map(mod);
/** Every bundled search folder, read as a row (searchMods in index.ts is W2's and reads the old formats only). */
const shipped = fs.readdirSync(MODS).filter((d) => d.startsWith('search-')).map((d) => searchModOf(d, raw(d))!);
const row = (id: string) => shipped.find((m) => m.id === id)!;

describe('the bundled search mods', () => {
  it('all six pass the manifest rules and are read from the folders', () => {
    for (const id of ids) expect(kindOf('search')!.validate(raw(id), { id, registry: new Registry() }), id).toEqual([]);
    expect(all().map((m) => m.id)).toEqual(ids);
  });

  it('a user mod replaces the bundled one of its id, a disabled one is left out, a bad one is dropped', async () => {
    const home = tmpDir();
    const put = (id: string, o: Record<string, unknown>) => { fs.mkdirSync(path.join(home, 'mods', id), { recursive: true }); fs.writeFileSync(path.join(home, 'mods', id, 'mod.json'), JSON.stringify({ ...raw('search-ddg'), id, ...o })); };
    put('search-ddg', { label: 'Mine', url: 'https://mine.test/s' });
    put('bad-one', { format: 'html' });
    fs.writeFileSync(path.join(home, 'disabled-mods.json'), JSON.stringify(['search-bing']));
    const found = await loadSearch(home);
    expect(found.find((m) => m.id === 'search-ddg')!.label).toBe('Mine');
    expect(found.some((m) => m.id === 'bad-one')).toBe(false);
    expect(found.some((m) => m.id === 'search-bing')).toBe(false);
  });

  it('a manifest the loader flagged is not used, whatever its fields say', () => {
    const l = (problems: string[]): LoadedMod => ({ id: 'x', kind: 'search', source: 'user', dir: '/', enabled: true, hasCode: false, trusted: true, problems, manifest: { ...raw('search-ddg'), id: 'x' } });
    expect(searchMods([l([])]).map((m) => m.id)).toEqual(['x']);
    expect(searchMods([l(['`x`: no good'])])).toEqual([]);
  });
});

describe('the parsers', () => {
  it('DuckDuckGo: titles, addresses and snippets from a saved page', () => {
    const hits = parseDdg(DDG);
    expect(hits.map((h) => h.url)).toEqual([
      'https://nodejs.org/learn/getting-started/fetch',
      'https://blog.logrocket.com/fetch-api-node-js/',
      'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch',
      'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
    ]);
    expect(hits[0]!.title).toBe('Using the Fetch API with Undici in Node.js');
    expect(hits[0]!.text).toMatch(/^Undici allows you to customize the Fetch API/);
    expect(hits.every((h) => h.title && h.text && !h.text.includes('<'))).toBe(true);
  });

  it('DuckDuckGo: a redirect link gives its decoded target, an ad and an inner link are dropped', () => {
    const page = [
      '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa%3Fx%3D1%26y%3D2&amp;rut=abc">Example &amp; Co</a>',
      '<a class="result__snippet" href="x">A &lt;b&gt; snippet &#39;here&#39;</a>',
      '<a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_provider=x">An ad</a>',
      '<a class="result__a" href="https://example.net/b">B</a>',
    ].join('\n');
    expect(parseDdg(page)).toEqual([
      { title: 'Example & Co', url: 'https://example.org/a?x=1&y=2', text: "A <b> snippet 'here'" },
      { title: 'B', url: 'https://example.net/b', text: '' },
    ]);
  });

  it('Bing RSS: titles, addresses and texts from a saved answer', () => {
    const hits = parseRss(BING);
    expect(hits).toHaveLength(4);
    expect(hits[0]!.title).toBe('How to get help in Windows - Microsoft Support');
    expect(hits[0]!.url).toMatch(/^https:\/\/support\.microsoft\.com\//);
    expect(hits.every((h) => h.title && h.text && /^https:/.test(h.url))).toBe(true);
    expect(parseRss('<item><title><![CDATA[A &amp; B]]></title><link>https://x.test/</link><description>d &lt;i&gt;</description></item>')).toEqual([{ title: 'A & B', url: 'https://x.test/', text: 'd <i>' }]);
  });

  // Each vendor's documented answer: Brave https://api-dashboard.search.brave.com/app/documentation/web-search/responses (web.results[].title, url, description);
  // Tavily https://docs.tavily.com/documentation/api-reference/endpoint/search (results[].title, url, content);
  // Exa https://docs.exa.ai/reference/search (results[].title, url, text); SearXNG https://docs.searxng.org/dev/search_api.html (results[].title, url, content).
  it('json: the paths of Brave, Tavily, Exa and SearXNG read their documented answers', () => {
    const one = { title: 'T', url: 'https://t.test/', text: 'S' };
    const shapes: Array<[string, unknown]> = [
      ['search-brave', { type: 'search', web: { results: [{ title: 'T', url: 'https://t.test/', description: 'S', age: '1 day' }] } }],
      ['search-tavily', { query: 'q', results: [{ title: 'T', url: 'https://t.test/', content: 'S', score: 0.9 }], response_time: 1 }],
      ['search-exa', { requestId: 'r', results: [{ title: 'T', url: 'https://t.test/', id: 'i', text: 'S' }] }],
      ['search-searxng', { query: 'q', results: [{ title: 'T', url: 'https://t.test/', content: 'S', engine: 'x' }] }],
    ];
    for (const [id, body] of shapes) expect(parseJson(JSON.stringify(body), mod(id).results!), id).toEqual([one]);
    expect(parseJson('{"web":{}}', mod('search-brave').results!)).toEqual([]);
  });
});

describe('what is sent', () => {
  it('holes are filled: the query encoded in an address, escaped in a json body, the key in the header only', async () => {
    const f = fake({ 'api.tavily.com': { status: 200, text: JSON.stringify({ results: [{ title: 'T', url: 'https://t.test/', content: 'S' }] }) }, 'api.search.brave.com': { status: 200, text: JSON.stringify({ web: { results: [{ title: 'B', url: 'https://b.test/', description: 'd' }] } }) } });
    const e = env(all(), f, { key: (m, n) => (n === 'TAVILY_API_KEY' ? 'tvly-123' : undefined) });
    await webSearch('say "hi" & more', 3, e);
    expect(f.calls[0]).toMatchObject({ url: 'https://api.tavily.com/search', method: 'POST', headers: { Authorization: 'Bearer tvly-123' } });
    expect(JSON.parse(f.calls[0]!.body!)).toEqual({ query: 'say "hi" & more', max_results: 3 });
    const f2 = fake({ 'api.search.brave.com': { status: 200, text: JSON.stringify({ web: { results: [{ title: 'B', url: 'https://b.test/', description: 'd' }] } }) } });
    await webSearch('a b&c', 4, env(all(), f2, { key: (m) => (m.id === 'search-brave' ? 'BKEY' : undefined) }));
    expect(f2.calls[0]).toMatchObject({ url: 'https://api.search.brave.com/res/v1/web/search?q=a%20b%26c&count=4', headers: { 'X-Subscription-Token': 'BKEY' } });
    const f3 = fake({ 'html.duckduckgo.com': { status: 200, text: DDG } });
    await webSearch('a b&c', 5, env(all().filter((m) => m.id !== 'search-searxng'), f3));
    expect(f3.calls[0]).toMatchObject({ method: 'POST', body: 'q=a%20b%26c' });
  });

  it('a query that holds a saved key is refused and nothing is sent', async () => {
    const f = fake({});
    await expect(webSearch('my sk-secretsecret', 5, env(all(), f, { has: (s) => s.includes('sk-secretsecret') }))).rejects.toThrow(KEY_QUERY_WORDS);
    expect(f.calls).toHaveLength(0);
  });
});

describe('the order and the fall-through', () => {
  const names = (m: SearchMod[]) => m.map((x) => x.id);
  it('ready rows are sorted by `order` alone; a keyed row without a key is not ready', () => {
    expect(names(backendsOf(all(), { key: () => undefined }))).toEqual(['search-searxng', 'search-ddg', 'search-bing']);
    const keys = new Set(['search-brave', 'search-exa']);
    expect(names(backendsOf(all(), { key: (m) => (keys.has(m.id) ? 'k' : undefined) }))).toEqual(['search-brave', 'search-exa', 'search-searxng', 'search-ddg', 'search-bing']);
    const late = { ...mod('search-brave'), order: 85 }; // a keyed row ranked after a keyless one stays after it
    expect(names(backendsOf([late, ...all().filter((m) => m.id !== 'search-brave')], { key: () => 'k' }))).toEqual(['search-tavily', 'search-exa', 'search-searxng', 'search-ddg', 'search-brave', 'search-bing']);
    expect(names(backendsOf(all(), { key: () => undefined, first: 'search-bing' }))[0]).toBe('search-bing');
    expect(names(backendsOf(all(), { key: () => undefined, first: 'search-brave' }))[0]).toBe('search-searxng'); // not ready: no key
  });

  it('the shipped orders are the spec ranks, and a keyless row sits between the keyed ones and DuckDuckGo', () => {
    const ranks = Object.fromEntries(shipped.map((m) => [m.id, m.order]));
    expect(ranks).toMatchObject({ 'search-native-claude': 10, 'search-native-chatgpt': 11, 'search-brave': 20, 'search-tavily': 21, 'search-exa': 22, 'search-firecrawl': 23, 'search-perplexity': 24, 'search-parallel': 25, 'search-searxng': 26, 'search-exa-free': 40, 'search-parallel-free': 41, 'search-keenable': 42, 'search-ddg': 80, 'search-bing': 90 });
    const keyless = backendsOf(shipped, { key: () => undefined, provider: 'claude-sub', native: async () => ({ text: '' }) }).map((m) => m.id);
    expect(keyless).toEqual(['search-native-claude', 'search-searxng', 'search-exa-free', 'search-parallel-free', 'search-keenable', 'search-ddg', 'search-bing']);
  });

  it('fetch.searchOrder puts its ids first in that order, then fetch.search, then the rest', () => {
    const k = { key: () => undefined };
    expect(names(backendsOf(all(), { ...k, searchOrder: ['search-bing', 'search-ddg'] }))).toEqual(['search-bing', 'search-ddg', 'search-searxng']);
    expect(names(backendsOf(all(), { ...k, searchOrder: ['search-bing', 'search-brave'], first: 'search-ddg' }))).toEqual(['search-bing', 'search-ddg', 'search-searxng']);
  });

  it('a native row is ready only when the chat provider matches (or its protocol is allowed) and the host can ask', () => {
    const k = { key: () => undefined, native: async () => ({ text: '' }) };
    const ids = (e: Parameters<typeof backendsOf>[1]) => names(backendsOf(shipped, e)).filter((x) => x.startsWith('search-native'));
    expect(ids({ ...k, provider: 'claude-sub' })).toEqual(['search-native-claude']);
    expect(ids({ ...k, provider: 'chatgpt-sub' })).toEqual(['search-native-chatgpt']);
    expect(ids({ ...k, provider: 'deepseek' })).toEqual([]);
    expect(ids({ ...k, provider: 'anthropic', nativeOk: (p) => p === 'claude-sub' })).toEqual(['search-native-claude']);
    expect(ids({ key: () => undefined, provider: 'claude-sub' })).toEqual([]); // no `native` function: not ready
  });

  it('a result is numbered, with the address and text, and ends with the backend', async () => {
    const out = await webSearch('node.js fetch api', 2, env(all(), fake({ 'html.duckduckgo.com': { status: 200, text: DDG } })));
    expect(out.split('\n')).toEqual([
      '1. Using the Fetch API with Undici in Node.js',
      '   https://nodejs.org/learn/getting-started/fetch',
      expect.stringMatching(/^ {3}Undici allows you to customize/),
      '2. The Fetch API is finally stable in Node.js - LogRocket Blog',
      '   https://blog.logrocket.com/fetch-api-node-js/',
      expect.stringMatching(/^ {3}\S/),
      'Failed first: SearXNG: no answer set.',
      'Search by DuckDuckGo.',
    ]);
  });

  it('a DuckDuckGo 202 falls to Bing, and the next search inside 10 minutes does not ask DuckDuckGo', async () => {
    const f = fake({ 'html.duckduckgo.com': { status: 202, text: 'bot check' }, 'www.bing.com': { status: 200, text: BING } });
    let t = 1_000_000;
    const e = env(all().filter((m) => m.id !== 'search-searxng'), f, { now: () => t });
    expect(await webSearch('q', 5, e)).toMatch(/Search by Bing\.$/);
    expect(f.calls.map((c) => new URL(c.url).hostname)).toEqual(['html.duckduckgo.com', 'www.bing.com']);
    t += 9 * 60_000;
    await webSearch('q2', 5, e);
    expect(f.calls.map((c) => new URL(c.url).hostname)).toEqual(['html.duckduckgo.com', 'www.bing.com', 'www.bing.com']);
    t += 2 * 60_000; // 11 minutes in: asked again
    await webSearch('q3', 5, e);
    expect(f.calls.filter((c) => c.url.includes('duckduckgo'))).toHaveLength(2);
  });

  it('a throw, a non-2xx and 0 results each fall through', async () => {
    const f = fake({ 'html.duckduckgo.com': new Error('connect refused'), 'www.bing.com': { status: 200, text: '<rss></rss>' }, 'localhost': { status: 200, text: JSON.stringify({ results: [{ title: 'S', url: 'https://s.test/', content: 'c' }] }) } });
    expect(await webSearch('q', 5, env(all(), f))).toMatch(/Search by SearXNG\.$/);
    const g = fake({ 'html.duckduckgo.com': { status: 503, text: '' } });
    await expect(webSearch('q', 5, env([mod('search-ddg')], g))).rejects.toThrow('DuckDuckGo: it answered 503');
  });

  it('when all fail the words name each backend and why', async () => {
    const f = fake({ 'html.duckduckgo.com': { status: 202, text: '' }, 'www.bing.com': { status: 200, text: '<rss></rss>' }, 'localhost': new Error('connect ECONNREFUSED') });
    await expect(webSearch('q', 5, env(all(), f))).rejects.toThrow('Search failed. SearXNG: connect ECONNREFUSED; DuckDuckGo: it showed a bot check; Bing: it gave no results.');
    await expect(webSearch('q', 5, env([], f))).rejects.toThrow('No search backend is ready');
  });
});

describe('rate limits and failures pass to the next row (W33)', () => {
  const two = (): SearchMod[] => [{ ...mod('search-ddg'), order: 1 }, { ...mod('search-bing'), order: 2 }];
  const hosts = (f: { calls: Call[] }) => f.calls.map((c) => new URL(c.url).hostname);

  it('a 429 fails over and backs the row off for 10 minutes', async () => {
    const f = fake({ 'html.duckduckgo.com': { status: 429, text: '' }, 'www.bing.com': { status: 200, text: BING } });
    let t = 1_000_000;
    const e = env(two(), f, { now: () => t });
    expect(await webSearch('q', 5, e)).toMatch(/Search by Bing\.$/);
    t += 9 * 60_000;
    await webSearch('q2', 5, e);
    expect(hosts(f)).toEqual(['html.duckduckgo.com', 'www.bing.com', 'www.bing.com']);
    t += 2 * 60_000;
    await webSearch('q3', 5, e);
    expect(hosts(f).filter((h) => h.includes('duckduckgo'))).toHaveLength(2);
  });

  it('rate-limit words in a keyless MCP answer fail over and back off', async () => {
    const limited = JSON.stringify({ result: { isError: true, content: [{ type: 'text', text: 'Rate limit exceeded, slow down' }] } });
    const f = fake({ 'mcp.exa.ai': { status: 200, text: limited }, 'www.bing.com': { status: 200, text: BING } });
    const mods = [row('search-exa-free'), mod('search-bing')];
    const backoff = new Map<string, number>();
    expect(await webSearch('q', 5, env(mods, f, { backoff, now: () => 5 }))).toMatch(/Search by Bing\.$/);
    expect(backoff.has('search-exa-free')).toBe(true);
    await webSearch('q', 5, env(mods, f, { backoff, now: () => 6 }));
    expect(hosts(f)).toEqual(['mcp.exa.ai', 'www.bing.com', 'www.bing.com']);
  });

  it('a plain failure (a 503) fails over and is asked again next time', async () => {
    const f = fake({ 'html.duckduckgo.com': { status: 503, text: '' }, 'www.bing.com': { status: 200, text: BING } });
    const e = env(two(), f, { now: () => 5 });
    await webSearch('q', 5, e);
    await webSearch('q', 5, e);
    expect(hosts(f)).toEqual(['html.duckduckgo.com', 'www.bing.com', 'html.duckduckgo.com', 'www.bing.com']);
  });

  it('a json `text` path that lands on a list of strings joins them with a space', () => {
    const r = { list: 'results', title: 'title', url: 'url', text: 'excerpts' };
    expect(parseJson(JSON.stringify({ results: [{ title: 'T', url: 'https://t.test/', excerpts: ['one', 'two'] }] }), r)[0]!.text).toBe('one two');
  });
});

describe('native search rows (W33)', () => {
  const claude = () => row('search-native-claude');
  const blocks = [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', title: 'A', url: 'https://real.test/a' }, { type: 'web_search_result', title: 'B', url: 'https://real.test/b' }] }];
  const nativeEnv = (native: SearchEnv['native'], more: Partial<SearchEnv> = {}) => env([claude(), mod('search-bing')], fake({ 'www.bing.com': { status: 200, text: BING } }), { provider: 'claude-sub', native, now: () => 5, ...more });

  it('the lines `title | url | text` are kept when the url is in the result blocks, and a made-up url is dropped', () => {
    const text = ['1. A page | https://real.test/a | about a', 'Fake | https://made-up.test/x | not in any block', '- B page | https://real.test/b | pipes | inside'].join('\n');
    expect(parseNative(text, blocks)).toEqual([{ title: 'A page', url: 'https://real.test/a', text: 'about a' }, { title: 'B page', url: 'https://real.test/b', text: 'pipes | inside' }]);
  });

  it('the Responses sources count too', () => {
    const raw = [{ type: 'web_search_call', action: { type: 'search', sources: [{ type: 'url', url: 'https://src.test/1' }] } }];
    expect(parseNative('T | https://src.test/1 | s\nU | https://src.test/2 | s', raw)).toEqual([{ title: 'T', url: 'https://src.test/1', text: 's' }]);
  });

  it('a native row answers when its lines check out, and ends with its label', async () => {
    const out = await webSearch('q', 5, nativeEnv(async () => ({ text: 'A | https://real.test/a | about a\nB | https://made-up.test/ | x', raw: blocks })));
    expect(out).toBe('1. A\n   https://real.test/a\n   about a\nSearch by Claude web search.');
  });

  it('0 lines left after the url check fails over to the next row', async () => {
    const out = await webSearch('q', 5, nativeEnv(async () => ({ text: 'Fake | https://made-up.test/x | no', raw: blocks })));
    expect(out).toMatch(/Search by Bing\.$/);
    expect(out).toContain('Failed first: Claude web search: it gave no results.');
  });

  it('a 400 that refuses the tool fails over and backs the row off; the next search does not ask it', async () => {
    let calls = 0;
    const backoff = new Map<string, number>();
    const native = async () => { calls++; throw new Error('Claude answered 400: the tool is not allowed'); };
    await webSearch('q', 5, nativeEnv(native, { backoff }));
    await webSearch('q', 5, nativeEnv(native, { backoff }));
    expect(calls).toBe(1);
  });

  it('a pause_turn error fails over but is not backed off', async () => {
    let calls = 0;
    const backoff = new Map<string, number>();
    const native = async () => { calls++; throw new Error('Claude answered 422: The search did not finish.'); };
    expect(await webSearch('q', 5, nativeEnv(native, { backoff }))).toMatch(/Search by Bing\.$/);
    await webSearch('q', 5, nativeEnv(native, { backoff }));
    expect(calls).toBe(2);
  });

  it('a 400 from a row that is not native is not a refusal of the tool: no back-off', async () => {
    const backoff = new Map<string, number>();
    const f = fake({ 'html.duckduckgo.com': { status: 400, text: '' }, 'www.bing.com': { status: 200, text: BING } });
    await webSearch('q', 5, env(all(), f, { backoff, now: () => 5 }));
    expect(backoff.size).toBe(0);
  });
});

describe('the tool', () => {
  it('web_search is registered by the bundled fetch mod: read only, a short description, query required', async () => {
    const home = tmpDir();
    const mods = await startMods({ dir: home, env: {} });
    const t = mods.registry.get<RegisteredTool>('tool-impl', 'web_search')!;
    expect(t.mod).toBe('fetch');
    expect(t.spec.readOnly).toBe(true);
    expect(t.spec.description.length).toBeLessThanOrEqual(300);
    expect(t.spec.schema).toMatchObject({ required: ['query'], additionalProperties: false });
    expect(mods.problems ?? []).toEqual([]);
  });

  it('it searches a user search mod over real HTTP, with the key from the key store, and gives the answer in the tool words', async () => {
    const home = tmpDir();
    let loaded: Mods | undefined;
    let seen = '';
    const s = http.createServer((req, res) => { seen = `${req.url} ${req.headers['x-token']}`; res.end(JSON.stringify({ r: [{ t: 'Local hit', u: 'https://hit.test/', d: 'about it' }] })); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    try {
      const port = (s.address() as AddressInfo).port;
      fs.writeFileSync(path.join(home, 'disabled-mods.json'), JSON.stringify(ids)); // the bundled ones would reach the internet
      fs.mkdirSync(path.join(home, 'mods', 'my-search'), { recursive: true });
      fs.writeFileSync(path.join(home, 'mods', 'my-search', 'mod.json'), JSON.stringify({ reins: 1, id: 'my-search', kind: 'search', version: '1.0.0', label: 'Mine', description: 'x', order: 5, url: `http://127.0.0.1:${port}/s?q={query}`, headers: { 'X-Token': '{key}' }, keys: [{ env: 'MY_SEARCH_KEY' }], format: 'json', results: { list: 'r', title: 't', url: 'u', text: 'd' } }));
      fs.writeFileSync(path.join(home, 'secrets.json'), JSON.stringify({ providers: { 'my-search:MY_SEARCH_KEY': { key: 'tok-123' } } }));
      loaded = await startMods({ dir: home, env: {} });
      const ctx = { home, has: () => false, setting: () => undefined, loaded: (k: string) => loaded!.registry.list<LoadedMod>(k) } as unknown as ToolRunCtx;
      expect(await runSearch({ query: 'local things' }, ctx, {})).toBe('1. Local hit\n   https://hit.test/\n   about it\nSearch by Mine.');
      expect(seen).toBe('/s?q=local%20things tok-123');
      await expect(runSearch({ query: '  ' }, ctx, {})).rejects.toThrow('Say what to search for.');
    } finally { s.closeAllConnections(); s.close(); loaded?.dispose(); }
  });
});