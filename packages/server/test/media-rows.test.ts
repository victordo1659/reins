import { describe, expect, it } from 'vitest';
import { BUNDLED_MODS } from '../src/engines.js';
import { loadMods } from '../src/mods/loader.js';
import { tempHome } from './mods-harness.js';
import { mediaRowOf, onPath, readyRows, rowsOf, type MediaRow } from '../src/mods/media/rows.js';
import type { LoadedMod } from '../src/mods/types.js';

const row = (id: string, o: Partial<MediaRow>): MediaRow => ({ id, label: id, does: 'image', order: 100, format: 'http', description: 'x', ...o });
const env = (o: { keys?: Record<string, string>; on?: string[]; progs?: string[]; order?: string[] } = {}) => ({
  key: (_r: MediaRow, n: string) => o.keys?.[n],
  providerOn: (id: string) => (o.on ?? []).includes(id),
  which: (p: string) => (o.progs ?? []).includes(p),
  ...(o.order ? { order: o.order } : {}),
});
const mod = (id: string, manifest: Record<string, unknown>, over: Partial<LoadedMod> = {}): LoadedMod => ({ id, kind: 'media', enabled: true, problems: [], manifest, ...over }) as LoadedMod;

describe('mediaRowOf', () => {
  it('reads a manifest as a row and refuses other shapes', () => {
    const r = mediaRowOf('a', { does: 'speech', format: 'command', label: 'A', order: 7, program: 'edge-tts', args: ['x'], output: 'file', price: { call: 1 } });
    expect(r).toMatchObject({ id: 'a', does: 'speech', format: 'command', label: 'A', order: 7, program: 'edge-tts', price: { call: 1 } });
    expect(mediaRowOf('b', { does: 'video', format: 'http' })).toBeUndefined();
    expect(mediaRowOf('b', { does: 'image', format: 'ftp' })).toBeUndefined();
  });
  it('rowsOf keeps enabled, problem-free rows of the job', () => {
    const rows = rowsOf([
      mod('i', { does: 'image', format: 'native', provider: 'p' }),
      mod('s', { does: 'speech', format: 'http' }),
      mod('off', { does: 'image', format: 'native', provider: 'p' }, { enabled: false }),
      mod('bad', { does: 'image', format: 'native', provider: 'p' }, { problems: ['x'] as never }),
      mod('other', { does: 'image', format: 'native', provider: 'p' }, { kind: 'search' }),
    ], 'image');
    expect(rows.map((r) => r.id)).toEqual(['i']);
  });
});

describe('the media mod folder', () => {
  it('is listed by the loader with no problem, and every bundled row reads as a row', async () => {
    const h = tempHome();
    try {
      const { mods } = await loadMods({ bundledDir: BUNDLED_MODS, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
      const m = mods.find((x) => x.id === 'media');
      expect(m).toMatchObject({ kind: 'tool', problems: [], enabled: true });
      expect((m!.manifest as { provides: { tools: string[] } }).provides.tools).toEqual(['make_image', 'speak', 'transcribe']);
      const all = (['image', 'speech', 'transcribe'] as const).flatMap((d) => rowsOf(mods, d));
      expect(all.length).toBe(mods.filter((x) => x.kind === 'media').length);
    } finally { h.cleanup(); }
  });
});

describe('readyRows', () => {
  const http = row('h', { keys: [{ env: 'K' }], order: 20 });
  const native = row('n', { format: 'native', provider: 'chatgpt-sub', order: 10 });
  const cmd = row('c', { format: 'command', program: 'edge-tts', order: 30 });
  it('http needs its key, native its provider on, command its program', () => {
    expect(readyRows([http, native, cmd], env()).map((r) => r.id)).toEqual([]);
    expect(readyRows([http, native, cmd], env({ keys: { K: 'v' }, on: ['chatgpt-sub'], progs: ['edge-tts'] })).map((r) => r.id)).toEqual(['n', 'h', 'c']);
  });
  it('a row with no keys is ready', () => {
    expect(readyRows([row('free', {})], env()).map((r) => r.id)).toEqual(['free']);
  });
  it('a key only in api.env makes a row ready (the key lookup is the caller\'s: saved key, else api.env)', () => {
    const e = { ...env(), key: (_r: MediaRow, n: string) => ({ K: 'from-api-env' })[n] };
    expect(readyRows([http], e)).toHaveLength(1);
  });
  it('media.order ids go first, unknown ids are ignored', () => {
    const e = env({ keys: { K: 'v' }, on: ['chatgpt-sub'], order: ['h', 'nope'] });
    expect(readyRows([http, native], e).map((r) => r.id)).toEqual(['h', 'n']);
  });
});

describe('onPath', () => {
  const dirs = process.platform === 'win32' ? 'C:\\a;C:\\b' : '/a:/b';
  const has = (set: string[]) => (p: string) => set.includes(p.replace(/\\/g, '/'));
  it('finds an .exe or .com, not a .cmd', () => {
    if (process.platform !== 'win32') return;
    expect(onPath('x', { path: dirs, exists: has(['C:/b/x.exe']), cache: new Map() })).toBe(true);
    expect(onPath('y', { path: dirs, exists: has(['C:/b/y.com']), cache: new Map() })).toBe(true);
    expect(onPath('z', { path: dirs, exists: has(['C:/b/z.cmd', 'C:/a/z.bat']), cache: new Map() })).toBe(false);
  });
  it('looks a name up once', () => {
    let calls = 0;
    const cache = new Map<string, boolean>();
    const exists = () => { calls++; return false; };
    onPath('q', { path: dirs, exists, cache });
    const first = calls;
    onPath('q', { path: dirs, exists, cache });
    expect(first).toBeGreaterThan(0);
    expect(calls).toBe(first);
  });
});
