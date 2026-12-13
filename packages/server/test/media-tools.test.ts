// W35 M1b: make_image, speak and transcribe (spec D2, D3, D5), and the doctor's media lines.
import fs from 'node:fs';
import path from 'node:path';
import { sniff } from '@reins/core';
import { afterEach, describe, expect, it } from 'vitest';
import { mediaLines } from '../src/doctor.js';
import activate, { runMakeImage, runSpeak, runTranscribe, slugOf, type MediaDeps } from '../src/mods/media/index.js';
import type { ToolDef } from '../src/mods/types.js';
import { asLoaded, bundledLoaded, bundledRow, fakeCtx, NODE_SPEECH, NODE_TRANSCRIBE, type Fake } from './media-ctx.js';
import { RED_PNG } from './media-fixtures.js';

const fakes: Fake[] = [];
afterEach(() => { while (fakes.length) fakes.pop()!.cleanup(); });
const mk = (o: Parameters<typeof fakeCtx>[0]) => { const f = fakeCtx(o); fakes.push(f); return f; };

const PNG = RED_PNG();
const okGet = (json: unknown, seen: Array<{ url: string; body?: unknown; headers?: Record<string, string> }> = []): MediaDeps['get'] => async (url, o) => {
  seen.push({ url, body: o.body, ...(o.headers ? { headers: o.headers } : {}) });
  return { status: 200, bytes: Buffer.from(JSON.stringify(json)), cut: false };
};
const openaiImage = () => okGet({ data: [{ b64_json: PNG.toString('base64') }] });
const base = (): MediaDeps => ({ backoff: new Map(), which: () => true });
const KEYS = { OPENAI_API_KEY: 'k-test-openai', GEMINI_API_KEY: 'k-test-gemini' };

