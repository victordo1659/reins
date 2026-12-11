import { describe, expect, it } from 'vitest';
import { spawnHeld } from '../src/proc.js';
import type { MediaGet } from '../src/mods/media/http.js';
import { runMedia, KEY_TEXT_WORDS, type MediaEnv } from '../src/mods/media/run.js';
import type { MediaRow } from '../src/mods/media/rows.js';

const http = (id: string, o: Partial<MediaRow> = {}): MediaRow => ({
  id, label: id.toUpperCase(), does: 'speech', order: 10, format: 'http', description: 'x', url: `https://${id}.example.com/v1`, method: 'POST',
  headers: { 'Content-Type': 'application/json' }, body: '{"t":"{text}","v":"{voice}"}', answer: { type: 'bytes' }, ...o,
});
interface Rig { env: MediaEnv; charges: Array<number | undefined>; checks: number; urls: string[]; bodies: string[] }
function rig(rows: MediaRow[], answers: Record<string, { status?: number; body?: string }> = {}, o: Partial<MediaEnv> = {}): Rig {
  const r: Rig = { charges: [], checks: 0, urls: [], bodies: [], env: undefined as never };
  const get: MediaGet = async (url, g) => {
    r.urls.push(url);
    r.bodies.push(String(g.body ?? ''));
    const a = answers[new URL(url).hostname.split('.')[0]!] ?? {};
    return { status: a.status ?? 200, bytes: Buffer.from(a.body ?? 'AUDIO'), cut: false };
  };
  r.env = {
    rows, key: () => 'K', providerOn: () => true, which: () => true, get, spawn: spawnHeld, has: () => false, redact: (s) => s,
    charge: (u) => { r.charges.push(u); }, capCheck: () => { r.checks++; }, backoff: new Map(), now: () => 1000, ...o,
  };
  return r;
}

