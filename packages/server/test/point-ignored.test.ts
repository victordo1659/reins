// A folder with many ignored files still gets a restore point (real git): Windows takes about 32,000 characters on a command line, the list can be longer.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRestore } from '../src/restore.js';

const git = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-point-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe.skipIf(!git)('a point of a folder with many ignored files', () => {
  it('is made, and holds every ignored path', async () => {
    const dir = tmp();
    const home = tmp();
    fs.writeFileSync(path.join(dir, '.gitignore'), '*.log\n');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
    const logs = Array.from({ length: 1000 }, (_, i) => `${String(i).padStart(4, '0')}-${'x'.repeat(60)}.log`);
    logs.push('# caf\u00e9.log');
    for (const l of logs) fs.writeFileSync(path.join(dir, l), '');
    const r = createRestore({ home, env: () => ({ ...process.env }), settings: () => ({ keepDays: 14, maxFiles: 20000, maxFileMB: 20, waitMs: 30000, skip: [] }) });
    const s = await r.take(dir, 'before');
    expect(s).toMatchObject({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), files: 2 });
    const had = await r.had(dir, (s as { commit: string }).commit);
    expect([...had!].sort()).toEqual([...logs].sort());
  });

  it('is written byte for byte as before, so an older point reads the same', async () => {
    const dir = tmp();
    const home = tmp();
    for (const [f, t] of [['.gitignore', '.env\nvenv/\n'], ['.env', 's'], ['a.txt', 'a']]) fs.writeFileSync(path.join(dir, f!), t!);
    const r = createRestore({ home, env: () => ({ ...process.env }), settings: () => ({ keepDays: 14, maxFiles: 20000, maxFileMB: 20, waitMs: 30000, skip: [] }) });
    const body = async () => {
      const s = await r.take(dir, 'before') as { commit: string; tree: string };
      const shadow = path.join(home, 'restore', fs.readdirSync(path.join(home, 'restore')).find((n) => n.endsWith('.git'))!);
      const raw = (c: string) => { const o = spawnSync('git', [`--git-dir=${shadow}`, 'cat-file', 'commit', c], { encoding: 'utf8', windowsHide: true }).stdout; return o.slice(o.indexOf('\n\n')); };
      return { s, shadow, raw };
    };
    const one = await body();
    const old = (...m: string[]) => spawnSync('git', [`--git-dir=${one.shadow}`, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', one.s.tree, ...m], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    const older = old('-m', 'reins', '-m', '.env');
    expect(one.raw(one.s.commit)).toBe(one.raw(older));
    expect(await r.had(dir, older)).toEqual(['.env']);
    fs.rmSync(path.join(dir, '.env'));
    const none = await body();
    expect(none.raw(none.s.commit)).toBe(one.raw(old('-m', 'reins')));
    expect(await r.had(dir, none.s.commit)).toEqual([]);
  });
});
