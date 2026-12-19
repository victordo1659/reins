// W43 T5: `reins mods migrate` rewrites old mod.json files in place, with a backup, and keeps trust only where it was.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { modTrusted, setTrust, type ModEnv } from '../src/mods/actions.js';
import { hashFiles, loadMods, readFolder } from '../src/mods/loader.js';
import { migrateMods } from '../src/mods/migrate.js';
import { cleanupAll } from './cli-fake.js';
import { until } from './helpers.js';
import { tmpDir } from './http-helpers.js';
import { tempHome } from './mods-harness.js';

let h: ReturnType<typeof tempHome>;
let bundledDir: string;
beforeEach(() => {
  h = tempHome();
  bundledDir = path.join(h.home, 'bundled');
  fs.mkdirSync(bundledDir);
});
afterEach(async () => { h.cleanup(); await cleanupAll(); });

const env = (): ModEnv => ({ home: h.home, mods: { reload: async () => [] } }) as unknown as ModEnv;
const load = () => loadMods({ bundledDir, userDir: h.modsDir, home: h.home, disabled: new Set(), trusted: (id, hash) => modTrusted(h.home, id, hash), env: {} });
const hashOf = (id: string) => hashFiles(readFolder(path.join(h.modsDir, id), id));
const fileOf = (id: string) => path.join(h.modsDir, id, 'mod.json');
const base = { reins: 1, version: '1.0.0', label: 'X' };
const CODE = { 'index.mjs': 'export default function activate() {}\n' };
const wire = (id: string) => h.writeMod(id, { ...base, id, kind: 'protocol', main: 'index.mjs' }, CODE);
const lines = async () => ((await migrateMods(env())).body as { lines: string[] }).lines;
const backups = () => { try { return fs.readdirSync(path.join(h.home, 'mods-backup')); } catch { return []; } };