describe('runMedia', () => {
  it('tries rows in order, passes on a failure and names it', async () => {
    const r = rig([http('b', { order: 20 }), http('a', { order: 10 })], { a: { status: 500, body: 'oops' } });
    const res = await runMedia('speech', { text: 'hi' }, r.env);
    expect(res.row.id).toBe('b');
    expect(res.bytes.toString()).toBe('AUDIO');
    expect(res.failed).toEqual(['A: it answered 500: oops']);
    expect(r.urls.map((u) => new URL(u).hostname)).toEqual(['a.example.com', 'b.example.com']);
  });
  it('fails with every word when all fail, and when none is ready', async () => {
    const r = rig([http('a'), http('b', { order: 20 })], { a: { status: 500 }, b: { status: 502 } });
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.toThrow(/Speaking failed\. A: it answered 500.*; B: it answered 502/);
    await expect(runMedia('image', { prompt: 'x' }, r.env)).rejects.toThrow(/No image row is ready/);
  });
  it('backs a row off 10 minutes after a 429, then tries it again', async () => {
    const r = rig([http('a'), http('b', { order: 20 })], { a: { status: 429, body: 'rate limit' } });
    await runMedia('speech', { text: 'hi' }, r.env);
    r.urls.length = 0;
    const res = await runMedia('speech', { text: 'hi' }, r.env);
    expect(r.urls.map((u) => new URL(u).hostname)).toEqual(['b.example.com']);
    expect(res.failed[0]).toMatch(/A: skipped for a while/);
    r.env.now = () => 1000 + 10 * 60_000 + 1;
    r.urls.length = 0;
    await runMedia('speech', { text: 'hi' }, r.env);
    expect(r.urls[0]).toContain('a.example.com');
  });
  it('a plain 500 does not back a http row off', async () => {
    const r = rig([http('a'), http('b', { order: 20 })], { a: { status: 500 } });
    await runMedia('speech', { text: 'hi' }, r.env);
    r.urls.length = 0;
    await runMedia('speech', { text: 'hi' }, r.env);
    expect(r.urls[0]).toContain('a.example.com');
  });
  it('a failed command row is not backed off: bad input must not turn a local row off for 10 minutes', async () => {
    const cmd: MediaRow = { id: 'c', label: 'C', does: 'speech', order: 1, format: 'command', description: 'x', program: process.execPath, args: ['-e', 'process.exit(3)'], output: 'stdout' };
    const r = rig([cmd, http('b', { order: 20 })]);
    const first = await runMedia('speech', { text: 'hi' }, r.env);
    expect(first.row.id).toBe('b');
    expect(first.failed[0]).toMatch(/^C: .*failed \(3\)/);
    expect((await runMedia('speech', { text: 'hi' }, r.env)).failed[0]).toMatch(/^C: .*failed \(3\)/);
    expect(r.env.backoff!.has('c')).toBe(false);
  });
  it('a voice that starts with a dash is refused before any row runs, from a call or a saved setting', async () => {
    const cmd: MediaRow = { id: 'c', label: 'C', does: 'speech', order: 1, format: 'command', description: 'x', program: process.execPath, args: ['-e', 'process.stdout.write("A")', '--', '--voice', '{voice}'], output: 'stdout' };
    const r = rig([cmd]);
    await expect(runMedia('speech', { text: 'hi', voice: '--help' }, r.env)).rejects.toThrow(/cannot start with a dash/);
    r.env.rowSettings = { c: { voice: '-h' } };
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.toThrow(/cannot start with a dash/);
    r.env.rowSettings = { c: { voice: 'vi-VN-HoaiMyNeural' } };
    expect((await runMedia('speech', { text: 'hi' }, r.env)).bytes.toString()).toBe('A');
  });
  it('a native row that answers 400 backs off', async () => {
    const native: MediaRow = { id: 'n', label: 'N', does: 'image', order: 1, format: 'native', description: 'x', provider: 'p' };
    const img = http('b', { does: 'image', order: 20, body: '{"p":"{prompt}"}' });
    let asked = 0;
    const r = rig([native, img], {}, { native: async () => { asked++; throw new Error('it answered 400'); } });
    await runMedia('image', { prompt: 'x' }, r.env);
    await runMedia('image', { prompt: 'x' }, r.env);
    expect(asked).toBe(1);
  });
  it('capCheck runs before a priced row only, and the charge is the price', async () => {
    const free = rig([http('a')]);
    await runMedia('speech', { text: 'hi' }, free.env);
    expect(free.checks).toBe(0);
    const paid = rig([http('a', { price: { call: 0.04 } })]);
    await runMedia('speech', { text: 'hi' }, paid.env);
    expect(paid.checks).toBe(1);
    expect(paid.charges).toEqual([0.04]);
  });
  it('a capCheck that throws stops the call before it is sent', async () => {
    const r = rig([http('a', { price: { call: 1 } })], {}, { capCheck: () => { throw new Error('The chat cap is spent.'); } });
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.toThrow(/cap is spent/);
    expect(r.urls).toEqual([]);
  });
  it('charges per 1000 chars and per minute from the size at 128 kbps', async () => {
    const chars = rig([http('a', { price: { perKChars: 0.015 } })]);
    await runMedia('speech', { text: 'x'.repeat(2000) }, chars.env);
    expect(chars.charges[0]).toBeCloseTo(0.03);
    const mins = rig([http('a', { does: 'transcribe', price: { perMinute: 0.006 } })], { a: { body: 'text' } });
    await runMedia('transcribe', { input: { path: 'p', name: 'n.mp3', mime: 'audio/mpeg', bytes: Buffer.alloc(16_000 * 60 * 2) } }, mins.env);
    expect(mins.charges[0]).toBeCloseTo(0.012);
  });
  it('no price is an unknown cost; a native row is never charged; a free command row is 0 (not charged)', async () => {
    const unknown = rig([http('a')]);
    await runMedia('speech', { text: 'hi' }, unknown.env);
    expect(unknown.charges).toEqual([undefined]);
    const native: MediaRow = { id: 'n', label: 'N', does: 'image', order: 1, format: 'native', description: 'x', provider: 'p', price: { call: 0.5 } };
    const n = rig([native], {}, { native: async () => Buffer.from('IMG') });
    await runMedia('image', { prompt: 'x' }, n.env);
    expect(n.charges).toEqual([]);
    expect(n.checks).toBe(0);
    const cmd: MediaRow = { id: 'c', label: 'C', does: 'speech', order: 1, format: 'command', description: 'x', program: process.execPath, args: ['-e', "process.stdout.write('A')"], output: 'stdout' };
    const c = rig([cmd]);
    await runMedia('speech', { text: 'hi' }, c.env);
    expect(c.charges).toEqual([]);
  });
  it('nothing is charged when the row fails', async () => {
    const r = rig([http('a', { price: { call: 1 } })], { a: { status: 500 } });
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.toThrow();
    expect(r.charges).toEqual([]);
  });
  it('an edit skips rows without `edit` and says so; a row with `edit` runs', async () => {
    const plain = http('a', { does: 'image', body: '{"p":"{prompt}"}' });
    const ed = http('b', { does: 'image', order: 20, body: '{"p":"{prompt}"}', edit: { body: '{"p":"{prompt}","i":[{images}]}', imageItem: '"{b64}"' } });
    const r = rig([plain, ed]);
    const res = await runMedia('image', { prompt: 'blue', images: [{ mime: 'image/png', bytes: Buffer.from('x') }] }, r.env);
    expect(res.row.id).toBe('b');
    expect(res.failed).toEqual(['no edit on A']);
    expect(r.urls).toHaveLength(1);
  });
  it('a job text that holds a saved key is refused before anything is sent', async () => {
    const r = rig([http('a')], {}, { has: (s) => s.includes('sk-secret') });
    await expect(runMedia('speech', { text: 'say sk-secret' }, r.env)).rejects.toThrow(KEY_TEXT_WORDS);
    expect(r.urls).toEqual([]);
  });
  it('a key in an error body is redacted from the words', async () => {
    const r = rig([http('a')], { a: { status: 401, body: 'bad key sk-secret' } }, { redact: (s) => s.replaceAll('sk-secret', '[key]') });
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.toThrow(/bad key \[key\]/);
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.not.toThrow(/sk-secret/);
  });
  it('the key comes from env.key, not from the process env', async () => {
    const r = rig([http('a', { keys: [{ env: 'OPENAI_API_KEY' }], headers: { 'Content-Type': 'application/json', Authorization: 'Bearer {key}' } })], {}, { key: (_r, n) => (n === 'OPENAI_API_KEY' ? 'from-store' : undefined), childEnv: { OPENAI_API_KEY: 'from-child-env' } });
    const seen: string[] = [];
    const get = r.env.get;
    r.env.get = (u, o) => { seen.push(o.headers!.Authorization!); return get(u, o); };
    await runMedia('speech', { text: 'hi' }, r.env);
    expect(seen).toEqual(['Bearer from-store']);
  });
  it('voice: the call, then settings by language, row by language, settings, row', async () => {
    const row = http('a', { defaults: { voice: 'row-any', 'voice.vi': 'row-vi' } });
    const say = async (job: Parameters<typeof runMedia>[1], rowSettings?: MediaEnv['rowSettings']) => {
      const r = rig([row], {}, rowSettings ? { rowSettings } : {});
      await runMedia('speech', job, r.env);
      return JSON.parse(r.bodies[0]!).v as string;
    };
    expect(await say({ text: 'x', lang: 'vi', voice: 'call' }, { a: { 'voice.vi': 'set-vi' } })).toBe('call');
    expect(await say({ text: 'x', lang: 'vi' }, { a: { 'voice.vi': 'set-vi', voice: 'set-any' } })).toBe('set-vi');
    expect(await say({ text: 'x', lang: 'vi' }, { a: { voice: 'set-any' } })).toBe('row-vi');
    expect(await say({ text: 'x', lang: 'en' }, { a: { voice: 'set-any' } })).toBe('set-any');
    expect(await say({ text: 'x', lang: 'en' })).toBe('row-any');
  });
  it('speed becomes {percent} as one signed item: --rate=-10%', async () => {
    const cmd: MediaRow = { id: 'c', label: 'C', does: 'speech', order: 1, format: 'command', description: 'x', program: process.execPath, args: ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', '--', '--rate={percent}', '{speed}'], output: 'stdout' };
    const run = async (job: { speed?: number }, env: Partial<MediaEnv> = {}) => JSON.parse((await runMedia('speech', { text: 'x', ...job }, rig([cmd], {}, env).env)).bytes.toString());
    expect(await run({ speed: 0.9 })).toEqual(['--rate=-10%', '0.9']);
    expect(await run({ speed: 1.25 })).toEqual(['--rate=+25%', '1.25']);
    expect(await run({}, { speed: 1 })).toEqual(['--rate=+0%', '1']);
  });
  it('size names come from the row settings, then the row defaults', async () => {
    const row = http('a', { does: 'image', body: '{"s":"{size}","m":"{model}"}', defaults: { 'size.square': '1024x1024', 'size.landscape': '1536x1024', model: 'm-def' } });
    const r = rig([row], {}, { rowSettings: { a: { 'size.landscape': '1792x1024' } } });
    await runMedia('image', { prompt: 'x', size: 'square' }, r.env);
    await runMedia('image', { prompt: 'x', size: 'landscape' }, r.env);
    expect(r.bodies.map((b) => JSON.parse(b))).toEqual([{ s: '1024x1024', m: 'm-def' }, { s: '1792x1024', m: 'm-def' }]);
  });
  it('Stop ends the run and never goes on to the next row', async () => {
    const ac = new AbortController();
    const r = rig([http('a'), http('b', { order: 20 })], {}, { signal: ac.signal, get: async () => { ac.abort(); throw new Error('Stopped.'); } });
    await expect(runMedia('speech', { text: 'hi' }, r.env)).rejects.toThrow('Stopped.');
  });
});
