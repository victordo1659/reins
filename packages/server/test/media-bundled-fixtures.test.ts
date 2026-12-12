// W35 M1b: each bundled media row, run through the tools with a fake `get` (or a node script for a command row), gives a valid file of the right type.
// V0 saved one answer fixture (the ChatGPT image stream); the http answers below are made from each row's own `answer` shape, as its description says.
import fs from 'node:fs';
import path from 'node:path';
import { sniff } from '@reins/core';
import { afterEach, describe, expect, it } from 'vitest';
import { runMakeImage, runSpeak, runTranscribe, type MediaDeps } from '../src/mods/media/index.js';
import { asLoaded, bundledLoaded, bundledRow, fakeCtx, type Fake } from './media-ctx.js';
import { RED_PNG } from './media-fixtures.js';

const fakes: Fake[] = [];
afterEach(() => { while (fakes.length) fakes.pop()!.cleanup(); });
const mk = (o: Parameters<typeof fakeCtx>[0]) => { const f = fakeCtx(o); fakes.push(f); return f; };
const KEYS = { OPENAI_API_KEY: 'k-1', GEMINI_API_KEY: 'k-2', FISH_API_KEY: 'k-3' };
const deps = (get: MediaDeps['get']): MediaDeps => ({ backoff: new Map(), which: () => true, get });
const answer = (bytes: Buffer | object) => async () => ({ status: 200, bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(JSON.stringify(bytes)), cut: false });
const PNG = RED_PNG();
const MP3 = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(200, 1)]);

describe('bundled http rows against their answer shapes', () => {
  it('image-openai: data.0.b64_json', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    const r = await runMakeImage({ prompt: 'a cat' }, f.ctx, KEYS, deps(answer({ data: [{ b64_json: PNG.toString('base64') }] })));
    expect(r.media[0]).toMatchObject({ kind: 'image', mime: 'image/png' });
  });
  it('image-gemini: the image part after a text part', async () => {
    const f = mk({ media: bundledLoaded('image-gemini') });
    const parts = [{ text: 'Here it is' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }];
    const r = await runMakeImage({ prompt: 'a cat' }, f.ctx, KEYS, deps(answer({ candidates: [{ content: { parts } }] })));
    expect(r.media[0]).toMatchObject({ kind: 'image', mime: 'image/png' });
  });
  it('image-native-chatgpt: the V0 stream holds an image_generation_call with a png result', async () => {
    const sse = fs.readFileSync(path.join(__dirname, 'fixtures/media/chatgpt-image.sse'), 'utf8');
    const items = sse.split(/\r?\n/).filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as { type?: string; item?: { type?: string; result?: string } })
      .filter((e) => e.type === 'response.output_item.done' && e.item?.type === 'image_generation_call').map((e) => e.item!);
    expect(items.length).toBeGreaterThan(0);
    const f = mk({ media: bundledLoaded('image-native-chatgpt'), providers: [asLoaded('provider', 'chatgpt-sub', bundledRow('chatgpt-sub'))], raw: items });
    const r = await runMakeImage({ prompt: 'a cat' }, f.ctx, {}, deps(undefined));
    expect(r.media[0]).toMatchObject({ kind: 'image' });
    expect(f.asks[0]!.native).toBe('image');
  });
  it.each(['speech-openai', 'speech-fish'])('%s: the body is the sound', async (id) => {
    const f = mk({ media: bundledLoaded(id) });
    const r = await runSpeak({ text: 'Good morning, the build is green.' }, f.ctx, KEYS, deps(answer(MP3)));
    expect(r.media[0]).toMatchObject({ kind: 'audio', mime: 'audio/mpeg' });
  });
  it('transcribe-openai: the text field', async () => {
    const f = mk({ media: bundledLoaded('transcribe-openai') });
    fs.writeFileSync(path.join(f.cwd, 'a.mp3'), MP3);
    const t = await runTranscribe({ path: 'a.mp3' }, f.ctx, KEYS, deps(answer({ text: 'good morning' })));
    expect(t.endsWith('good morning')).toBe(true);
  });
});

describe('bundled command rows', () => {
  // The real args of speech-edge, behind `node -e <script> --`: the script writes the sound where `--write-media` says, with the argv and the text file inside.
  const SCRIPT = "const a=process.argv.slice(1),fs=require('fs');fs.writeFileSync(a[a.indexOf('--write-media')+1],Buffer.concat([Buffer.from('ID3\\x03\\x00\\x00\\x00\\x00\\x00\\x00'),Buffer.from(JSON.stringify({a,text:fs.readFileSync(a[a.indexOf('-f')+1],'utf8')}))]))";
  const asNode = (id: string) => { const r = bundledRow(id) as { args: string[] }; return asLoaded('media', id, { ...r, program: process.execPath, args: ['-e', SCRIPT, '--', ...r.args] }); };
  it.each(['speech-edge'])('%s at speed 0.9 fills --rate=-10%% and the Vietnamese voice', async (id) => {
    const f = mk({ media: [asNode(id)] });
    const r = await runSpeak({ text: 'Xin chào, hôm nay trời đẹp quá.', speed: 0.9 }, f.ctx, {}, deps(undefined));
    const seen = JSON.parse(f.store.get(r.media[0]!.sha)!.subarray(10).toString('utf8')) as { a: string[]; text: string };
    expect(seen.a).toEqual(expect.arrayContaining(['--voice', 'vi-VN-HoaiMyNeural', '--rate=-10%']));
    expect(seen.text).toBe('Xin chào, hôm nay trời đẹp quá.');
    expect(sniff(f.store.get(r.media[0]!.sha)!.subarray(0, 8)).kind).toBe('audio');
  });
  it('speech-edge-uv runs through uvx with the same arguments', () => {
    const edge = bundledRow('speech-edge') as { args: string[] }, uv = bundledRow('speech-edge-uv') as { program: string; args: string[] };
    expect(uv.program).toBe('uvx');
    expect(uv.args.slice(-edge.args.length)).toEqual(edge.args);
  });
  it('faster-whisper runs what V0 ran: python -I -c <line> <clip> <model> <lang>', () => {
    const r = bundledRow('transcribe-faster-whisper') as { program: string; args: string[]; srt: string[]; defaults: { model: string } };
    expect(r.program).toBe('python');
    expect(r.args.slice(0, 2)).toEqual(['-I', '-c']);
    expect(r.args.slice(3)).toEqual(['{input}', '{model}', '{lang}']);
    expect(r.args[2]).not.toMatch(/[{}]/);
    expect(r.args[2]).toContain("device='cpu'");
    expect(r.args[2]).toContain("compute_type='int8'");
    expect(r.args[2]).toContain('utf-8');
    expect(r.srt.slice(0, 2)).toEqual(['-I', '-c']);
    expect(r.srt.slice(3)).toEqual(r.args.slice(3));
    expect(r.defaults.model).toBe('base');
  });
});