describe('migrateMods', () => {
  it('a trusted old wire is rewritten and stays trusted', async () => {
    wire('w');
    const old = fs.readFileSync(fileOf('w'));
    setTrust(h.home, 'w', hashOf('w'));
    const out = await lines();
    expect(out[0]).toBe('w: protocol -> provider, trust kept');
    expect(JSON.parse(fs.readFileSync(fileOf('w'), 'utf8')).kind).toBe('provider');
    expect(modTrusted(h.home, 'w', hashOf('w'))).toBe(true);
    const { mods } = await load();
    expect(mods.find((m) => m.id === 'w')).toMatchObject({ kind: 'provider', trusted: true, problems: [] });
    const [stamp] = backups();
    expect(fs.readFileSync(path.join(h.home, 'mods-backup', stamp!, 'w', 'mod.json')).equals(old)).toBe(true);
    expect(fs.readdirSync(path.join(h.modsDir, 'w')).sort()).toEqual(['index.mjs', 'mod.json']);
    expect(out.at(-1)).toBe(`1 rewritten, 0 skipped. The old files are in ~/.reins/mods-backup/${stamp}.`);
  });

  it('a trusted old block code mod becomes a step with provides.steps, and stays trusted', async () => {
    const old = { ...base, id: 'blk', kind: 'block', main: 'index.mjs', order: 150, provides: { kinds: ['ping'] }, view: { kind: 'ping', fields: [], line: ['ping'] } };
    h.writeMod('blk', old, { 'index.mjs': 'export default function activate(api) { api.registerBlock({ kind: "ping", attrs: [], ops: {}, count: {}, print: {} }); }\n' });
    setTrust(h.home, 'blk', hashOf('blk'));
    expect((await lines())[0]).toBe('blk: block -> step, trust kept');
    const now = JSON.parse(fs.readFileSync(fileOf('blk'), 'utf8'));
    expect(now.kind).toBe('step');
    expect(now.provides).toEqual({ steps: ['ping'] });
    expect(modTrusted(h.home, 'blk', hashOf('blk'))).toBe(true);
    expect((await load()).mods.find((m) => m.id === 'blk')).toMatchObject({ kind: 'step', trusted: true, problems: [] });
  });

  it('a wire that was never trusted is rewritten and still needs trust', async () => {
    wire('w');
    expect((await lines())[0]).toBe('w: protocol -> provider');
    expect(modTrusted(h.home, 'w', hashOf('w'))).toBe(false);
    const { mods } = await load();
    expect(mods.find((m) => m.id === 'w')).toMatchObject({ kind: 'provider', trusted: false });
  });

  it('a data mod is rewritten and gets no trust entry', async () => {
    h.writeMod('v', { ...base, id: 'v', kind: 'vibe', order: 1, phrases: { thinking: ['a'] } });
    expect((await lines())[0]).toBe('v: vibe -> skills');
    expect(fs.existsSync(path.join(h.home, 'mod-trust.json'))).toBe(false);
    expect((await load()).mods.find((m) => m.id === 'v')).toMatchObject({ kind: 'skills', problems: [] });
  });

  it('skips with words and leaves the file alone: bad JSON, a guidance field, a link', async () => {
    h.writeMod('bad', { ...base, id: 'bad', kind: 'vibe' });
    fs.writeFileSync(fileOf('bad'), '{ nope');
    h.writeMod('g', { ...base, id: 'g', kind: 'guidance', part: 'p', guidance: {} });
    const target = h.writeMod('real', { ...base, id: 'real', kind: 'vibe' });
    fs.symlinkSync(target, path.join(h.modsDir, 'lnk'), 'junction');
    const before = ['bad', 'g', 'real'].map((id) => fs.readFileSync(fileOf(id), 'utf8'));
    const out = await lines();
    expect(out.find((l) => l.startsWith('bad:'))).toMatch(/^bad: skipped, .*not valid JSON/);
    expect(out.find((l) => l.startsWith('g:'))).toMatch(/^g: skipped, .*`guidance` field/);
    expect(out.find((l) => l.startsWith('lnk:'))).toMatch(/^lnk: skipped, /);
    expect(out.at(-1)).toMatch(/^1 rewritten, 3 skipped\./);
    expect(fs.readFileSync(fileOf('bad'), 'utf8')).toBe(before[0]);
    expect(fs.readFileSync(fileOf('g'), 'utf8')).toBe(before[1]);
  });

  it('a second run says nothing to change and writes no backup', async () => {
    h.writeMod('v', { ...base, id: 'v', kind: 'vibe', order: 1 });
    await lines();
    const first = backups();
    expect(first).toHaveLength(1);
    expect(await lines()).toEqual(['Nothing to change.']);
    expect(backups()).toEqual(first);
  });

  it('a home with no mods says nothing to change', async () => {
    fs.rmSync(h.modsDir, { recursive: true });
    expect(await lines()).toEqual(['Nothing to change.']);
    expect(backups()).toEqual([]);
  });
});

describe('reins mods migrate', () => {
  function reins(argv: string[], o: { home: string; cwd: string; stop?: Promise<void> }) {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const said = { out: '', err: '' };
    stdout.on('data', (d) => (said.out += d));
    stderr.on('data', (d) => (said.err += d));
    const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
    return { done, said };
  }

  it('prints one line per mod and exits 1 when one was skipped', async () => {
    const home = tmpDir();
    const mods = path.join(home, '.reins', 'mods');
    fs.mkdirSync(path.join(mods, 'v'), { recursive: true });
    fs.mkdirSync(path.join(mods, 'bad'), { recursive: true });
    fs.writeFileSync(path.join(mods, 'v', 'mod.json'), JSON.stringify({ ...base, id: 'v', kind: 'vibe', order: 1 }));
    fs.writeFileSync(path.join(mods, 'bad', 'mod.json'), '{ nope');
    let stop!: () => void;
    const serving = reins(['serve'], { home, cwd: tmpDir(), stop: new Promise<void>((r) => { stop = r; }) });
    try {
      await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 40_000);
      const r = reins(['mods', 'migrate'], { home, cwd: tmpDir() });
      const code = await r.done;
      expect(r.said.out).toMatch(/^v: vibe -> skills$/m);
      expect(r.said.out + r.said.err).toMatch(/^bad: skipped, /m);
      expect(code).toBe(1);
      const again = reins(['mods', 'migrate'], { home, cwd: tmpDir() });
      expect(await again.done).toBe(1); // bad is still skipped
    } finally { stop(); await serving.done; }
  }, 60_000);
});
