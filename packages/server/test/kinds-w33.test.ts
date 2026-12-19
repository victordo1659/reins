// W33 K2: the manifest rules for the new provider fields (`small`, `nativeSearch`), the `native` and `mcp` search formats with `extract`, and the `vibe` kind.
import { describe, expect, it } from 'vitest';
import { kindOf } from '../src/mods/kinds.js';
import { Registry } from '../src/mods/registry.js';
import { usePack } from './pack-helper.js';

usePack();

const problems = (kind: string, raw: Record<string, unknown>) => kindOf(kind)!.validate({ ...raw, kind }, { id: String(raw.id ?? 'x'), registry: new Registry() }).join(' ');

const registry = new Registry();
registry.register('protocol', 'anthropic-messages', {});
const provider = (over: Record<string, unknown> = {}) =>
  kindOf('provider')!.validate({ kind: 'provider', protocol: 'anthropic-messages', baseUrl: 'https://api.test', defaultModel: 'a', models: [{ id: 'a' }, { id: 'b' }], ...over }, { id: 'x', registry, source: 'bundled' }).join(' ');

describe('provider: small and nativeSearch', () => {
  it('good ones pass, with and without `model`', () => {
    expect(provider({ small: 'b', nativeSearch: { tool: { type: 'web_search' }, usdPerCall: 0.01 } })).toBe('');
    expect(provider({ nativeSearch: { tool: { type: 'web_search' }, model: 'b' } })).toBe('');
  });
  it('`small` must be a model in `models`', () => {
    expect(provider({ small: 'zzz' })).toContain('`small` must be the id of a model in `models`');
    expect(provider({ small: 7 })).toContain('`small` must be');
  });
  it('`nativeSearch` needs a tool object, at most 2 KB, known keys, a model in `models`, a price of 0 or more', () => {
    expect(provider({ nativeSearch: 'web_search' })).toContain('`nativeSearch` must be');
    expect(provider({ nativeSearch: { usdPerCall: 0 } })).toContain('`nativeSearch` must be');
    expect(provider({ nativeSearch: { tool: { type: 'x', pad: 'y'.repeat(2100) } } })).toContain('at most 2 KB');
    expect(provider({ nativeSearch: { tool: { type: 'x' }, extra: 1 } })).toContain('only tool, model and usdPerCall');
    expect(provider({ nativeSearch: { tool: { type: 'x' }, model: 'zzz' } })).toContain('`nativeSearch.model` must be the id of a model');
    expect(provider({ nativeSearch: { tool: { type: 'x' }, usdPerCall: -1 } })).toContain('`nativeSearch.usdPerCall` must be a number of 0 or more');
  });
});

const MCP = { order: 40, format: 'mcp', url: 'https://mcp.test/mcp', tool: 'web_search', args: { query: '{query}', numResults: '{count}' }, inner: 'exa-text' };
const search = (over: Record<string, unknown>) => problems('search', { ...MCP, ...over });

describe('search: the native format', () => {
  it('needs a provider and has no url', () => {
    expect(problems('search', { order: 10, format: 'native', provider: 'claude-sub' })).toBe('');
    expect(problems('search', { order: 10, format: 'native' })).toContain('`provider` must name');
    expect(problems('search', { order: 10, format: 'native', provider: 'claude-sub', url: 'https://x.test' })).toContain('has no `url`');
  });
});

