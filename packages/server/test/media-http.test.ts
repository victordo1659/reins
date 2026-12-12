import { describe, expect, it } from 'vitest';
import { callHttp, type MediaGet } from '../src/mods/media/http.js';
import type { MediaRow } from '../src/mods/media/rows.js';

const row = (o: Partial<MediaRow>): MediaRow => ({ id: 'r', label: 'R', does: 'image', order: 1, format: 'http', description: 'x', url: 'https://api.example.com/v1/x', method: 'POST', answer: { type: 'bytes' }, ...o });
const reply = (body: string | Buffer, status = 200, cut = false): MediaGet => async () => ({ status, bytes: Buffer.from(body), cut });
const rec = (body: string | Buffer = 'ok') => {
  const calls: Array<{ url: string; o: Parameters<MediaGet>[1] }> = [];
  const get: MediaGet = async (url, o) => { calls.push({ url, o }); return { status: 200, bytes: Buffer.from(body), cut: false }; };
  return { calls, get };
};
const envOf = (get: MediaGet, signal?: AbortSignal) => ({ get, has: () => false, ...(signal ? { signal } : {}) });
const JSON_H = { 'Content-Type': 'application/json', Authorization: 'Bearer {key}' };

describe('callHttp', () => {
  it('escapes quotes and Vietnamese in a JSON body, and puts the key in the header', async () => {
    const { calls, get } = rec('bytes');
    const r = row({ headers: JSON_H, body: '{"p":"{prompt}","m":"{model}"}' });
    const out = await callHttp(r, { holes: { prompt: 'a "red" xe đạp\nnew', model: 'm1' } }, 'KEY', envOf(get));
    expect(out.toString()).toBe('bytes');
    expect(JSON.parse(calls[0]!.o.body as string)).toEqual({ p: 'a "red" xe đạp\nnew', m: 'm1' });
    expect(calls[0]!.o.headers).toMatchObject({ Authorization: 'Bearer KEY' });
  });
  it('url-encodes holes in the address', async () => {
    const { calls, get } = rec();
    await callHttp(row({ url: 'https://api.example.com/{model}/x', headers: JSON_H, body: '{}' }), { holes: { model: 'a b/c' } }, undefined, envOf(get));
    expect(calls[0]!.url).toBe('https://api.example.com/a%20b%2Fc/x');
  });
  it('calls get with no allowed hosts, no private address, no timer and the 100 MB cap', async () => {
    const { calls, get } = rec();
    await callHttp(row({ body: '{}' }), { holes: {} }, undefined, envOf(get));
    expect(calls[0]!.o).toMatchObject({ allowHosts: [], allowPrivate: false, timeoutMs: 0, maxBytes: 100 * 1024 * 1024 });
  });
  it('builds multipart with the file part and the text fields', async () => {
    const { calls, get } = rec('{"text":"xin chào"}');
    const file = { name: 'a"b.mp3', mime: 'audio/mpeg', bytes: Buffer.from([1, 2, 3, 255]) };
    await callHttp(row({ does: 'transcribe', form: { file: '{file}', model: '{model}', language: '{lang}' }, answer: { type: 'json', path: 'text', as: 'text' } }), { holes: { model: 'whisper-1', lang: 'vi' }, file }, undefined, envOf(get));
    const o = calls[0]!.o;
    const ct = (o.headers as Record<string, string>)['Content-Type']!;
    expect(ct).toMatch(/^multipart\/form-data; boundary=/);
    const body = o.body as Buffer;
    const s = body.toString('latin1');
    expect(s).toContain('name="file"; filename="a_b.mp3"');
    expect(s).toContain('Content-Type: audio/mpeg');
    expect(s).toContain('name="model"\r\n\r\nwhisper-1\r\n');
    expect(s).toContain('name="language"\r\n\r\nvi\r\n');
    expect(body.includes(Buffer.from([1, 2, 3, 255]))).toBe(true);
    expect(s.trimEnd().endsWith(`--${ct.split('boundary=')[1]}--`)).toBe(true);
  });
  it('repeats imageItem into {images} for an edit', async () => {
    const { calls, get } = rec();
    const r = row({ headers: JSON_H, body: '{"p":"{prompt}"}', edit: { body: '{"p":"{prompt}","imgs":[{images}]}', imageItem: '{"t":"{mime}","d":"{b64}"}' } });
    const images = [{ mime: 'image/png', bytes: Buffer.from('ab') }, { mime: 'image/jpeg', bytes: Buffer.from('cd') }];
    await callHttp(r, { holes: { prompt: 'blue "wall"' }, images }, undefined, envOf(get));
    expect(JSON.parse(calls[0]!.o.body as string)).toEqual({ p: 'blue "wall"', imgs: [{ t: 'image/png', d: 'YWI=' }, { t: 'image/jpeg', d: 'Y2Q=' }] });
  });
  it('a * step takes the first list item that has the rest (a text part first)', async () => {
    const png = Buffer.from('PNGDATA');
    const answer = { candidates: [{ content: { parts: [{ text: 'here you go' }, { inlineData: { data: png.toString('base64') } }] } }] };
    const out = await callHttp(row({ body: '{}', answer: { type: 'json', path: 'candidates.0.content.parts.*.inlineData.data', as: 'b64' } }), { holes: {} }, undefined, envOf(reply(JSON.stringify(answer))));
    expect(out.toString()).toBe('PNGDATA');
  });
  it('reads a dataUrl and a text answer', async () => {
    const d = `data:image/png;base64,${Buffer.from('IMG').toString('base64')}`;
    expect((await callHttp(row({ body: '{}', answer: { type: 'json', path: 'a', as: 'dataUrl' } }), { holes: {} }, undefined, envOf(reply(JSON.stringify({ a: d }))))).toString()).toBe('IMG');
    expect((await callHttp(row({ body: '{}', answer: { type: 'json', path: 'a.b', as: 'text' } }), { holes: {} }, undefined, envOf(reply(JSON.stringify({ a: { b: 'xin chào' } }))))).toString()).toBe('xin chào');
  });
  it('fails on a missing path, bad JSON and a non-2xx answer', async () => {
    const r = row({ body: '{}', answer: { type: 'json', path: 'a', as: 'text' } });
    await expect(callHttp(r, { holes: {} }, undefined, envOf(reply('{}')))).rejects.toThrow(/nothing at a/);
    await expect(callHttp(r, { holes: {} }, undefined, envOf(reply('<html>')))).rejects.toThrow(/not JSON/);
    await expect(callHttp(r, { holes: {} }, undefined, envOf(reply('slow down', 429)))).rejects.toThrow(/answered 429: slow down/);
  });
  it('an answer that hit the cap fails the row', async () => {
    await expect(callHttp(row({ body: '{}' }), { holes: {} }, undefined, envOf(reply('x', 200, true)))).rejects.toThrow(/over 100 MB/);
  });
  it('passes the signal to get, and Stop ends the call', async () => {
    const ac = new AbortController();
    const get: MediaGet = (_u, o) => new Promise((_res, rej) => o.signal!.addEventListener('abort', () => rej(new Error('Stopped.'))));
    const p = callHttp(row({ body: '{}' }), { holes: {} }, undefined, envOf(get, ac.signal));
    ac.abort();
    await expect(p).rejects.toThrow('Stopped.');
  });
});
