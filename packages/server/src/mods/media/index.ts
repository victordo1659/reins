// The media tools (W35 M1b, spec D2, D3, D5): make_image, speak and transcribe. Each reads the ready rows, runs `runMedia` and keeps the file as media.
import fs from 'node:fs';
import path from 'node:path';
import { SHA_RULE, sniff, type Media, type MediaKind } from '@reins/core';
import { homeGuard, readBounded } from '../../loop/fileio.js';
import { isUnder } from '../../loop/paths.js';
import { spawnHeld } from '../../proc.js';
import { readSecrets } from '../../secrets.js';
import { safeGet } from '../fetch/net.js';
import type { ModApi, ToolRunCtx } from '../types.js';
import { MAX_BYTES, type MediaGet } from './http.js';
import { onPath, rowsOf, type MediaRow } from './rows.js';
import { runMedia, type MediaEnv, type MediaJob } from './run.js';

/** What a test swaps: the network, the process start, the PATH lookup and the backoff. */
export interface MediaDeps { get?: MediaGet; spawn?: typeof spawnHeld; which?: (program: string) => boolean; backoff?: Map<string, number>; now?: () => number }

const SPILL = 20_000;
const HEAD = 2_000;
const SIZES = ['square', 'landscape', 'portrait'];
const VOICE = /^[A-Za-z][A-Za-z0-9-]{0,79}$/, LANG = /^[a-z]{2,3}$/;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a' };
const extOf = (mime: string) => EXT[mime] ?? mime.split('/')[1]?.replace(/^x-/, '') ?? 'bin';
const fail = (s: string): never => { throw new Error(s); };
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** The ready rows' view of this call: keys from the key store, else the env var of `api.env` (never `ctx.env()`). */
function envOf(ctx: ToolRunCtx, apiEnv: NodeJS.ProcessEnv, deps: MediaDeps, native: MediaEnv['native']): MediaEnv {
  const secrets = readSecrets(ctx.home);
  const loaded = ctx.loaded('media');
  const speed = ctx.setting('media.speed'), order = ctx.setting('media.order'), rowSettings = ctx.setting('media.rows');
  return {
    rows: (['image', 'speech', 'transcribe'] as const).flatMap((d) => rowsOf(loaded, d)),
    key: (row, name) => secrets.get(`${row.id}:${name}`) || apiEnv[name] || undefined,
    providerOn: (id) => ctx.loaded('provider').some((l) => l.id === id && l.enabled && !l.problems.length),
    which: deps.which ?? ((p) => onPath(p)),
    get: deps.get ?? ((url, o) => safeGet(url, o)),
    spawn: deps.spawn ?? spawnHeld,
    childEnv: ctx.env(),
    has: ctx.has,
    redact: ctx.redact,
    charge: ctx.charge,
    capCheck: ctx.capCheck,
    signal: ctx.signal,
    ...(native ? { native } : {}),
    ...(typeof speed === 'number' ? { speed } : {}),
    ...(Array.isArray(order) ? { order: order.map(String) } : {}),
    ...(rowSettings && typeof rowSettings === 'object' ? { rowSettings: rowSettings as Record<string, Record<string, string>> } : {}),
    ...(deps.backoff ? { backoff: deps.backoff } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  };
}

/** A file of the project, read whole. The real path must stay in the project (links followed) and out of the Reins home. */
async function readProject(ctx: ToolRunCtx, rel: string): Promise<{ abs: string; bytes: Buffer }> {
  let real: string;
  try { real = fs.realpathSync.native(path.resolve(ctx.cwd, rel)); } catch { return fail(`There is no file at ${rel}.`); }
  const root = fs.realpathSync.native(ctx.cwd), home = path.resolve(ctx.home);
  if (!isUnder(real, root) || isUnder(real, home)) fail(`${rel} is not in the project.`);
  const got = await readBounded(real, MAX_BYTES, ctx.signal);
  if (got === 'aborted') return fail('Stopped.');
  if (got === 'notfile') return fail(`${rel} is not a regular file.`);
  if (got.over) return fail(`${rel} is over 100 MB.`);
  if (homeGuard(ctx.home)(got.st) !== 'ok') fail(`${rel} is a link to a file of the Reins home.`);
  return { abs: real, bytes: got.buf };
}

/** Where `rel` may be saved: in the project by the real path of its folder, no `..`, and an old file only when it is the same kind of media. */
function saveTarget(ctx: ToolRunCtx, rel: string, kind: MediaKind): string {
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.split(/[\\/]/).includes('..')) fail('path must be inside the project, with no "..".');
  const abs = path.resolve(ctx.cwd, rel), root = fs.realpathSync.native(ctx.cwd);
  if (!isUnder(abs, path.resolve(ctx.cwd))) fail('path must be inside the project.');
  let dir = path.dirname(abs);
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  const real = fs.realpathSync.native(dir);
  if (!isUnder(real, root) || isUnder(real, path.resolve(ctx.home))) fail('path must be inside the project.');
  let st: fs.Stats | undefined;
  try { st = fs.lstatSync(abs); } catch { /* new file */ }
  if (st) {
    if (!st.isFile()) fail(`${rel} is a link or a folder, so it is not replaced.`);
    const fd = fs.openSync(abs, 'r');
    const head = Buffer.alloc(64);
    try { fs.readSync(fd, head, 0, 64, 0); } finally { fs.closeSync(fd); }
    if (sniff(head).kind !== kind) fail(`${rel} exists and is not ${kind === 'image' ? 'an image' : 'a sound'}, so it is not replaced.`);
  }
  return abs;
}
/** Checked again here: the first check ran before the slow provider call, and the folder can change meanwhile. */
const save = (ctx: ToolRunCtx, rel: string, kind: MediaKind, bytes: Buffer) => { const abs = saveTarget(ctx, rel, kind); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, bytes); };