describe('make_image', () => {
  it('makes an image through an http row, with the key only in api.env', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    const seen: Array<{ url: string; headers?: Record<string, string> }> = [];
    const r = await runMakeImage({ prompt: 'A red bicycle leaning on a yellow wall, morning light' }, f.ctx, KEYS, { ...base(), get: okGet({ data: [{ b64_json: PNG.toString('base64') }] }, seen) });
    expect(r.text).toMatch(/^Made a-red-bicycle-leaning-on-a\.png, 64x64, with /);
    expect(r.text).toContain(String(bundledRow('image-openai').label));
    expect(r.media).toHaveLength(1);
    expect(r.media[0]).toMatchObject({ kind: 'image', mime: 'image/png', name: 'a-red-bicycle-leaning-on-a.png' });
    expect(seen[0]!.headers?.Authorization).toBe('Bearer k-test-openai');
    expect(f.charges).toEqual([expect.any(Number)]);
  });
  it('has no ready row without a key anywhere', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    await expect(runMakeImage({ prompt: 'a cat' }, f.ctx, {}, { ...base(), get: openaiImage() })).rejects.toThrow(/No image row is ready/);
  });
  it('native: asks the provider tool and reads the image from raw', async () => {
    const item = { type: 'image_generation_call', result: PNG.toString('base64') };
    const f = mk({ media: bundledLoaded('image-native-chatgpt'), providers: [asLoaded('provider', 'chatgpt-sub', bundledRow('chatgpt-sub'))], raw: [{ type: 'other' }, item] });
    const r = await runMakeImage({ prompt: 'a cat', size: 'landscape' }, f.ctx, {}, base());
    expect(f.asks).toHaveLength(1);
    expect(f.asks[0]).toMatchObject({ native: 'image', model: 'chatgpt-sub:gpt-6-luna' });
    expect(f.asks[0]!.prompt).toContain('a cat');
    expect(f.asks[0]!.prompt).toContain('Size: landscape');
    expect(f.asks[0]!.media).toBeUndefined();
    expect(sniff(f.store.get(r.media[0]!.sha)!.subarray(0, 64)).kind).toBe('image');
    expect(f.charges).toEqual([]); // the wire counts a native row
  });
  it('gives the agent a reusable reference for a follow-up edit', async () => {
    const f = mk({ media: bundledLoaded('image-native-chatgpt'), providers: [asLoaded('provider', 'chatgpt-sub', bundledRow('chatgpt-sub'))], raw: [{ type: 'image_generation_call', result: PNG.toString('base64') }] });
    const made = await runMakeImage({ prompt: 'A bike by a yellow wall' }, f.ctx, {}, base());
    const ref = /To edit this image, pass its media id in images: ([a-f0-9]{64})\./.exec(made.text)?.[1];
    expect(ref).toBe(made.media[0]!.sha);
    await runMakeImage({ prompt: 'make the wall blue', images: [ref] }, f.ctx, {}, base());
    expect(f.asks[1]!.media?.[0]?.sha).toBe(ref);
  });
  it('native edit sends the input image as media on the ask', async () => {
    const f = mk({ media: bundledLoaded('image-native-chatgpt'), providers: [asLoaded('provider', 'chatgpt-sub', bundledRow('chatgpt-sub'))], raw: [{ type: 'image_generation_call', result: PNG.toString('base64') }] });
    fs.writeFileSync(path.join(f.cwd, 'wall.png'), PNG);
    await runMakeImage({ prompt: 'make the wall blue', images: ['wall.png'] }, f.ctx, {}, base());
    expect(f.asks[0]!.media).toHaveLength(1);
    expect(f.asks[0]!.media![0]).toMatchObject({ kind: 'image', name: 'input-1.png' });
  });
  it('edit by media id goes to a row with edit and skips one without', async () => {
    const f = mk({ media: bundledLoaded('image-openai', 'image-gemini') });
    const sha = (await f.ctx.putMedia(PNG, 'in.png')).sha;
    const seen: Array<{ url: string; body?: unknown }> = [];
    const gemini = { candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { data: PNG.toString('base64') } }] } }] };
    const r = await runMakeImage({ prompt: 'make the wall blue', images: [sha] }, f.ctx, KEYS, { ...base(), get: okGet(gemini, seen) });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toContain('generativelanguage');
    expect(String(seen[0]!.body)).toContain('inlineData');
    expect(String(seen[0]!.body)).toContain(PNG.toString('base64'));
    expect(r.text).toContain('Skipped first: no edit on');
  });
  it('refuses images that are not images or not there', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    fs.writeFileSync(path.join(f.cwd, 'a.txt'), 'hello');
    await expect(runMakeImage({ prompt: 'x', images: ['a.txt'] }, f.ctx, KEYS, base())).rejects.toThrow(/not an image/);
    await expect(runMakeImage({ prompt: 'x', images: ['a'.repeat(64)] }, f.ctx, KEYS, base())).rejects.toThrow(/No media with the id/);
    await expect(runMakeImage({ prompt: 'x', images: ['nope.png'] }, f.ctx, KEYS, base())).rejects.toThrow(/no file/);
  });
  it('saves to path, makes the folder, and replaces an old image', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    fs.writeFileSync(path.join(f.cwd, 'old.png'), Buffer.concat([PNG, Buffer.from('old')]));
    const deps = { ...base(), get: openaiImage() };
    const a = await runMakeImage({ prompt: 'a cat', path: 'art/new/cat.png' }, f.ctx, KEYS, deps);
    expect(a.text).toContain('Saved to art/new/cat.png.');
    expect(fs.readFileSync(path.join(f.cwd, 'art/new/cat.png')).equals(PNG)).toBe(true);
    await runMakeImage({ prompt: 'a cat', path: 'old.png' }, f.ctx, KEYS, deps);
    expect(fs.readFileSync(path.join(f.cwd, 'old.png')).equals(PNG)).toBe(true);
  });
  it('does not replace a source file, and asks nothing paid before it refuses', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    fs.writeFileSync(path.join(f.cwd, 'main.ts'), 'export {};');
    let calls = 0;
    const get: MediaDeps['get'] = async (...a) => { calls++; return openaiImage()!(...a); };
    await expect(runMakeImage({ prompt: 'a cat', path: 'main.ts' }, f.ctx, KEYS, { ...base(), get })).rejects.toThrow(/not an image/);
    expect(fs.readFileSync(path.join(f.cwd, 'main.ts'), 'utf8')).toBe('export {};');
    expect(calls).toBe(0);
  });
  it('refuses a path outside the project: absolute, "..", and a link folder', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    const out = path.join(path.dirname(f.cwd), 'outside');
    fs.mkdirSync(out);
    fs.symlinkSync(out, path.join(f.cwd, 'link'), 'junction');
    const deps = { ...base(), get: openaiImage() };
    for (const p of [path.join(out, 'x.png'), '../outside/x.png', 'a/../../outside/x.png', 'link/x.png', 'link/deep/x.png', 'C:x.png']) {
      await expect(runMakeImage({ prompt: 'a cat', path: p }, f.ctx, KEYS, deps), p).rejects.toThrow(/inside the project/);
    }
    expect(fs.readdirSync(out)).toEqual([]);
  });
  it('checks the folder again when it saves: a folder swapped for a link while the provider worked gets nothing', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    const out = path.join(path.dirname(f.cwd), 'outside');
    fs.mkdirSync(out);
    fs.mkdirSync(path.join(f.cwd, 'art'));
    const get: MediaDeps['get'] = async (...a) => {
      fs.rmSync(path.join(f.cwd, 'art'), { recursive: true });
      fs.symlinkSync(out, path.join(f.cwd, 'art'), 'junction');   // another process, during the slow call
      return openaiImage()!(...a);
    };
    await expect(runMakeImage({ prompt: 'a cat', path: 'art/cat.png' }, f.ctx, KEYS, { ...base(), get })).rejects.toThrow(/inside the project/);
    expect(fs.readdirSync(out)).toEqual([]);
  });
  it('slugs the first six words', () => {
    expect(slugOf('A red bicycle leaning on a yellow wall, morning light', 'image')).toBe('a-red-bicycle-leaning-on-a');
    expect(slugOf('Xin chào, đẹp quá!', 'image')).toBe('xin-chao-dep-qua');
    expect(slugOf('!!!', 'image')).toBe('image');
    expect(slugOf('one two three four five six seven eight', 'image')).toBe('one-two-three-four-five-six');
  });
  it('refuses a bad size and an empty prompt', async () => {
    const f = mk({ media: bundledLoaded('image-openai') });
    await expect(runMakeImage({ prompt: 'x', size: 'huge' }, f.ctx, KEYS, base())).rejects.toThrow(/square, landscape or portrait/);
    await expect(runMakeImage({ prompt: ' ' }, f.ctx, KEYS, base())).rejects.toThrow(/Say what to make/);
  });
});

