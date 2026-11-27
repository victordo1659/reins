// W22 T3: `reins mods`, in-process through main, against a served home (the same routes the app uses).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { until } from './helpers.js';
import { cleanupAll } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(cleanupAll);

const T = 60_000;

function reins(argv: string[], o: { home: string; cwd: string; stop?: Promise<void> }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said };
}

/** A fresh home with a server running; `run` is one `reins ...` against it. */
async function served() {
  const home = tmpDir();
  let stop!: () => void;
  const serving = reins(['serve'], { home, cwd: tmpDir(), stop: new Promise<void>((r) => { stop = r; }) });
  await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 40_000);
  return {
    home,
    async run(...argv: string[]) {
      const r = reins(argv, { home, cwd: tmpDir() });
      const code = await r.done;
      return { code, out: r.said.out, err: r.said.err };
    },
    async end() { stop(); await serving.done; },
  };
}

describe('reins mods', () => {
  it('lists installed and available mods, one line each, and a word finds lines', async () => {
    const s = await served();
    try {
      const all = await s.run('mods');
      expect(all.code).toBe(0);
      expect(all.out).toMatch(/^phase\s.*installed/m);
      expect(all.out).toMatch(/^ollama\s+provider\s.*available.*openai-chat/m);
      const found = await s.run('mods', 'OLLAMA');
      expect(found.out).toMatch(/^ollama\s/m);
      expect(found.out).not.toMatch(/^phase\s/m);
      expect((await s.run('mods', 'search', 'OLLAMA')).out).toBe(found.out);
    } finally { await s.end(); }
  }, T);

  it('add brings in a catalog id, a repeat says so, remove deletes the folder', async () => {
    const s = await served();
    try {
      const folder = path.join(s.home, '.reins', 'mods', 'ollama');
      const add = await s.run('mods', 'add', 'ollama');
      expect(add).toMatchObject({ code: 0 });
      expect(add.out).toContain('ollama');
      expect(fs.existsSync(folder)).toBe(true);
      const again = await s.run('mods', 'add', 'ollama');
      expect(again.code).toBe(1);
      expect(again.err + again.out).toContain('is already installed.');
      const rm = await s.run('mods', 'remove', 'ollama');
      expect(rm.code).toBe(0);
      expect(fs.existsSync(folder)).toBe(false);
    } finally { await s.end(); }
  }, T);

  it('remove of a required mod exits 1 with the server words; a shipped one is removed and listed as available; doctor says (removed)', async () => {
    const s = await served();
    try {
      const phase = await s.run('mods', 'remove', 'phase');
      expect(phase.code).toBe(1);
      expect(phase.err).toContain('is required: Reins cannot run without it, so it cannot be removed.');
      expect((await s.run('mods', 'remove', 'say')).code).toBe(0);
      expect((await s.run('mods', 'say')).out).toMatch(/^say\s.*available/m);
      expect((await s.run('doctor', '--no-probe')).out).toMatch(/^mod\s+say\s.*\(removed\)/m);
    } finally { await s.end(); }
  }, T);

  it('with no word it needs an id to add or remove', async () => {
    const s = await served();
    try {
      expect((await s.run('mods', 'add')).code).toBe(1);
      expect((await s.run('mods', 'remove')).code).toBe(1);
    } finally { await s.end(); }
  }, T);
});
