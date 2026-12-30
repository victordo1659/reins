// W32 F3: web_fetch. A local http server (through fetch.allowHosts) serves each kind of body; the parse worker is the real one. The browser is a fake
// that is told its url and the pinned ip. The spill runs through the loop's own rig; the card rules run through a session with a scripted engine.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineSession, Media, OpenOptions } from '@reins/core';
import activate, { runFetch, runSearch } from '../src/mods/fetch/index.js';
import type { RegisteredTool, ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { findSkills } from '../src/skills.js';
import { openStore } from '../src/store.js';
import { loopTmp, rig, toolResults, type Rig } from './loop-harness.js';

// The extract fallback only takes a public host; the local test site is private, so one test turns the check off.
const gate = vi.hoisted(() => ({ public: false }));
vi.mock('../src/mods/fetch/net.js', async (orig) => {
  const m = await orig<typeof import('../src/mods/fetch/net.js')>();
  return { ...m, checkedAddress: (...a: Parameters<typeof m.checkedAddress>) => (gate.public ? Promise.resolve('1.2.3.4') : m.checkedAddress(...a)) };
});

const servers: http.Server[] = [];
const dirs: string[] = [];
const rigs: Rig[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  for (const r of rigs.splice(0)) await r.cleanup();
});

/** A PDF with one page per entry; each entry is the lines of text on that page (none: an image-only page). */
function pdfPages(pages: string[][]): Buffer {
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const stream = lines.length ? `BT /F1 12 Tf 72 700 Td 14 TL ${lines.map((l) => `(${l}) '`).join(' ')} ET` : '';
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const para = (word: string) => Array.from({ length: 6 }, (_, i) => `${word} line ${i + 1}: the quick brown fox jumps over the lazy dog again and again.`);
const TEXT_PDF = pdfPages([para('Alpha'), para('Bravo')]);
const SCAN_PDF = pdfPages([[]]);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const prose = (n: number) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1} of the page: cron runs commands at set times, and this sentence is long enough to count as text.</p>`).join('\n');
const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><nav><a href="/x">Menu item</a></nav><article><h1>${title}</h1><h2>First part</h2>${body}</article></body></html>`;
const ARTICLE = page('Cron guide', prose(12));
const THIN = '<!doctype html><html><head><title>App</title></head><body><div id="root">Please enable JavaScript.</div></body></html>';
const BIG = page('Big page', prose(300));

