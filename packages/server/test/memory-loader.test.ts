// W3 B1: a memory backend is a mod kind. It registers a factory under `memory-impl`, keyed by the mod's id.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import { CODE_PROMPT, importPreview, MEMORY_LINE, type ModEnv } from '../src/mods/actions.js';
import { loadMods } from '../src/mods/loader.js';
import { spawnNode } from '../src/proc.js';
import type { LoadedMod, MemoryFactory, Mods } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

let h: ReturnType<typeof tempHome>;
const loaded: Mods[] = [];
beforeEach(() => { h = tempHome(); });
afterEach(() => {
  for (const m of loaded.splice(0).reverse()) m.dispose();
  h.cleanup();
});

const load = async (bundled = false) => {
  const m = await loadMods({ bundledDir: bundled ? path.join(h.home, 'bundled') : path.join(h.home, 'no-bundled'), userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: () => true, env: {} });
  loaded.push(m);
  return m;
};
const find = (m: Mods, id: string) => m.mods.find((x) => x.id === id) as LoadedMod;
const manifest = (id: string, extra: Record<string, unknown> = {}) => ({ reins: 1, id, kind: 'memory', version: '1.0.0', label: id, main: 'index.js', ...extra });
const code = (body: string) => `export default function activate(api) { ${body} }\n`;
const GOOD = "api.registerMemory(() => ({ id: 'mem-a' }));";
const factoryOf = (m: Mods, id: string) => m.registry.get<MemoryFactory>('memory-impl', id);
const bundledMod = (id: string, js: string) => {
  const dir = path.join(h.home, 'bundled', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify(manifest(id)));
  fs.writeFileSync(path.join(dir, 'index.js'), js);
};

describe('memory mods', () => {
  it('a bundled memory mod loads and its factory is in the registry', async () => {
    bundledMod('mem-a', code(GOOD));
    const mods = await load(true);
    expect(find(mods, 'mem-a').problems).toEqual([]);
    expect(typeof factoryOf(mods, 'mem-a')).toBe('function');
  });

  it('a memory manifest with no main is refused with words', async () => {
    h.writeMod('mem-b', manifest('mem-b', { main: undefined }));
    expect(find(await load(), 'mem-b').problems).toEqual(['`mem-b`: a memory mod needs code (`main`).']);
  });

  it('registerMemory from a block mod is refused with words', async () => {
    h.writeMod('bad', { reins: 1, id: 'bad', kind: 'block', version: '1.0.0', label: 'bad', main: 'index.js', order: 140, provides: { kinds: ['zz'], ops: ['ZZ'], attrs: [], events: [] }, view: { kind: 'zz', order: 140, colour: 'soft', fields: [], line: ['zz'], card: { label: 'zz', section: 'Flow' } } }, { 'index.js': code('api.registerMemory(() => ({}));') });
    const mods = await load();
    expect(find(mods, 'bad').problems).toEqual(['`bad`: `registerMemory` is for memory mods; this is a block mod.']);
    expect(mods.registry.has('memory-impl', 'bad')).toBe(false);
  });

  it('registerMemory with a non-function is refused with words', async () => {
    h.writeMod('mem-c', manifest('mem-c'), { 'index.js': code("api.registerMemory('x');") });
    const mods = await load();
    expect(find(mods, 'mem-c').problems).toEqual(['`mem-c`: registerMemory needs a function.']);
    expect(mods.registry.has('memory-impl', 'mem-c')).toBe(false);
  });

  it('a user copy of a bundled memory mod covers its own id only', async () => {
    bundledMod('mem-a', code(GOOD));
    h.writeMod('mem-a', manifest('mem-a', { version: '2.0.0' }), { 'index.js': code("api.registerMemory(() => ({ id: 'user-copy' }));") });
    const mods = await load(true);
    expect(find(mods, 'mem-a').problems).toEqual([]);
    expect((factoryOf(mods, 'mem-a')!({} as never) as { id: string }).id).toBe('user-copy');
    expect(mods.registry.ids('memory-impl')).toEqual(['mem-a']);
  });
});

describe('the memory code prompt', () => {
  const j = (m: unknown) => JSON.stringify(m, null, 2);
  const file = (m: unknown, js: string) => ({ reinsMod: 1, files: { 'mod.json': j(m), 'index.js': js } });
  async function world() {
    const mods: Mods = await startMods({ dir: h.home, env: {} });
    loaded.push(mods);
    const env: ModEnv = { home: h.home, catalogDir: path.join(h.home, 'no-catalog'), mods, consent: { has: () => false, grant: () => {}, revoke: () => {} } as never, send: async () => new Response(''), env: {}, redact: (t) => t, holdsSecret: () => false };
    return env;
  }
  const prompt = (r: { status: number; body: unknown }) => { expect(r.status, JSON.stringify(r.body)).toBe(200); return (r.body as { summary: { codePrompt?: string } }).summary.codePrompt; };

  it('a memory mod with code gets the code prompt and one more line; a runner mod gets the prompt alone', async () => {
    const env = await world();
    expect(prompt(importPreview(env, file(manifest('mem-p'), code(GOOD))))).toBe(`${CODE_PROMPT} ${MEMORY_LINE}`);
    expect(prompt(importPreview(env, file(manifest('run-p', { kind: 'runner' }), code("api.registerRunner({ failed: () => [], one: () => '', jobs: () => [] });"))))).toBe(CODE_PROMPT);
  });
});

describe('spawnNode', () => {
  it('runs a script with plain Node: ELECTRON_RUN_AS_NODE is not added', async () => {
    const child = spawnNode(['-e', 'process.stdout.write(process.env.ELECTRON_RUN_AS_NODE ?? "none")'], { cwd: os.tmpdir(), env: { PATH: process.env.PATH } });
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    const code = await new Promise<number | null>((res) => child.on('close', res));
    expect(out).toBe('none');
    expect(code).toBe(0);
  });
});
