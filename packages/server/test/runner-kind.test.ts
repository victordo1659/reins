// S3 T5: a runner is a mod kind. It registers `failed`, `one`, `jobs` (and may add `tests`, `suggests`) under `runner-impl`, keyed by the mod's id.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadMods } from '../src/mods/loader.js';
import { kindIds } from '../src/mods/kinds.js';
import type { LoadedMod, Mods, Runner } from '../src/mods/types.js';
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
const manifest = (id: string, extra: Record<string, unknown> = {}) => ({ reins: 1, id, kind: 'runner', version: '1.0.0', label: id, main: 'index.js', ...extra });
const code = (body: string) => `export default function activate(api) { ${body} }\n`;
const GOOD = "api.registerRunner({ failed: () => [], one: (f) => 'run ' + f, jobs: (fs) => fs.map((file) => ({ file })), suggests: { slow: 1 } });";
const runnerOf = (m: Mods, id: string) => m.registry.get<Runner>('runner-impl', id);

describe('runner mods', () => {
  it('a user mod of kind runner loads after trust and its functions are in the registry', async () => {
    h.writeMod('toy-runner', manifest('toy-runner'), { 'index.js': code(GOOD) });
    const mods = await load();
    expect(find(mods, 'toy-runner').problems).toEqual([]);
    const r = runnerOf(mods, 'toy-runner')!;
    expect(r.one('a.ts')).toBe('run a.ts');
    expect(r.jobs(['a.ts'])).toEqual([{ file: 'a.ts' }]);
    expect(r.failed('')).toEqual([]);
    expect(r.suggests).toEqual({ slow: 1 });
    expect(mods.registry.ids('runner-impl')).toEqual(['toy-runner']);
  });

  it('a runner with no main is refused with words', async () => {
    h.writeMod('toy-runner', manifest('toy-runner', { main: undefined }));
    expect(find(await load(), 'toy-runner').problems).toEqual(['`toy-runner`: a runner mod needs code (`main`).']);
  });

  it('a runner missing a function names it', async () => {
    h.writeMod('toy-runner', manifest('toy-runner'), { 'index.js': code("api.registerRunner({ failed: () => [], one: () => '' });") });
    const mods = await load();
    expect(find(mods, 'toy-runner').problems.join('\n')).toContain('a runner needs `jobs`.');
    expect(mods.registry.has('runner-impl', 'toy-runner')).toBe(false);
  });

  it('registerRunner from a block mod is refused with words', async () => {
    h.writeMod('bad', { reins: 1, id: 'bad', kind: 'block', version: '1.0.0', label: 'bad', main: 'index.js', order: 140, provides: { kinds: ['zz'], ops: ['ZZ'], attrs: [], events: [] }, view: { kind: 'zz', order: 140, colour: 'soft', fields: [], line: ['zz'], card: { label: 'zz', section: 'Flow' } } }, { 'index.js': code(GOOD) });
    const mods = await load();
    expect(find(mods, 'bad').problems).toEqual(['`bad`: `registerRunner` is for runner mods; this is a block mod.']);
    expect(mods.registry.has('runner-impl', 'bad')).toBe(false);
  });

  it('a user copy of a bundled runner covers its own id only', async () => {
    const dir = path.join(h.home, 'bundled', 'alpha');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify(manifest('alpha')));
    fs.writeFileSync(path.join(dir, 'index.js'), code(GOOD));
    h.writeMod('alpha', manifest('alpha', { version: '2.0.0' }), { 'index.js': code(GOOD.replace("'run '", "'copy '")) });
    const mods = await load(true);
    expect(find(mods, 'alpha').problems).toEqual([]);
    expect(runnerOf(mods, 'alpha')!.one('a.ts')).toBe('copy a.ts');
    expect(mods.registry.ids('runner-impl')).toEqual(['alpha']);
  });

  it('a disposed load takes its entry out', async () => {
    h.writeMod('toy-runner', manifest('toy-runner'), { 'index.js': code(GOOD) });
    const mods = await load();
    expect(mods.registry.has('runner-impl', 'toy-runner')).toBe(true);
    mods.dispose();
    expect(mods.registry.has('runner-impl', 'toy-runner')).toBe(false);
  });

  it('the unknown kind words list runner', async () => {
    h.writeMod('acme', manifest('acme', { kind: 'gadget' }));
    expect(find(await load(), 'acme').problems.join('\n')).toContain('runner');
    expect(kindIds()).toContain('runner');
  });
});
