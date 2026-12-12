// W35 K0b1: the two routes the app's clicks use (Read aloud, voice input). They call the registered `speak` and `transcribe` tools by name and nothing else.
// The tools here are a toy tool mod in the home with the id media, which replaces the bundled media mod's tools.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

afterEach(async () => { delete (globalThis as { __k0b1?: unknown }).__k0b1; await cleanup(); });

const CODE = `export default function (api) {
  const t = (name, run) => api.registerTool({ spec: { name, description: 'd', schema: { type: 'object' }, readOnly: true }, run });
  t('speak', async (input, ctx) => {
    if (input.text === 'hang') { globalThis.__k0b1 = ctx.signal; await new Promise((r) => ctx.signal.addEventListener('abort', r)); return 'stopped'; }
    if (input.text === 'words') return 'No voice is ready.';
    const m = await ctx.putMedia(Buffer.from('ID3\\u0003\\u0000\\u0000\\u0000\\u0000\\u0000\\u0000sound'), 'say.mp3');
    return { text: 'Spoke ' + input.text.length + ' chars' + (input.lang ? ' in ' + input.lang : '') + '.', media: [m] };
  });
  // the real runTranscribe shape: "Transcribed with <row>.<notes>", a blank line, the text; the text may hold blank lines too
  t('transcribe', async (input) => {
    const m = input.media;
    if (m.startsWith('1111')) return 'Transcribed with Local Whisper. Skipped first: A: it failed.\\n\\nHello there.\\n\\nSecond part.';
    if (m.startsWith('2222')) return 'Transcribed with Local Whisper.\\n\\n';
    if (m.startsWith('3333')) return 'Transcribed with Local Whisper. The whole text is 30000 chars, saved to /x/t.txt; Read it for the rest.\\n\\nStart of it';
    if (m.startsWith('4444')) return 'Transcribed words without a note.\\n\\nkept';
    return 'said ' + m.slice(0, 4);
  });
  t('make_image', async () => { globalThis.__k0b1_made = true; return 'made'; });
}
`;

function homeWithTools(): string {
  const dir = tmpDir();
  const mod = path.join(dir, 'mods', 'media');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.json'), JSON.stringify({ reins: 1, id: 'media', kind: 'tool', version: '1.0.0', label: 'Toy media', main: 'index.js', order: 200, provides: { tools: ['speak', 'transcribe', 'make_image'] } }));
  fs.writeFileSync(path.join(mod, 'index.js'), CODE);
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ media: hashFiles(readFolder(mod, 'media')) }));
  return dir;
}

describe('POST /api/sessions/:id/speak and /transcribe', () => {
  it('speak returns the media the tool made', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const id = await w.session();
    const r = await w.post(id, 'speak', { text: 'hello', lang: 'en' });
    expect(r.status).toBe(200);
    expect(r.json.media).toMatchObject({ kind: 'audio', mime: 'audio/mpeg' });
    expect(r.json.media.sha).toMatch(/^[0-9a-f]{64}$/);
  });

  it('speak refuses a bad body', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const id = await w.session();
    for (const body of [{}, { text: '' }, { text: '  ' }, { text: 5 }, { text: 'hi', lang: 3 }]) expect((await w.post(id, 'speak', body)).status, JSON.stringify(body)).toBe(400);
  });

  it('speak answers 502 with the tool words when no sound came back', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const r = await w.post(await w.session(), 'speak', { text: 'words' });
    expect(r.status).toBe(502);
    expect(r.json.error).toBe('No voice is ready.');
  });

  it('transcribe returns the text, and a bad sha is 400', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const id = await w.session();
    const sha = 'abcd'.padEnd(64, '0');
    const r = await w.post(id, 'transcribe', { media: sha });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ text: 'said abcd' });
    for (const media of [undefined, '', 'abc', '../etc/passwd', 5, 'Z'.repeat(64)]) expect((await w.post(id, 'transcribe', { media })).status, String(media)).toBe(400);
  });

  it('transcribe sends the transcript only: the tool note goes, the text is kept whole, a plain answer loses nothing', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const id = await w.session();
    const said = async (p: string) => (await w.post(id, 'transcribe', { media: p.padEnd(64, '0') })).json.text;
    expect(await said('1111')).toBe('Hello there.\n\nSecond part.');
    expect(await said('2222')).toBe('');
    expect(await said('3333')).toBe('Start of it');
    expect(await said('4444')).toBe('Transcribed words without a note.\n\nkept');
    expect(await said('abcd')).toBe('said abcd');
  });
  it('no tool installed (the bundled media mod turned off) is 409 with the words', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'disabled-mods.json'), JSON.stringify(['media']));
    const w = await bootLoop([], { dir });
    const id = await w.session();
    const a = await w.post(id, 'speak', { text: 'hello' });
    expect(a.status).toBe(409);
    expect(a.json.error).toBe('No speak tool is installed.');
    const b = await w.post(id, 'transcribe', { media: 'a'.repeat(64) });
    expect(b.status).toBe(409);
    expect(b.json.error).toBe('No transcribe tool is installed.');
  });

  it('no other tool is reachable: make_image has no route and a body cannot name a tool', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const id = await w.session();
    expect((await w.post(id, 'make_image', { prompt: 'x' })).status).toBe(404);
    const r = await w.post(id, 'speak', { text: 'hello', tool: 'make_image', name: 'make_image' });
    expect(r.status).toBe(200);
    expect((globalThis as { __k0b1_made?: boolean }).__k0b1_made).toBeUndefined();
  });

  it('a closed request aborts the tool\'s signal', async () => {
    const w = await bootLoop([], { dir: homeWithTools() });
    const id = await w.session();
    const req = http.request({ host: '127.0.0.1', port: w.srv.port, method: 'POST', path: `/api/sessions/${id}/speak`, headers: { authorization: `Bearer ${w.srv.token}`, 'content-type': 'application/json', host: `127.0.0.1:${w.srv.port}` } });
    req.on('error', () => {});
    req.end(JSON.stringify({ text: 'hang' }));
    await until(() => (globalThis as { __k0b1?: AbortSignal }).__k0b1 !== undefined);
    const sig = (globalThis as { __k0b1?: AbortSignal }).__k0b1!;
    expect(sig.aborted).toBe(false);
    req.destroy();
    await until(() => sig.aborted);
  });
});
