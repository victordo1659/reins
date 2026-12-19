import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { KIND_ALIASES, upgradeManifest } from '../src/mods/aliases.js';
import { registerKind } from '../src/mods/kinds.js';
import { loadMods, parseManifest } from '../src/mods/loader.js';
import type { LoadOptions } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

let h: ReturnType<typeof tempHome>;
let bundledDir: string;
beforeEach(() => {
  h = tempHome();
  bundledDir = path.join(h.home, 'bundled');
  fs.mkdirSync(bundledDir);
});
afterEach(() => h.cleanup());
const load = (o: Partial<LoadOptions> = {}) =>
  loadMods({ bundledDir, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => false, env: {}, ...o });

const dead = () => false;
const up = (raw: Record<string, unknown>) => upgradeManifest(raw, dead);
const base = { reins: 1, id: 'x', version: '1', label: 'X' };

describe('upgradeManifest', () => {
  const rows: [string, string, Record<string, unknown>, Record<string, unknown>][] = [
    ['condition', 'test', { provides: { conditions: ['a'] } }, { provides: { conditions: ['a'] } }],
    ['check', 'test', { detect: {} }, { detect: {} }],
    ['block', 'step', { provides: { kinds: ['a'] } }, { provides: { steps: ['a'] } }],
    ['card', 'step', { provides: { cards: ['a'] } }, { provides: { cards: ['a'] } }],
    ['protocol', 'provider', { main: 'i.mjs' }, { main: 'i.mjs' }],
    ['skill-source', 'skills', { paths: ['p'] }, { paths: ['p'] }],
    ['agent-style', 'skills', { style: 's' }, { style: 's' }],
    ['vibe', 'skills', { phrases: ['p'] }, { phrases: ['p'] }],
    ['guidance', 'skills', { part: 'p', protocol: 'q', text: 't' }, { guidance: { part: 'p', protocol: 'q' }, text: 't' }],
    ['mcp-source', 'mcp-server', { paths: ['p'] }, { paths: ['p'] }],
  ];

  it('has the 10 rows', () => expect(KIND_ALIASES.size).toBe(10));

  it.each(rows)('%s -> %s', (old, now, extra, want) => {
    const input = { ...base, kind: old, ...extra };
    const copy = structuredClone(input);
    const got = up(input) as { raw: Record<string, unknown>; from?: string };
    expect(input).toEqual(copy);
    expect(got.from).toBe(old);
    expect(got.raw).toEqual({ ...base, kind: now, ...want });
  });

  it('keeps key order', () => {
    const got = up({ reins: 1, kind: 'block', id: 'x', provides: { a: 1, kinds: [], z: 2 }, label: 'X' }).raw;
    expect(Object.keys(got)).toEqual(['reins', 'kind', 'id', 'provides', 'label']);
    expect(Object.keys(got.provides as object)).toEqual(['a', 'steps', 'z']);
    const g = up({ kind: 'guidance', part: 'p', id: 'x', protocol: 'q', label: 'X' }).raw;
    expect(Object.keys(g)).toEqual(['kind', 'guidance', 'id', 'label']);
  });

  it('a guidance with neither key gets an empty guidance', () => {
    expect(up({ ...base, kind: 'guidance' }).raw.guidance).toEqual({});
  });

  it('skips with words', () => {
    expect(up({ ...base, kind: 'block', provides: { kinds: [], steps: [] } })).toMatchObject({ skip: expect.stringMatching(/provides\.kinds.*provides\.steps/) });
    expect(up({ ...base, kind: 'guidance', part: 'p', guidance: {} })).toMatchObject({ skip: expect.stringMatching(/`guidance` field/) });
  });

  it('leaves what is not an old name as is', () => {
    for (const kind of ['tool', 42, undefined, null, ['block']]) {
      const raw = { ...base, kind };
      const got = up(raw);
      expect(got.raw).toBe(raw);
      expect('from' in got).toBe(false);
    }
  });

  it('leaves an old kind that is still registered', () => {
    const raw = { ...base, kind: 'block' };
    expect(upgradeManifest(raw, () => true).raw).toBe(raw);
  });

  it('on the real registry block and card are gone, so an old block is upgraded', () => {
    const raw = { ...base, kind: 'block', provides: { kinds: [] } };
    expect(upgradeManifest(raw)).toEqual({ raw: { ...base, kind: 'step', provides: { steps: [] } }, from: 'block' });
  });
});

describe('through the loader', () => {
  const toy = (id: string, extra: object = {}) => registerKind({ id, group: 'reins', label: id, validate: () => [], activate: (m, host) => host.registry.register(id, m.id, m), ...extra });
  let offs: (() => void)[] = [];
  afterEach(() => {
    for (const off of offs) off();
    offs = [];
    KIND_ALIASES.delete('toy-old');
  });

  it('an old kind loads as the new one, and a code mod stays trusted under its old hash', async () => {
    offs.push(toy('toy-new'));
    KIND_ALIASES.set('toy-old', { kind: 'toy-new' });
    h.writeMod('plain', { ...base, id: 'plain', kind: 'toy-old' });
    h.writeMod('coded', { ...base, id: 'coded', kind: 'toy-old', main: 'index.mjs' }, { 'index.mjs': 'export default function activate() {}\n' });
    const hash = (await load()).mods.find((m) => m.id === 'coded')!.hash!;
    const { mods, registry } = await load({ trusted: (id, got) => id === 'coded' && got === hash });
    expect(registry.has('toy-new', 'plain')).toBe(true);
    expect(mods.find((m) => m.id === 'plain')).toMatchObject({ kind: 'toy-new', problems: [] });
    expect(mods.find((m) => m.id === 'coded')).toMatchObject({ kind: 'toy-new', trusted: true, problems: [] });
  });

  it('parseManifest can skip the upgrade', () => {
    KIND_ALIASES.set('toy-old', { kind: 'toy-new' });
    const buf = Buffer.from(JSON.stringify({ ...base, kind: 'toy-old' }));
    expect((parseManifest(buf, 'f') as { raw: { kind: string } }).raw.kind).toBe('toy-new');
    expect((parseManifest(buf, 'f', { upgrade: false }) as { raw: { kind: string } }).raw.kind).toBe('toy-old');
  });

  it('a skip is the problem line of the folder', async () => {
    offs.push(toy('toy-new'));
    KIND_ALIASES.set('toy-old', { kind: 'toy-new', provides: { a: 'b' } });
    h.writeMod('both', { ...base, id: 'both', kind: 'toy-old', provides: { a: 1, b: 2 } });
    const { mods } = await load();
    expect(mods.find((m) => m.id === 'both')?.problems.join(' ')).toMatch(/provides\.a.*provides\.b/);
  });

  it('rank orders mods inside a kind', async () => {
    const order: string[] = [];
    offs.push(toy('toy-rank', {
      rank: (raw: Record<string, unknown>) => (raw.first ? 0 : 1),
      activate: (m: { id: string }) => { order.push(m.id); return undefined; },
    }));
    h.writeMod('a', { ...base, id: 'a', kind: 'toy-rank' });
    h.writeMod('b', { ...base, id: 'b', kind: 'toy-rank', first: true });
    await load();
    expect(order).toEqual(['b', 'a']);
  });
});