describe('speak', () => {
  const spoken = (f: Fake, r: { media: Array<{ sha: string }> }) => JSON.parse(f.store.get(r.media[0]!.sha)!.subarray(10).toString('utf8')) as string[];
  it('picks voice.vi for Vietnamese and voice.en for English', async () => {
    const f = mk({ media: [NODE_SPEECH()] });
    const vi = await runSpeak({ text: 'Xin chào, hôm nay trời đẹp quá.' }, f.ctx, {}, base());
    expect(spoken(f, vi)).toContain('VI');
    expect(vi.text).toBe('Spoke 31 chars with Test voice, voice VI.');
    expect(vi.media[0]).toMatchObject({ kind: 'audio', mime: 'audio/mpeg' });
    const en = await runSpeak({ text: 'Good morning, the build is green.' }, f.ctx, {}, base());
    expect(spoken(f, en)).toContain('EN');
  });
  it('voice order: the call, then the user per language, then the row', async () => {
    const f = mk({ media: [NODE_SPEECH()], settings: { 'media.rows': { 'speech-test': { 'voice.en': 'USER-EN', voice: 'USER' } } } });
    expect(spoken(f, await runSpeak({ text: 'hello' }, f.ctx, {}, base()))).toContain('USER-EN');
    expect(spoken(f, await runSpeak({ text: 'hello', voice: 'My-Voice' }, f.ctx, {}, base()))).toContain('My-Voice');
    expect(spoken(f, await runSpeak({ text: 'hello', lang: 'de' }, f.ctx, {}, base()))).toContain('USER');
  });
  it('speed 0.9 reaches the program as one --rate=-10% argument', async () => {
    const f = mk({ media: [NODE_SPEECH()] });
    expect(spoken(f, await runSpeak({ text: 'hello', speed: 0.9 }, f.ctx, {}, base()))).toContain('--rate=-10%');
    f.settings['media.speed'] = 1.5;
    expect(spoken(f, await runSpeak({ text: 'hello' }, f.ctx, {}, base()))).toContain('--rate=+50%');
  });
  it('refuses a bad voice, lang and speed with words', async () => {
    const f = mk({ media: [NODE_SPEECH()] });
    await expect(runSpeak({ text: 'hi', voice: 'a b' }, f.ctx, {}, base())).rejects.toThrow(/voice is letters/);
    for (const bad of ['--help', '-h', '-x-y', '9x']) await expect(runSpeak({ text: 'hi', voice: bad }, f.ctx, {}, base()), bad).rejects.toThrow(/voice is letters/);
    await expect(runSpeak({ text: 'hi', lang: 'English' }, f.ctx, {}, base())).rejects.toThrow(/lang is a short code/);
    await expect(runSpeak({ text: 'hi', speed: 9 }, f.ctx, {}, base())).rejects.toThrow(/speed is a number/);
  });
  it('saves to path as a sound and refuses a source file', async () => {
    const f = mk({ media: [NODE_SPEECH()] });
    fs.writeFileSync(path.join(f.cwd, 'main.ts'), 'x');
    const r = await runSpeak({ text: 'hi', path: 'audio/hi.mp3' }, f.ctx, {}, base());
    expect(r.text).toContain('Saved to audio/hi.mp3.');
    expect(sniff(fs.readFileSync(path.join(f.cwd, 'audio/hi.mp3')).subarray(0, 8)).kind).toBe('audio');
    await expect(runSpeak({ text: 'hi', path: 'main.ts' }, f.ctx, {}, base())).rejects.toThrow(/not a sound/);
  });
});