const routes: Record<string, { type: string; body: Buffer | string }> = {
  '/article': { type: 'text/html; charset=utf-8', body: ARTICLE },
  '/doc.pdf': { type: 'application/pdf', body: TEXT_PDF },
  '/scan.pdf': { type: 'application/pdf', body: SCAN_PDF },
  '/data.json': { type: 'application/json', body: '{"a":1,"b":[2,3]}' },
  '/pic.png': { type: 'image/png', body: PNG },
  '/liar': { type: 'text/html', body: TEXT_PDF }, // a PDF sent as html: the first bytes win
  '/big': { type: 'text/html', body: BIG },
  '/links': { type: 'text/html', body: page('Links', Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${i + 1}: see <a href="https://example.org/some/long/address/${i}">this link text</a> for more words so the page counts as text.</p>`).join('\n')) },
  '/thin': { type: 'text/html', body: THIN },
};
async function serve(): Promise<string> {
  const s = http.createServer((req, res) => {
    const r = routes[new URL(req.url!, 'http://x').pathname];
    if (!r) { res.writeHead(404).end('no'); return; }
    res.writeHead(200, { 'content-type': r.type }).end(r.body);
  });
  servers.push(s);
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

const SETTINGS: Record<string, unknown> = { 'fetch.timeoutMs': 30_000, 'fetch.maxBytes': 10_485_760, 'fetch.minChars': 500, 'fetch.browser': '', 'fetch.allowHosts': ['127.0.0.1'], 'fetch.allowPrivate': false };
const media = { id: 'm1' } as unknown as Media;
const ctxOf = (o: { accepts?: boolean; settings?: Record<string, unknown> } = {}): ToolRunCtx => ({
  cwd: '/', sessionId: 's', home: '/', signal: new AbortController().signal, redact: (s: string) => s, has: () => false,
  putMedia: async () => media, accepts: () => o.accepts === true, setting: (k: string) =>({ ...SETTINGS, ...o.settings })[k], loaded: () => [],
}) as unknown as ToolRunCtx;   // K1a: the ctx gained members this test does not use
const text = (r: string | { text: string }) => (typeof r === 'string' ? r : r.text);

describe('web_fetch by body type', () => {
  it('an article: the header, the title, headings as Markdown, no menu text', async () => {
    const base = await serve();
    const out = text(await runFetch({ url: `${base}/article` }, ctxOf()));
    expect(out).toMatch(new RegExp(`^URL: ${base}/article\\nTitle: Cron guide\\nRead with: plain\\n\\d+ chars\\n\\n`));
    expect(out).toContain('## First part');
    expect(out).toContain('Paragraph 12 of the page');
    expect(out).not.toContain('Menu item');
  });

  it('the header count is the length of the text that follows, links written out', async () => {
    const base = await serve();
    for (const p of ['links', 'article', 'doc.pdf']) {
      const out = text(await runFetch({ url: `${base}/${p}` }, ctxOf()));
      const [head, ...rest] = out.split('\n\n');
      expect(Number(/(\d+) chars/.exec(head!)![1])).toBe(rest.join('\n\n').length);
    }
  });

  it('a PDF: the pages with markers, and the page count in the header', async () => {
    const base = await serve();
    const out = text(await runFetch({ url: `${base}/doc.pdf` }, ctxOf()));
    expect(out).toContain('Read with: pdf');
    expect(out).toContain('2 pages');
    expect(out).toMatch(/--- page 1 ---[\s\S]*Alpha line 1[\s\S]*--- page 2 ---[\s\S]*Bravo line 1/);
  });

  it('JSON comes back as text; a PNG comes back as words with no bytes', async () => {
    const base = await serve();
    expect(text(await runFetch({ url: `${base}/data.json` }, ctxOf()))).toMatch(/Read with: plain[\s\S]*\{"a":1,"b":\[2,3\]\}/);
    expect(text(await runFetch({ url: `${base}/pic.png` }, ctxOf()))).toMatch(/^This is an image \(png\) \(\d+ KB\); web_fetch reads pages and PDFs\.$/);
  });

  it('a PDF sent as text/html is read as a PDF (the first bytes win)', async () => {
    const base = await serve();
    expect(text(await runFetch({ url: `${base}/liar` }, ctxOf()))).toContain('Read with: pdf');
  });

  it('a 404 gives words, not a page', async () => {
    const base = await serve();
    expect(text(await runFetch({ url: `${base}/nope` }, ctxOf()))).toMatch(/^The page answered 404/);
  });

  it('a query value that looks like a secret is masked in the header', async () => {
    const base = await serve();
    const out = text(await runFetch({ url: `${base}/article?token=abc123&page=2` }, ctxOf()));
    expect(out).toContain('URL: ' + `${base}/article?token=***&page=2`);
    expect(out).not.toContain('abc123');
  });

  it('a private address with no allowHosts is refused with the words', async () => {
    const base = await serve();
    await expect(runFetch({ url: `${base}/article` }, ctxOf({ settings: { 'fetch.allowHosts': [] } }))).rejects.toThrow(/does not open local or private addresses/);
  });
});

describe('a page that is not UTF-8', () => {
  const drinks = (head: string) => Buffer.from(`<!doctype html><html><head>${head}</head><body><article><h1>Drinks</h1>${'<p>Caf\xe9 au lait is made with strong coffee and hot milk, and it is served in a large cup.</p>'.repeat(12)}</article></body></html>`, 'latin1');
  const FILL = `<style>${'a{}'.repeat(200)}</style>`;
  const read = async (type: string, body: Buffer) => {
    routes['/old'] = { type, body };
    try { return text(await runFetch({ url: `${await serve()}/old` }, ctxOf())); } finally { delete routes['/old']; }
  };

  it('is read in the charset of its meta tag, or of the header, with an accent early or late', async () => {
    for (const [type, head] of [
      ['text/html', '<meta charset="iso-8859-1"><title>Caf\xe9</title>'],
      ['text/html', '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252"><title>Caf\xe9</title>'],
      ['text/html; charset=iso-8859-1', '<title>Caf\xe9</title>'],
      ['text/html; charset="ISO-8859-1"', `<title>Drinks</title>${FILL}`],
    ]) expect(await read(type!, drinks(head!)), `${type} ${head}`).toContain('Café au lait');
  });

  it('plain text is read in the charset of the header', async () => {
    expect(await read('text/plain; charset=windows-1252', Buffer.from('Caf\xe9 \x80 5', 'latin1'))).toMatch(/Café € 5$/);
    expect(await read('text/plain; charset=iso-8859-1', Buffer.from('\x93It\x92s\x94 \x96 Caf\xe9', 'latin1'))).toMatch(/“It’s” – Café$/);
  });

  it('the header beats the meta tag', async () => {
    expect(await read('text/html; charset=utf-8', Buffer.from(drinks('<meta charset="iso-8859-1">').toString('latin1'), 'utf8'))).toContain('Café au lait');
  });

  it('what the browser printed is not decoded a second time by the meta tag', async () => {
    const base = await serve();
    const dom = drinks('<meta charset="iso-8859-1"><title>Drinks</title>').toString('latin1');
    const { parse } = await import('../src/mods/fetch/parse-worker.js');
    const out = text(await runFetch({ url: `${base}/thin` }, ctxOf(), { parse, browser: () => '/fake/browser', dumpDom: async () => dom }));
    expect(out).toContain('Read with: browser');
    expect(out).toContain('Café au lait');
  });

  it('bytes that are not text are still a file, whatever the header says', async () => {
    const junk = Buffer.from([0x89, 0xff, 0xfe, 0x00, 0x13, 0x37, 0xc3, 0x28]);
    expect(await read('text/html; charset=iso-8859-1', junk)).toMatch(/^This is a file/);
    const noNul = Buffer.from(junk.filter((b) => b !== 0));
    expect(await read('text/html; charset=utf-8', noNul)).toMatch(/^This is a file/);
    expect(await read('application/zip; charset=iso-8859-1', noNul)).toMatch(/^This is a file/);
  });
});

describe('the browser fallback', () => {
  const LONG = page('Rendered', prose(40));
  const deps = (dom: () => Promise<string>, exe: string | null = '/fake/browser') => ({ browser: vi.fn(() => exe ?? undefined), dumpDom: vi.fn(dom) });
  const real = async () => (await import('../src/mods/fetch/parse-worker.js')).parse;

  it('a thin page opens in the browser at the final url with the same allow list; the longer text wins', async () => {
    const base = await serve();
    const d = deps(async () => LONG);
    const out = text(await runFetch({ url: `${base}/thin` }, ctxOf(), { parse: await real(), ...d }));
    expect(d.dumpDom).toHaveBeenCalledWith('/fake/browser', `${base}/thin`, { allowHosts: ['127.0.0.1'], allowPrivate: false }, expect.anything(), expect.objectContaining({ maxBytes: expect.any(Number) }));
    expect(out).toContain('Read with: browser');
    expect(out).toContain('Title: Rendered');
  });

  it('an article that is long enough does not call the browser; `browser: true` does, and a shorter answer is not kept', async () => {
    const base = await serve();
    const d = deps(async () => THIN);
    const plain = text(await runFetch({ url: `${base}/article` }, ctxOf(), { parse: await real(), ...d }));
    expect(d.dumpDom).not.toHaveBeenCalled();
    expect(plain).toContain('Read with: plain');
    const forced = text(await runFetch({ url: `${base}/article`, browser: true }, ctxOf(), { parse: await real(), ...d }));
    expect(d.dumpDom).toHaveBeenCalledTimes(1);
    expect(forced).toContain('Read with: plain'); // the plain text was longer
  });

  it('no browser: the plain text stands with the words; a browser that fails says so', async () => {
    const base = await serve();
    const none = text(await runFetch({ url: `${base}/thin` }, ctxOf(), { parse: await real(), ...deps(async () => LONG, null) }));
    expect(none).toContain('This page needs JavaScript and no browser was found; set fetch.browser.');
    expect(none).toContain('Please enable JavaScript.');
    const bad = text(await runFetch({ url: `${base}/thin` }, ctxOf(), { parse: await real(), ...deps(async () => { throw new Error('The browser took too long.'); }) }));
    expect(bad).toContain('The browser could not read this page (The browser took too long.).');
  });
});

describe('a scan PDF', () => {
  it('comes back as media when the model takes PDFs, else as words', async () => {
    const base = await serve();
    const withMedia = await runFetch({ url: `${base}/scan.pdf` }, ctxOf({ accepts: true }));
    expect(withMedia).toMatchObject({ media: [media] });
    expect(text(withMedia)).toContain('the file is attached');
    const without = await runFetch({ url: `${base}/scan.pdf` }, ctxOf());
    expect(typeof without).toBe('string');
    expect(without).toContain('cannot read a PDF file directly');
  });
});

describe('a big page through the loop', () => {
  it('leaves the spill note and the whole text in the .out file', async () => {
    const base = await serve();
    const r = await rig('anthropic-messages', { strictPairs: true });
    rigs.push(r);
    const cwd = loopTmp('reins-wf-');
    dirs.push(cwd);
    r.push({ toolCalls: [{ id: 'f1', name: 'web_fetch', args: JSON.stringify({ url: `${base}/big` }) }] }, { text: 'done' });
    const s = await r.open({ cwd, policy: () => ({ mode: 'write' as const, guards: [], allowShell: true }), onAgentTool: async (_n, input) => runFetch(input as Record<string, unknown>, ctxOf()), known: (n) => n === 'web_fetch' });
    await s.turn('go');
    const answer = toolResults(r.fake.requests[1]!.body)[0]!.content;
    const file = /The whole output is in (.+?); Read it with offset/.exec(answer)?.[1] ?? '';
    expect(answer).toContain('characters (lines');
    expect(answer.startsWith('URL: ')).toBe(true);
    const kept = fs.readFileSync(file, 'utf8');
    expect(kept.length).toBeGreaterThan(20_000);
    expect(kept).toContain('Paragraph 300 of the page');
  });
});

/** A ctx with a fake `ask` (it records the prompts) and an out folder. */
function readerCtx(o: { settings?: Record<string, unknown>; search?: unknown[] } = {}) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-wfr-'));
  dirs.push(outDir);
  const prompts: string[] = [];
  const ctx = { ...ctxOf({ settings: o.settings }), outDir, loaded: (k: string) => (k === 'search' ? (o.search ?? []) : []), ask: async ({ prompt }: { prompt: string }) => { prompts.push(prompt); return { text: 'THE ANSWER', model: 'small-1' }; } } as unknown as ToolRunCtx;
  return { ctx, prompts, outDir };
}

describe('the reader in web_fetch', () => {
  it('a question gives the fake\'s answer, and the fake saw the page; the file holds the whole text', async () => {
    const base = await serve();
    const { ctx, prompts, outDir } = readerCtx();
    const out = text(await runFetch({ url: `${base}/article`, question: 'what runs commands?' }, ctx));
    expect(out).toContain('Answered by small-1.');
    expect(out).toContain('THE ANSWER');
    expect(out).not.toContain('Paragraph 12 of the page');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('Paragraph 12 of the page');
    expect(fs.readFileSync(path.join(outDir, 'fetch-1.md'), 'utf8')).toContain('Paragraph 12 of the page');
    expect(out).toMatch(/The whole page is in .*fetch-1\.md/);
  });

  it('a long page with no question gives a digest; with fetch.digest off it comes back whole and the fake is not asked', async () => {
    const base = await serve();
    const on = readerCtx();
    expect(text(await runFetch({ url: `${base}/big` }, on.ctx))).toContain('THE ANSWER');
    expect(on.prompts[0]).toContain('digest');
    const off = readerCtx({ settings: { 'fetch.digest': false } });
    const out = text(await runFetch({ url: `${base}/big` }, off.ctx));
    expect(out).toContain('Paragraph 300 of the page');
    expect(off.prompts).toHaveLength(0);
  });

  it('a short page with no question is not asked about', async () => {
    const base = await serve();
    const { ctx, prompts } = readerCtx();
    expect(text(await runFetch({ url: `${base}/article` }, ctx))).toContain('Paragraph 12 of the page');
    expect(prompts).toHaveLength(0);
  });
});

describe('the extract fallback', () => {
  const EXA_FETCH = 'event: message\ndata: ' + JSON.stringify({ result: { content: [{ type: 'text', text: '# Walled\nURL: https://x.test\n\nThe page text from the free reader, long enough to count.' }] } }) + '\n\n';
  async function walled() {
    const hits: string[] = [];
    const mcp = http.createServer((req, res) => { hits.push(req.url ?? ''); req.resume(); res.writeHead(200, { 'content-type': 'text/event-stream' }).end(EXA_FETCH); });
    const site = http.createServer((_q, res) => { res.writeHead(403).end('no'); });
    servers.push(mcp, site);
    await Promise.all([mcp, site].map((s) => new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))));
    const at = (s: http.Server) => `127.0.0.1:${(s.address() as AddressInfo).port}`;
    const row = { id: 'search-exa-free', kind: 'search', enabled: true, problems: [], manifest: { id: 'search-exa-free', label: 'Exa (free)', order: 40, format: 'mcp', url: `http://${at(mcp)}/mcp`, tool: 'web_search_exa', extract: { tool: 'web_fetch_exa', args: { urls: ['{url}'] } } } };
    return { hits, site: `http://${at(site)}`, mcpHost: at(mcp), siteHost: at(site), row };
  }

  it('a 403 page on a public host is read through the free Exa row', async () => {
    const w = await walled();
    const { ctx } = readerCtx({ search: [w.row], settings: { 'fetch.allowHosts': [w.siteHost] } });
    gate.public = true;
    try {
      const out = text(await runFetch({ url: `${w.site}/p` }, ctx));
      expect(out).toContain('Read with: Exa (free)');
      expect(out).toContain('Title: Walled');
      expect(out).toContain('The page text from the free reader');
      expect(w.hits).toHaveLength(1);
    } finally { gate.public = false; }
  });

  it('a 403 page on an allowed private host never reaches the free Exa row', async () => {
    const w = await walled();
    const { ctx } = readerCtx({ search: [w.row], settings: { 'fetch.allowHosts': [w.siteHost] } });
    expect(text(await runFetch({ url: `${w.site}/p` }, ctx))).toContain('answered 403');
    expect(w.hits).toHaveLength(0);
    const { ctx: all } = readerCtx({ search: [w.row], settings: { 'fetch.allowPrivate': true } });
    expect(text(await runFetch({ url: `${w.site}/p` }, all))).toContain('answered 403');
    expect(w.hits).toHaveLength(0);
  });

  it('a private address never reaches the fake', async () => {
    const w = await walled();
    const { ctx } = readerCtx({ search: [w.row], settings: { 'fetch.allowHosts': [] } });
    await expect(runFetch({ url: `${w.site}/p` }, ctx)).rejects.toThrow(/does not open local or private addresses/);
    expect(w.hits).toHaveLength(0);
  });

  it('with no extract row, a 403 keeps its words', async () => {
    const w = await walled();
    const { ctx } = readerCtx({ settings: { 'fetch.allowHosts': [w.siteHost] } });
    expect(text(await runFetch({ url: `${w.site}/p` }, ctx))).toContain('answered 403');
  });
});