/** Width and height of a png, gif or jpeg; undefined for the rest (`ponytail:` webp when someone asks). */
export function sizeOf(b: Buffer): { w: number; h: number } | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('latin1', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return undefined;
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return undefined;
}

/** `a-red-bicycle-leaning-on-a`: the first 6 words, plain letters and digits. */
export const slugOf = (s: string, fallback: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6).join('-').slice(0, 60) || fallback;

const skipped = (failed: string[]) => (failed.length ? ` Skipped first: ${failed.join('; ')}.` : '');

async function imageRefs(ctx: ToolRunCtx, refs: unknown): Promise<Array<{ mime: string; bytes: Buffer; name: string }>> {
  if (refs === undefined) return [];
  if (!Array.isArray(refs) || refs.some((r) => !str(r))) return fail('images is a list of project paths or media ids.');
  const out: Array<{ mime: string; bytes: Buffer; name: string }> = [];
  for (const r of refs as string[]) {
    const file = SHA_RULE.test(r) ? ctx.mediaPath(r) : undefined;
    if (SHA_RULE.test(r) && !file) fail(`No media with the id ${r}.`);
    const bytes = file ? fs.readFileSync(file) : (await readProject(ctx, r)).bytes;
    const t = sniff(bytes.subarray(0, 64));
    if (t.kind !== 'image') fail(`${r} is not an image.`);
    out.push({ mime: t.mime, bytes, name: file ? `${r.slice(0, 8)}.${extOf(t.mime)}` : path.basename(r) });
  }
  return out;
}