describe('transcribe', () => {
  const ECHO = "process.stdout.write('heard ' + require('path').basename(process.argv[1]) + ' lang=' + process.argv[2])";
  it('transcribes a project file', async () => {
    const f = mk({ media: [NODE_TRANSCRIBE(ECHO)] });
    fs.writeFileSync(path.join(f.cwd, 'memo.wav'), Buffer.from('RIFF....WAVEfmt '));
    const t = await runTranscribe({ path: 'memo.wav', lang: 'vi' }, f.ctx, {}, base());
    expect(t).toContain('Transcribed with Test ears.');
    expect(t).toContain('heard memo.wav lang=vi');
  });
  it('transcribes by media id', async () => {
    const f = mk({ media: [NODE_TRANSCRIBE(ECHO)] });
    const m = await f.ctx.putMedia(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]), 'voice.webm');
    const t = await runTranscribe({ media: m.sha }, f.ctx, {}, base());
    expect(t).toContain(`heard ${m.sha}.bin`);
    await expect(runTranscribe({ media: 'f'.repeat(64) }, f.ctx, {}, base())).rejects.toThrow(/No media with the id/);
  });
  it('wants exactly one of path and media, and keeps to the project', async () => {
    const f = mk({ media: [NODE_TRANSCRIBE(ECHO)] });
    await expect(runTranscribe({}, f.ctx, {}, base())).rejects.toThrow(/one of them/);
    await expect(runTranscribe({ path: 'a', media: 'b' }, f.ctx, {}, base())).rejects.toThrow(/one of them/);
    fs.writeFileSync(path.join(path.dirname(f.cwd), 'secret.wav'), 'x');
    await expect(runTranscribe({ path: '../secret.wav' }, f.ctx, {}, base())).rejects.toThrow(/not in the project/);
  });
  it('writes a transcript over 20,000 chars to the work folder and answers with the head', async () => {
    const f = mk({ media: [NODE_TRANSCRIBE("process.stdout.write('word '.repeat(5000))")] });
    fs.writeFileSync(path.join(f.cwd, 'long.wav'), 'x');
    const t = await runTranscribe({ path: 'long.wav' }, f.ctx, {}, base());
    const files = fs.readdirSync(f.ctx.outDir);
    expect(files).toHaveLength(1);
    expect(fs.readFileSync(path.join(f.ctx.outDir, files[0]!), 'utf8')).toHaveLength(24_999);
    expect(t).toContain(path.join(f.ctx.outDir, files[0]!));
    expect(t.length).toBeLessThan(3000);
  });
  it('says a row without timings gave plain text', async () => {
    const f = mk({ media: bundledLoaded('transcribe-openai') });
    fs.writeFileSync(path.join(f.cwd, 'a.wav'), Buffer.from('RIFF....WAVEfmt '));
    const t = await runTranscribe({ path: 'a.wav', srt: true }, f.ctx, KEYS, { ...base(), get: okGet({ text: 'hello there' }) });
    expect(t).toContain('gave no timings, so this is plain text.');
    expect(t).toContain('hello there');
  });
});

