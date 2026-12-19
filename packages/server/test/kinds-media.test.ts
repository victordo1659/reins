// W35 K0a1: the manifest rules of the `media` kind (spec D1), `nativeImage` on a provider, and `@mod/` skill paths (spec D9).
import { describe, expect, it } from 'vitest';
import { kindOf, runsOf } from '../src/mods/kinds.js';
import { Registry } from '../src/mods/registry.js';
import { usePack } from './pack-helper.js';

usePack();

const row = (over: Record<string, unknown> = {}) => ({ kind: 'media', order: 10, label: 'Test', description: 'Sends the prompt to the test service.', ...over });
const native = (over: Record<string, unknown> = {}) => row({ does: 'image', format: 'native', provider: 'chatgpt-sub', ...over });
const http = (over: Record<string, unknown> = {}) => row({
  does: 'image', format: 'http', url: 'https://api.test/v1/images', keys: [{ env: 'TEST_API_KEY' }], headers: { Authorization: 'Bearer {key}' },
  body: '{"model":"{model}","prompt":"{prompt}","size":"{size}"}', answer: { type: 'json', path: 'data.0.b64_json', as: 'b64' }, ...over,
});
const command = (over: Record<string, unknown> = {}) => row({
  does: 'speech', format: 'command', program: 'edge-tts', args: ['--voice', '{voice}', '--rate={percent}', '-f', '{textFile}', '--write-media', '{out}'], output: 'file', ext: 'mp3', ...over,
});
const check = (raw: Record<string, unknown>) => kindOf('media')!.validate(raw, { id: 'x', registry: new Registry(), source: 'user' }).join(' ');

describe('media kind: good rows', () => {
  it('passes a row of each format and job', () => {
    expect(check(native())).toBe('');
    expect(check(http())).toBe('');
    expect(check(http({ edit: { body: '{"parts":[{images}]}', imageItem: '{"mime":"{mime}","data":"{b64}"}' } }))).toBe('');
    expect(check(http({ does: 'speech', body: '{"text":"{text}"}', answer: { type: 'bytes' } }))).toBe('');
    expect(check(http({ does: 'transcribe', body: undefined, form: { file: '{file}', model: '{model}' }, answer: { type: 'json', path: 'text', as: 'text' } }))).toBe('');
    expect(check(http({ answer: { type: 'json', path: 'candidates.0.content.parts.*.inlineData.data', as: 'b64' } }))).toBe('');
    expect(check(command())).toBe('');
    expect(check(command({ does: 'transcribe', output: 'stdout', ext: undefined, args: ['-I', '-c', 'print(1)', '{input}', '{model}', '{lang}'], srt: ['-I', '{input}'] }))).toBe('');
    expect(check(command({ defaults: { model: 'base', voice: 'a', 'voice.vi': 'b', 'size.square': '1024x1024' }, price: { perKChars: 0.015 } }))).toBe('');
  });
});