describe('the native search hook', () => {
  const native = { id: 'search-native-claude', kind: 'search', enabled: true, problems: [], manifest: { id: 'search-native-claude', label: 'Claude web search', order: 10, format: 'native', provider: 'claude-sub' } };
  const ask = async (o: { native?: string }) => ({ text: 'Node 24 | https://nodejs.org/en | The release page\nMade up | https://fake.test/x | not in the blocks', model: 'haiku', raw: [{ url: 'https://nodejs.org/en' }], ...(o.native ? {} : { bad: true }) });
  it('runs through ctx.ask with native: search for a chat on the row\'s provider, keeps only lines the result blocks name', async () => {
    const calls: unknown[] = [];
    const ctx = { ...ctxOf(), provider: 'claude-sub', loaded: (k: string) => (k === 'search' ? [native] : []), ask: async (o: { native?: string }) => { calls.push(o); return ask(o); }, home: os.tmpdir() } as unknown as ToolRunCtx;
    const out = await runSearch({ query: 'node 24' }, ctx, {});
    expect(out).toBe('1. Node 24\n   https://nodejs.org/en\n   The release page\nSearch by Claude web search.');
    expect(calls).toEqual([expect.objectContaining({ native: 'search' })]);
  });
  it('a chat on another provider does not use the row', async () => {
    const ctx = { ...ctxOf(), provider: 'chatgpt-sub', loaded: (k: string) => (k === 'search' ? [native] : []), ask, home: os.tmpdir() } as unknown as ToolRunCtx;
    await expect(runSearch({ query: 'node 24' }, ctx, {})).rejects.toThrow(/No search backend is ready/);
  });
});

