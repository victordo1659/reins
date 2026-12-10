// W33 W1: keyless MCP search. The bodies are the ones V0 recorded from the real services (test/fixtures/web/search/); nothing here reaches the internet.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mcpCall, parseExaText, parseMcpBody } from '../src/mods/fetch/mcp.js';
import { searchModOf, webSearch, type SearchEnv } from '../src/mods/fetch/search.js';

const MODS = fileURLToPath(new URL('../src/mods/', import.meta.url));
const FIX = fileURLToPath(new URL('./fixtures/web/search/', import.meta.url));
const read = (f: string) => fs.readFileSync(path.join(FIX, f), 'utf8');
const row = (id: string) => searchModOf(id, JSON.parse(fs.readFileSync(path.join(MODS, id, 'mod.json'), 'utf8')))!;

type Call = { url: string; method?: string; body?: string; headers?: Record<string, string> };
const answering = (status: number, text: string, calls: Call[] = []): Pick<SearchEnv, 'get'> & { calls: Call[] } => ({
  calls,
  get: async (url, o) => { calls.push({ url, ...o } as Call); return { status, bytes: Buffer.from(text) }; },
});
const sse = (obj: unknown) => `event: message\ndata: ${JSON.stringify(obj)}\n\n`;
const textBody = (text: string) => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }] } });

describe('the MCP body', () => {
  it('reads the first text item of a JSON body and of an SSE body', () => {
    expect(parseMcpBody(JSON.stringify(textBody('hello')))).toBe('hello');
    expect(parseMcpBody(sse(textBody('from sse')))).toBe('from sse');
  });

  it('an isError result and a JSON-RPC error throw with the words', () => {
    expect(() => parseMcpBody(sse({ result: { isError: true, content: [{ type: 'text', text: 'Rate limit hit' }] } }))).toThrow('Rate limit hit');
    expect(() => parseMcpBody(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'bad call' } }))).toThrow('bad call');
    expect(() => parseMcpBody('nothing here')).toThrow('not known');
  });

  it('a U+2028 inside a result does not break the SSE parse', () => {
    const ls = String.fromCharCode(0x2028), nel = String.fromCharCode(0x85);
    const text = `Title: A\nURL: https://a.test/\nHighlights:\nline one${ls}line two${nel}end`;
    const body = sse(textBody(text)); // JSON.stringify leaves U+2028 and U+0085 as they are
    expect(body).toContain(ls);
    expect(parseMcpBody(body)).toBe(text);
    expect(parseMcpBody(body.replaceAll('\n', '\r\n'))).toBe(text);
  });
});

describe('the recorded bodies', () => {
  it('Exa: the SSE answer parses to hits', async () => {
    const f = answering(200, read('exa-mcp.sse'));
    const text = await mcpCall(f.get, 'https://mcp.exa.ai/mcp', 'web_search_exa', { query: 'q' });
    const hits = parseExaText(text);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({ url: 'https://nodejs.org/en/blog/release/v24.0.0' });
    expect(hits[0]!.title).toMatch(/Node\.js/);
    expect(hits[0]!.text).toMatch(/Node\.js 24/);
    expect(JSON.parse(f.calls[0]!.body!)).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'web_search_exa', arguments: { query: 'q' } } });
  });

  it('Exa row: the count goes in as a number', async () => {
    const f = answering(200, read('exa-mcp.sse'));
    const out = await webSearch('node 24', 1, { mods: [row('search-exa-free')], key: () => undefined, has: () => false, backoff: new Map(), ...f });
    expect(JSON.parse(f.calls[0]!.body!).params.arguments).toEqual({ query: 'node 24', numResults: 1 });
    expect(out).toMatch(/^1\. .*\n {3}https:\/\/nodejs\.org\/en\/blog\/release\/v24\.0\.0\n/);
    expect(out).toMatch(/Search by Exa \(free\)\.$/);
  });

  it('Parallel row: the JSON answer is cut to the count, excerpts are joined, the session id is random hex and the same all process long', async () => {
    const f = answering(200, read('parallel-mcp.json'));
    const e = { mods: [row('search-parallel-free')], key: () => undefined, has: () => false, backoff: new Map(), ...f };
    const out = await webSearch('node 24 release', 3, e);
    expect(out.split('\n').filter((l) => /^\d+\. /.test(l))).toHaveLength(3);
    expect(out).toMatch(/Search by Parallel \(free\)\.$/);
    expect(out).toMatch(/\n {3}\S/); // a text line from the excerpts
    await webSearch('again', 2, e);
    const [a, b] = f.calls.map((c) => JSON.parse(c.body!).params.arguments);
    expect(a).toMatchObject({ objective: 'node 24 release', search_queries: ['node 24 release'] });
    expect(a.session_id).toMatch(/^[0-9a-f]{32}$/);
    expect(b.session_id).toBe(a.session_id);
  });

  it('Keenable row: the JSON answer parses, the header names Reins and no user id is sent', async () => {
    const f = answering(200, read('keenable.json'));
    const out = await webSearch('node 24 release date', 2, { mods: [row('search-keenable')], key: () => undefined, has: () => false, backoff: new Map(), ...f });
    expect(out).toMatch(/^1\. Node\.js 24 LTS end of life/);
    expect(out).toMatch(/Search by Keenable \(free\)\.$/);
    expect(f.calls[0]).toMatchObject({ url: 'https://api.keenable.ai/v1/search/public', method: 'POST', headers: { 'X-Keenable-Title': 'reins' } });
    expect(JSON.parse(f.calls[0]!.body!)).toEqual({ query: 'node 24 release date', max_results: 2 });
  });

  it('a non-2xx answer throws with its status', async () => {
    await expect(mcpCall(answering(503, 'down').get, 'https://x.test/mcp', 't', {})).rejects.toThrow('it answered 503');
  });
});
