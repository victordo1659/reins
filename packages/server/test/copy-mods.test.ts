// W5 A4: the build step copies every non-.ts file of a mod folder, drops mods that are gone, and still counts mod.json files.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../copy-mods.mjs', import.meta.url));
const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const root = () => {
  const r = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-copy-')));
  tmps.push(r);
  fs.copyFileSync(SCRIPT, path.join(r, 'copy-mods.mjs'));
  const m = path.join(r, 'src', 'mods');
  put(path.join(m, 'a', 'mod.json'), '{}');
  put(path.join(m, 'a', 'x.reins.md'), 'x');
  put(path.join(m, 'a', 'y.json'), '{"y":1}');
  put(path.join(m, 'a', 'z.ts'), 'export {};');
  put(path.join(m, 'README.md'), 'guide');
  return r;
};
const run = (r: string) => spawnSync(process.execPath, [path.join(r, 'copy-mods.mjs')], { encoding: 'utf8' });

describe('copy-mods.mjs', () => {
  it('copies mod.json and every other file that is not .ts, and drops a mod that is gone', () => {
    const r = root();
    put(path.join(r, 'dist', 'mods', 'gone', 'mod.json'), '{}');
    put(path.join(r, 'dist', 'mods', 'gone', 'old.reins.md'), 'old');
    const res = run(r);
    expect(res.status, res.stderr).toBe(0);
    const a = path.join(r, 'dist', 'mods', 'a');
    expect(fs.readdirSync(a).sort()).toEqual(['mod.json', 'x.reins.md', 'y.json']);
    expect(fs.readFileSync(path.join(a, 'y.json'), 'utf8')).toBe('{"y":1}');
    expect(fs.existsSync(path.join(r, 'dist', 'mods', 'gone'))).toBe(false);
    expect(fs.readFileSync(path.join(r, 'dist', 'mods', 'README.md'), 'utf8')).toBe('guide');
  });

  it('a nested folder of a mod keeps its shape', () => {
    const r = root();
    put(path.join(r, 'src', 'mods', 'a', 'sub', 'deep.json'), '1');
    expect(run(r).status).toBe(0);
    expect(fs.readFileSync(path.join(r, 'dist', 'mods', 'a', 'sub', 'deep.json'), 'utf8')).toBe('1');
  });
});