describe('cards', () => {
  const defs: ToolDef[] = [];
  activate({ registerTool: (d: ToolDef) => defs.push(d), registerRoute: () => () => {}, env: {} } as never);
  const web = defs.find((d) => d.spec.name === 'web_fetch')!;

  it('web_fetch is not readOnly and its card key is the host', () => {
    expect(web.spec.readOnly).toBeFalsy();
    expect(web.askKey!({ url: 'https://example.com:8080/a?b=1' })).toBe('example.com:8080');
    expect(web.askKey!({ url: 'nonsense' })).toBeUndefined();
  });

  async function chat(auto: boolean, calls: string[]) {
    const store = openStore(':memory:');
    const cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-wf-c-')));
    const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-wf-h-')));
    dirs.push(cwd, home);
    store.putSetting('fetch.allowHosts', ['127.0.0.1']);
    if (auto) store.putSetting('autoApprove', true);
    const made: Array<Parameters<MakeEngine>[0]> = [];
    const opens: OpenOptions[] = [];
    const out: string[] = [];
    const makeEngine: MakeEngine = (e) => {
      made.push(e);
      return {
        id: 'fake',
        probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
        open: async (o) => {
          opens.push(o);
          const s: EngineSession = {
            sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
            turn: async () => {
              for (const url of calls) {
                const d = await made[0]!.onApprove({ tool: 'web_fetch', input: { url }, agent: 'web_fetch' });
                const raw = d.behavior === 'allow' ? await opens[0]!.onAgentTool!('web_fetch', { url }) : 'DENIED';
                out.push(text(raw as string));
              }
              return { text: 'ok', events: [], cost: 0 };
            },
          };
          return s;
        },
      };
    };
    const deps: SessionDeps = {
      store, makeEngine, dir: home, env: () => ({ ...process.env }),
      agentTools: {
        repoOf: async (c) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
        stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
        templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
        skills: (c) => findSkills({ home, cwd: c, sources: [] }), mcpLabels: () => [], blocks: () => [],
        tools: () => defs.map((d) => Object.freeze({ ...d, mod: 'fetch' }) as RegisteredTool), resultAccepts: () => [],
      },
      toolWords: (_p, t) => ({ text: `Run ${t}`, more: 0 }),
    };
    const w = openSession(deps, store.createSession({ id: 's1', cwd, engine: 'claude-sub' }), true);
    expect(w.message('go')).toEqual({ ok: true });
    let over = false;
    void w.idle().then(() => { over = true; });
    for (let answered = 0; !over;) {
      await new Promise((r) => setTimeout(r, 10));
      const qs = store.readLog('s1').filter((r) => r.type === 'question');
      if (qs.length > answered) w.answer((qs[answered++]!.data as { id: string }).id, 'y');
    }
    return { out, cards: store.readLog('s1').filter((r) => r.type === 'question').length };
  }

  it('a second fetch of the same site in a chat asks no card', async () => {
    const base = await serve();
    const r = await chat(false, [`${base}/article`, `${base}/data.json`]);
    expect(r.cards).toBe(1);
    expect(r.out[0]).toContain('Cron guide');
    expect(r.out[1]).toContain('{"a":1');
  });

  it('under auto-approve a URL that was never named in the chat opens, with no card', async () => {
    const base = await serve();
    const r = await chat(true, [`${base}/article?built=by-the-model`]);
    expect(r.cards).toBe(0);
    expect(r.out[0]).toContain('Read with: plain');
  });
});