describe('the tools as registered', () => {
  const tools: ToolDef[] = [];
  activate({ registerTool: (t: ToolDef) => { tools.push(t); }, env: {} } as never);
  const by = (n: string) => tools.find((t) => t.spec.name === n)!;
  it('shows make_image and speak, not transcribe; one card per tool', () => {
    expect(tools.map((t) => t.spec.name)).toEqual(['make_image', 'speak', 'transcribe']);
    expect(by('make_image').show).toBe(true);
    expect(by('speak').show).toBe(true);
    expect(by('transcribe').show).toBeUndefined();
    expect(tools.map((t) => t.askKey!({}))).toEqual(['make_image', 'speak', 'transcribe']);
  });
  it('triggers are in the manifest for each tool', () => {
    const m = bundledRow('media') as { triggers: Record<string, string[]> };
    expect(Object.keys(m.triggers).sort()).toEqual(['make_image', 'speak', 'transcribe']);
    expect(m.triggers.speak).toContain('read aloud');
  });
  it('the agent-visible text stays near its measured size (chars / 4)', () => {
    // Measured 2026-12: make_image 153, speak 136, transcribe 126 tokens.
    const MEASURED: Record<string, number> = { make_image: 153, speak: 136, transcribe: 126 };
    for (const t of tools) {
      const tokens = Math.ceil(JSON.stringify({ name: t.spec.name, description: t.spec.description, schema: t.spec.schema }).length / 4);
      expect(tokens, t.spec.name).toBeLessThanOrEqual(Math.ceil(MEASURED[t.spec.name]! * 1.1));
    }
  });
});

describe('doctor media lines', () => {
  const none = { key: () => undefined, which: () => false };
  it('says what to add when no row is ready', () => {
    const rows = bundledLoaded('image-openai', 'speech-edge', 'transcribe-faster-whisper');
    expect(mediaLines(rows, [], none)).toEqual([
      'Images: none ready (add a key, or log in to ChatGPT)',
      'Speech: none ready (install edge-tts (pip install edge-tts) or uv)',
      'Transcribe: none ready (install faster-whisper, or add a key to a cloud row)',
    ]);
  });
  it('names the first ready row and the count', () => {
    const rows = bundledLoaded('image-native-chatgpt', 'image-openai', 'speech-edge', 'speech-openai');
    const lines = mediaLines(rows, [asLoaded('provider', 'chatgpt-sub', bundledRow('chatgpt-sub'))], { key: (_r, n) => (n === 'OPENAI_API_KEY' ? 'k' : undefined), which: (p) => p === 'edge-tts' });
    expect(lines[0]).toBe(`Images: ${bundledRow('image-native-chatgpt').label} (2 ready)`);
    expect(lines[1]).toBe(`Speech: ${bundledRow('speech-edge').label} (2 ready)`);
    expect(lines.some((l) => l.includes('install edge-tts'))).toBe(false);
  });
  it('tells how to get a free voice when only a paid speech row is ready', () => {
    const lines = mediaLines(bundledLoaded('speech-edge', 'speech-openai'), [], { key: () => 'k', which: () => false });
    expect(lines).toContain('Speech: install edge-tts (pip install edge-tts) or uv');
  });
});