export async function runMakeImage(input: Record<string, unknown>, ctx: ToolRunCtx, apiEnv: NodeJS.ProcessEnv, deps: MediaDeps = {}): Promise<{ text: string; media: Media[] }> {
  const prompt = str(input.prompt) ?? fail('Say what to make.');
  const size = input.size === undefined ? 'square' : SIZES.includes(String(input.size)) ? String(input.size) : fail('size is square, landscape or portrait.');
  const to = input.path === undefined ? undefined : str(input.path) ?? fail('path is a file in the project.');
  const target = to ? saveTarget(ctx, to, 'image') : undefined; // before any paid call
  const images = await imageRefs(ctx, input.images);
  const native: MediaEnv['native'] = async (row, job) => {
    const mod = ctx.loaded('provider').find((l) => l.id === row.provider)?.manifest as { nativeImage?: { model?: string }; small?: string } | undefined;
    const model = mod?.nativeImage?.model ?? mod?.small;
    if (!model) throw new Error('that provider has no image model');
    const media = await Promise.all((job.images ?? []).map((im, i) => ctx.putMedia(im.bytes, `input-${i + 1}.${extOf(im.mime)}`)));
    const r = await ctx.ask({ prompt: `Make one image. ${prompt} Size: ${size}.`, model: `${row.provider}:${model}`, native: 'image', ...(media.length ? { media } : {}) });
    const item = (Array.isArray(r.raw) ? r.raw : []).find((x): x is { result: string } => typeof x === 'object' && x !== null && (x as { type?: unknown }).type === 'image_generation_call' && typeof (x as { result?: unknown }).result === 'string');
    if (!item) throw new Error('the provider gave no image');
    return Buffer.from(item.result, 'base64');
  };
  const job: MediaJob = { prompt, size, ...(images.length ? { images } : {}) };
  const res = await runMedia('image', job, envOf(ctx, apiEnv, deps, native));
  const type = sniff(res.bytes.subarray(0, 64));
  if (type.kind !== 'image') fail(`${res.row.label} did not give an image.`);
  const name = `${slugOf(prompt, 'image')}.${extOf(type.mime)}`;
  const m = await ctx.putMedia(res.bytes, name);
  if (target) save(ctx, to!, 'image', res.bytes);
  const dim = sizeOf(res.bytes);
  return { text: `Made ${name}${dim ? `, ${dim.w}x${dim.h}` : ''}, with ${res.row.label}.${target ? ` Saved to ${to}.` : ''}${skipped(res.failed)} To edit this image, pass its media id in images: ${m.sha}.`, media: [m] };
}

/** The voice a row used: the call's, then the user's and the row's per language, then the plain ones (the runner's order). */
function voiceUsed(row: MediaRow, ctx: ToolRunCtx, voice: string | undefined, lang: string): string {
  const set = (ctx.setting('media.rows') as Record<string, Record<string, string>> | undefined)?.[row.id];
  return voice ?? set?.[`voice.${lang}`] ?? row.defaults?.[`voice.${lang}`] ?? set?.voice ?? row.defaults?.voice ?? '';
}

export async function runSpeak(input: Record<string, unknown>, ctx: ToolRunCtx, apiEnv: NodeJS.ProcessEnv, deps: MediaDeps = {}): Promise<{ text: string; media: Media[] }> {
  const text = str(input.text) ?? fail('Say what to speak.');
  const voice = input.voice === undefined ? undefined : VOICE.test(String(input.voice)) ? String(input.voice) : fail('voice is letters, digits and dashes only, like en-US-AvaMultilingualNeural.');
  // ponytail: a real detector when a third language matters.
  const lang = input.lang === undefined ? (/[ăâđêôơưẠ-ỹ]/iu.test(text.normalize('NFC')) ? 'vi' : 'en') : LANG.test(String(input.lang)) ? String(input.lang) : fail('lang is a short code like vi or en.');
  const speed = input.speed === undefined ? undefined : typeof input.speed === 'number' && input.speed >= 0.25 && input.speed <= 4 ? input.speed : fail('speed is a number from 0.25 to 4.');
  const to = input.path === undefined ? undefined : str(input.path) ?? fail('path is a file in the project.');
  const target = to ? saveTarget(ctx, to, 'audio') : undefined;
  const res = await runMedia('speech', { text, lang, ...(voice ? { voice } : {}), ...(speed !== undefined ? { speed } : {}) }, envOf(ctx, apiEnv, deps, undefined));
  const type = sniff(res.bytes.subarray(0, 64));
  if (type.kind !== 'audio') fail(`${res.row.label} did not give a sound.`);
  const name = `${slugOf(text, 'speech')}.${extOf(type.mime)}`;
  const m = await ctx.putMedia(res.bytes, name);
  if (target) save(ctx, to!, 'audio', res.bytes);
  const used = voiceUsed(res.row, ctx, voice, lang);
  return { text: `Spoke ${text.length} chars with ${res.row.label}${used ? `, voice ${used}` : ''}.${target ? ` Saved to ${to}.` : ''}${skipped(res.failed)}`, media: [m] };
}