describe('search: the mcp format', () => {
  it('a good row passes, with exa-text and with json (needs results)', () => {
    expect(search({})).toBe('');
    expect(search({ inner: 'json', results: { list: 'results', title: 'title', url: 'url', text: 'excerpts' } })).toBe('');
  });
  it('refuses a missing tool, args without {query}, a stranger hole, a bad inner, json with no results, results with exa-text', () => {
    expect(search({ tool: undefined })).toContain('`tool` must be');
    expect(search({ args: { query: 'fixed' } })).toContain('`args` must hold a {query} hole');
    expect(search({ args: { query: '{query}', k: '{key}' } })).toContain('only {query} and {count} are filled');
    expect(search({ args: 'x' })).toContain('`args` must be an object');
    expect(search({ inner: 'html' })).toContain('`inner` must be one of exa-text, json');
    expect(search({ inner: 'json' })).toContain('`results` must be');
    expect(search({ results: { list: 'a', title: 'b', url: 'c', text: 'd' } })).toContain('`results` goes with `inner` "json" only');
  });
  it('`tool`, `args` and `inner` are refused on other formats', () => {
    expect(problems('search', { order: 80, format: 'rss', url: 'https://x.test/?q={query}', tool: 'web_search' })).toContain('for the "mcp" format only');
  });
  it('the mcp address is checked like any search address', () => {
    expect(search({ url: 'http://example.test/mcp' })).toContain('`url` must be an https address');
  });
});

describe('search: extract', () => {
  it('a tool or a url passes, with args, inner and text', () => {
    expect(search({ extract: { tool: 'web_fetch_exa', args: { urls: ['{url}'] }, inner: 'exa-text' } })).toBe('');
    expect(search({ extract: { url: 'https://api.test/fetch?u={url}', text: 'data.content' } })).toBe('');
  });
  it('needs exactly one of tool or url, known keys, only {url} holes', () => {
    expect(search({ extract: {} })).toContain('exactly one of `tool`');
    expect(search({ extract: { tool: 't', url: 'https://a.test' } })).toContain('exactly one of `tool`');
    expect(search({ extract: { tool: 't', cmd: 'x' } })).toContain('only tool, url, args, inner and text');
    expect(search({ extract: { tool: 't', args: { u: '{query}' } } })).toContain('only {url} are filled');
    expect(search({ extract: { url: 'https://a.test/{query}' } })).toContain('only {url} can be in the address');
    expect(search({ extract: { tool: 't', inner: 'html' } })).toContain('`extract.inner` must be');
    expect(search({ extract: { tool: 't', text: 'a b' } })).toContain('`extract.text` must be a dot path');
    expect(search({ extract: 'x' })).toContain('`extract` must be an object');
  });
});

describe('the working words (a skills part)', () => {
  const vibe = (over: Record<string, unknown> = {}) => problems('skills', { order: 1, phrases: { working: ['Thinking', 'Reading'], idle: ['Ready'] }, ...over });
  it('a good pack passes, with and without everyMs', () => {
    expect(vibe()).toBe('');
    expect(vibe({ everyMs: 4000 })).toBe('');
  });
  it('phrases must be an object of 1 to 30 one-line strings of at most 80 characters', () => {
    expect(vibe({ phrases: undefined })).toContain('at least one');
    expect(vibe({ phrases: {} })).toContain('`phrases` must be an object');
    expect(vibe({ phrases: { working: [] } })).toContain('`phrases.working` must be a list of 1 to 30');
    expect(vibe({ phrases: { working: Array(31).fill('x') } })).toContain('1 to 30');
    expect(vibe({ phrases: { working: ['x'.repeat(81)] } })).toContain('at most 80');
    expect(vibe({ phrases: { working: ['a\nb'] } })).toContain('`phrases.working` must be');
    expect(vibe({ phrases: { working: 'Thinking' } })).toContain('`phrases.working` must be');
    expect(vibe({ phrases: { 'bad state': ['x'] } })).toContain('not a plain name');
  });
  it('everyMs is 1,000 to 60,000', () => {
    expect(vibe({ everyMs: 999 })).toContain('`everyMs` must be a number from 1000 to 60000');
    expect(vibe({ everyMs: 60001 })).toContain('`everyMs`');
    expect(vibe({ everyMs: '2000' })).toContain('`everyMs`');
  });
  it('is data only', () => {
    expect(vibe({ main: 'index.js' })).toContain('data only');
  });
});