describe('media kind: refused', () => {
  it.each([
    ['an unknown hole', http({ body: '{"x":"{nope}"}' }), '{nope}'],
    ['{key} in the url', http({ url: 'https://api.test/{key}' }), 'url'],
    ['a key-looking header', http({ headers: { Authorization: 'Bearer sk-abcdefgh12345678' } }), 'looks like a key'],
    ['plain http', http({ url: 'http://example.com/x' }), 'https'],
    ['form and body both', http({ form: { a: 'b' } }), 'exactly one of `body` and `form`'],
    ['args not a list', command({ args: '--voice x' }), 'list'],
    ['a { that is not a hole', command({ args: ['{ "a": 1 }', '{out}'] }), 'not a hole'],
    ['answer type url', http({ answer: { type: 'url' } }), 'never downloaded'],
    ['a ** path', http({ answer: { type: 'json', path: 'a.**.b', as: 'b64' } }), 'dot path'],
    ['does video', native({ does: 'video' }), '`does`'],
    ['a native row with no provider', native({ provider: undefined }), '`provider`'],
    ['a speech hole in an image row', http({ body: '{"t":"{text}"}' }), '{text}'],
    ['{key} in a command', command({ args: ['{key}', '{out}'] }), '{key}'],
    ['a file output with no {out}', command({ args: ['-f', '{textFile}'] }), '{out}'],
    ['a program with a folder', command({ program: '../x/edge-tts' }), '`program`'],
    ['http fields on a command row', command({ url: 'https://api.test/x' }), 'for the "http" format only'],
    ['command fields on an http row', http({ program: 'x' }), 'for the "command" format only'],
    ['a native row for speech', native({ does: 'speech' }), 'images only'],
    ['edit without {images}', http({ edit: { body: '{}', imageItem: '{}' } }), '{images}'],
    ['srt on a speech row', command({ srt: ['x'] }), 'transcribe rows only'],
    ['a bad defaults name', command({ defaults: { 'voice.vietnamese': 'x' } }), '`defaults`'],
    ['a bad price', command({ price: { perMinute: -1 } }), 'price.perMinute'],
  ])('%s', (_name, raw, words) => {
    expect(check(raw as Record<string, unknown>)).toContain(words);
  });
});

describe('runsOf', () => {
  it('a media row runs only for a command; a kind with `runs: true` always does', () => {
    const media = kindOf('media');
    expect(runsOf(media, command())).toBe(true);
    expect(runsOf(media, http())).toBe(false);
    expect(runsOf(media, native())).toBe(false);
    expect(runsOf(media, undefined)).toBe(false);
    expect(runsOf(kindOf('hook'), {})).toBe(true);
    expect(runsOf(kindOf('search'), {})).toBe(false);
    expect(runsOf(undefined, {})).toBe(false);
  });
});

describe('provider: nativeImage', () => {
  const registry = new Registry();
  registry.register('provider', 'anthropic-messages', {});
  const provider = (over: Record<string, unknown> = {}) =>
    kindOf('provider')!.validate({ kind: 'provider', protocol: 'anthropic-messages', baseUrl: 'https://api.test', defaultModel: 'a', models: [{ id: 'a' }, { id: 'b' }], ...over }, { id: 'x', registry, source: 'bundled' }).join(' ');
  it('is checked like nativeSearch', () => {
    expect(provider({ nativeImage: { tool: { type: 'image_generation' }, model: 'b', usdPerCall: 0 } })).toBe('');
    expect(provider({ nativeImage: 'image_generation' })).toContain('`nativeImage` must be');
    expect(provider({ nativeImage: { tool: { type: 'x' }, extra: 1 } })).toContain('`nativeImage` has the key `extra`');
    expect(provider({ nativeImage: { tool: { type: 'x' }, model: 'zzz' } })).toContain('`nativeImage.model` must be the id of a model');
    expect(provider({ nativeImage: { tool: { type: 'x' }, usdPerCall: -1 } })).toContain('`nativeImage.usdPerCall`');
  });
});

describe('skills: @mod/ paths', () => {
  const skills = (path: unknown, source: 'bundled' | 'user', kind = 'skills') =>
    kindOf(kind)!.validate({ kind, order: 1, read: true, paths: [{ path }] }, { id: 'x', registry: new Registry(), source }).join(' ');
  it('only a bundled skills mod may name a folder of its own mod', () => {
    expect(skills('@mod/skills', 'bundled')).toBe('');
    expect(skills('@mod/skills/media', 'bundled')).toBe('');
    expect(skills('@mod/skills', 'user')).toContain('`path` must be a folder in the project');
    expect(skills('@mod/skills', 'bundled', 'mcp-server')).toContain('`path` must be'); // a finder: no folder of its own
    expect(skills('@mod/../x', 'bundled')).toContain('`path` must be');
    expect(skills('@mod/a\\b', 'bundled')).toContain('`path` must be');
    expect(skills('@mod/', 'bundled')).toContain('`path` must be');
    expect(skills('.agents/skills', 'user')).toBe('');
  });
});