export async function runTranscribe(input: Record<string, unknown>, ctx: ToolRunCtx, apiEnv: NodeJS.ProcessEnv, deps: MediaDeps = {}): Promise<string> {
  const rel = str(input.path), sha = str(input.media);
  if (!rel === !sha) fail('Give a project path or a media id, one of them.');
  const lang = input.lang === undefined ? undefined : LANG.test(String(input.lang)) ? String(input.lang) : fail('lang is a short code like vi or en.');
  let file: { path: string; bytes: Buffer; name: string };
  if (sha) {
    const p = SHA_RULE.test(sha) ? ctx.mediaPath(sha) : undefined;
    if (!p) return fail(`No media with the id ${sha}.`);
    const bytes = fs.readFileSync(p);
    file = { path: p, bytes, name: `${sha.slice(0, 8)}.${extOf(sniff(bytes.subarray(0, 64)).mime)}` };
  } else {
    const got = await readProject(ctx, rel!);
    file = { path: got.abs, bytes: got.bytes, name: path.basename(got.abs) };
  }
  const srt = input.srt === true;
  const res = await runMedia('transcribe', { input: { path: file.path, name: file.name, mime: sniff(file.bytes.subarray(0, 64)).mime, bytes: file.bytes }, ...(lang ? { lang } : {}), ...(srt ? { srt } : {}) }, envOf(ctx, apiEnv, deps, undefined));
  const text = res.bytes.toString('utf8').trim();
  const notes = [`Transcribed with ${res.row.label}.${skipped(res.failed)}`, ...(srt && res.row.format !== 'command' ? [`${res.row.label} gave no timings, so this is plain text.`] : [])];
  if (text.length <= SPILL) return `${notes.join(' ')}\n\n${text}`;
  fs.mkdirSync(ctx.outDir, { recursive: true });
  const out = path.join(ctx.outDir, `transcript-${Date.now()}.${srt ? 'srt' : 'txt'}`);
  fs.writeFileSync(out, text, 'utf8');
  return `${notes.join(' ')} The whole text is ${text.length} chars, saved to ${out}; Read it for the rest.\n\n${text.slice(0, HEAD)}`;
}

export default function activate(api: ModApi): void {
  api.registerTool({
    spec: {
      name: 'make_image',
      description: 'Make an image from a prompt. It is shown in the chat and kept; give path to save it in the project. Give images to edit existing ones.',
      schema: { type: 'object', properties: { prompt: { type: 'string', description: 'What to draw.' }, size: { type: 'string', enum: SIZES, description: 'square if left out.' }, images: { type: 'array', items: { type: 'string' }, description: 'Images to edit: project paths or media ids.' }, path: { type: 'string', description: 'A file in the project to save to.' } }, required: ['prompt'], additionalProperties: false },
    },
    show: true,
    askKey: () => 'make_image',
    run: (input, ctx) => runMakeImage(input, ctx, api.env),
  });
  api.registerTool({
    spec: {
      name: 'speak',
      description: 'Turn text into speech (a sound file shown in the chat). Language is guessed; set lang or voice to choose.',
      schema: { type: 'object', properties: { text: { type: 'string' }, lang: { type: 'string', description: 'vi, en and so on.' }, voice: { type: 'string', description: 'A voice name, like en-US-AvaMultilingualNeural.' }, speed: { type: 'number', description: '1 is normal, 0.25 to 4.' }, path: { type: 'string', description: 'A file in the project to save to.' } }, required: ['text'], additionalProperties: false },
    },
    show: true,
    askKey: () => 'speak',
    run: (input, ctx) => runSpeak(input, ctx, api.env),
  });
  api.registerTool({
    spec: {
      name: 'transcribe',
      description: 'Turn speech in a sound or video file into text. Give a project path or a media id. srt gives timings.',
      schema: { type: 'object', properties: { path: { type: 'string', description: 'A file in the project.' }, media: { type: 'string', description: 'A media id, like one the user attached.' }, lang: { type: 'string', description: 'vi, en and so on. Guessed if left out.' }, srt: { type: 'boolean', description: 'Subtitle lines with times.' } }, additionalProperties: false },
    },
    askKey: () => 'transcribe',
    run: (input, ctx) => runTranscribe(input, ctx, api.env),
  });
}
