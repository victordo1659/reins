// Restore points against the real git (spec 5.1, 5.4; plan section 7 traps T1 to T12).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRestore, gitVersionOk } from '../src/restore.js';
import type { PointFile, Snap } from '../src/safety-types.js';
import type { RestoreSettings } from '../src/settings.js';

const git = spawnSync('git', ['--version']).status === 0;
if (!git && process.env.REINS_REQUIRE_REAL === '1') throw new Error('git is required');

const tmps: string[] = [];
const tmp = (p = 'reins-rs-') => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  tmps.push(d);
  return d;
};
afterEach(() => {
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const put = (dir: string, rel: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), data);
};
const mk = (files: Record<string, string | Buffer>) => {
  const d = tmp();
  for (const [rel, data] of Object.entries(files)) put(d, rel, data);
  return d;
};
/** Every file under `dir` (not `.git`) with its bytes. */
function bytes(dir: string, rel = ''): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.name === '.git') continue;
    if (e.isDirectory()) Object.assign(out, bytes(dir, r));
    else out[r] = fs.readFileSync(path.join(dir, r));
  }
  return out;
}
function ok<T extends object>(x: T | { why: string }): T {
  if ('why' in x) throw new Error(`unexpected why: ${x.why}`);
  return x as T;
}
const sys = (dir: string, ...args: string[]) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'maintenance.auto=false', ...args], { cwd: dir, encoding: 'utf8' }); // no background upkeep: its lock file comes and goes
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const names = (p: string, rel = ''): string[] =>
  fs.readdirSync(path.join(p, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? names(p, rel ? `${rel}/${e.name}` : e.name) : [rel ? `${rel}/${e.name}` : e.name]));

function svc(o: { settings?: Partial<RestoreSettings>; env?: () => NodeJS.ProcessEnv; git?: string; platform?: NodeJS.Platform } = {}) {
  const home = tmp('reins-home-');
  const s: RestoreSettings = { keepDays: 14, maxFiles: 20000, maxFileMB: 20, waitMs: 30000, skip: ['node_modules/'], ...o.settings };
  const r = createRestore({ home, env: o.env ?? (() => ({ ...process.env })), settings: () => s, git: o.git, platform: o.platform });
  const shadow = () => {
    const d = path.join(home, 'restore');
    const f = fs.readdirSync(d).find((n) => n.endsWith('.git'));
    if (!f) throw new Error('no shadow');
    return path.join(d, f);
  };
  return { home, s, r, shadow };
}
const sorted = (fs_: PointFile[]) => [...fs_].sort((a, b) => a.path.localeCompare(b.path));
const win = process.platform === 'win32';

describe('gitVersionOk', () => {
  it('reads the version words', () => {
    expect(gitVersionOk('git version 2.25.1')).toBe(false);
    expect(gitVersionOk('git version 2.26.0')).toBe(true);
    expect(gitVersionOk('git version 2.53.0.windows.3')).toBe(true);
    expect(gitVersionOk('git version 3.0.0')).toBe(true);
    expect(gitVersionOk('nonsense')).toBe(false);
  });
});

describe.skipIf(!git)('restore points (real git)', () => {
  it('1: a folder with no git gets a Snap and never a .git', async () => {
    const dir = mk({ 'a.txt': 'a', 'b.txt': 'b', 'sub/c.txt': 'c' });
    const { r } = svc();
    const t0 = Date.now();
    const s = ok(await r.take(dir, 'before'));
    expect(s.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(s.tree).toMatch(/^[0-9a-f]{40}$/);
    expect(s.files).toBe(3);
    expect(s.at).toBeGreaterThanOrEqual(t0);
    expect(s.at).toBeLessThanOrEqual(Date.now());
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);
  });

  it('2: a git folder is left exactly as it was', async () => {
    const dir = mk({ 'a.txt': 'a' });
    sys(dir, 'init', '-q');
    sys(dir, 'add', '-A');
    sys(dir, 'commit', '-q', '-m', 'one');
    put(dir, 'new.txt', 'n');
    sys(dir, 'status', '--porcelain');
    const snapshot = () => ({ listing: names(path.join(dir, '.git')).sort(), head: fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8'), status: sys(dir, 'status', '--porcelain'), stash: sys(dir, 'stash', 'list') });
    const was = snapshot();
    const { r } = svc();
    ok(await r.take(dir, 'before'));
    expect(snapshot()).toEqual(was);
    expect(was.status).toContain('new.txt');
  });

  it('3: .gitignore and restore.skip are respected', async () => {
    const dir = mk({ '.gitignore': 'dist/\n', 'src.txt': 'one', 'dist/x': 'one', 'node_modules/y': 'one' });
    const { r } = svc();
    const a = ok(await r.take(dir, 'before'));
    put(dir, 'src.txt', 'two');
    put(dir, 'dist/x', 'two');
    put(dir, 'node_modules/y', 'two');
    const b = ok(await r.take(dir, 'after'));
    const c = ok(await r.changed(dir, a.commit, b.commit));
    expect(c.files.map((f) => f.path)).toEqual(['src.txt']);
  });

  it('4: changed goes from a to b: edited, added, removed', async () => {
    const dir = mk({ 'a.txt': 'one\n', 'gone.txt': 'bye\n' });
    const { r } = svc();
    const a = ok(await r.take(dir, 'before'));
    put(dir, 'a.txt', 'two\n');
    put(dir, 'new.txt', 'hello\n');
    fs.rmSync(path.join(dir, 'gone.txt'));
    const b = ok(await r.take(dir, 'after'));
    const c = ok(await r.changed(dir, a.commit, b.commit));
    expect(sorted(c.files)).toEqual([
      { path: 'a.txt', add: 1, del: 1, was: 'changed' },
      { path: 'gone.txt', add: 0, del: 1, was: 'removed' },
      { path: 'new.txt', add: 1, del: 0, was: 'added' },
    ]);
    expect(c.truncated).toBeUndefined();
    const back = ok(await r.changed(dir, b.commit, a.commit));
    expect(sorted(back.files).map((f) => `${f.path}:${f.was}`)).toEqual(['a.txt:changed', 'gone.txt:added', 'new.txt:removed']);
  });

  it('5: every snapshot commit is a root commit', async () => {
    const dir = mk({ 'a.txt': 'a' });
    const { r, shadow } = svc();
    ok(await r.take(dir, 'before'));
    put(dir, 'a.txt', 'b');
    const b = ok(await r.take(dir, 'after'));
    const out = sys(dir, `--git-dir=${shadow()}`, 'rev-list', '--parents', '-n1', b.commit).trim();
    expect(out.split(/\s+/)).toEqual([b.commit]);
  });

  it('6: put brings every file back', async () => {
    const dir = mk({ 'a.txt': 'one', 'b.txt': 'two', 'sub/d.txt': 'dee' });
    const original = bytes(dir);
    const { r } = svc();
    const before = ok(await r.take(dir, 'before'));
    await sleep(40);
    put(dir, 'a.txt', 'edited');
    fs.rmSync(path.join(dir, 'b.txt'));
    put(dir, 'c.txt', 'new');
    const after = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, before.commit, after.commit, before.at));
    expect(res.left).toEqual([]);
    expect(bytes(dir)).toEqual(original);
  });

  it('7: split keeps old and gone files, removes new ones', async () => {
    const dir = mk({ 'old.txt': 'o' });
    await sleep(40);
    const since = Date.now();
    await sleep(40);
    put(dir, 'new.txt', 'n');
    const { r } = svc();
    expect(r.split(dir, ['old.txt', 'new.txt', 'gone.txt'], since)).toEqual({ remove: ['new.txt'], kept: ['old.txt', 'gone.txt'] });
  });

  it('8: files git ignored at the point stay when .gitignore is deleted', async () => {
    const dir = mk({ '.gitignore': 'venv/\n.env\n', 'a.txt': 'a', 'venv/x': 'ex', '.env': 'secret' });
    const original = bytes(dir);
    const { r } = svc();
    const before = ok(await r.take(dir, 'before'));
    await sleep(40);
    fs.rmSync(path.join(dir, '.gitignore'));
    const after = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, before.commit, after.commit, before.at));
    expect([...res.kept].sort()).toEqual(['.env', 'venv/x']);
    expect(res.left).toEqual([]);
    expect(bytes(dir)).toEqual(original);
  });

  it('8b: ignored files that existed at the point stay even when the clock stepped back (every birth time reads newer than the point)', async () => {
    const dir = mk({ '.gitignore': 'venv/\n.env\n', 'a.txt': 'a', 'venv/x': 'ex', '.env': 'secret' });
    const { r } = svc();
    const before = ok(await r.take(dir, 'before'));
    expect(await r.had(dir, before.commit)).toEqual(expect.arrayContaining(['.env', 'venv/']));
    fs.rmSync(path.join(dir, '.gitignore'));
    put(dir, 'new.txt', 'n');
    const after = ok(await r.take(dir, 'after'));
    // since 0: as if the clock stepped back, so birth times alone would call every added file new
    const res = ok(await r.put(dir, before.commit, after.commit, 0));
    expect([...res.kept].sort()).toEqual(['.env', 'venv/x']);
    expect(fs.existsSync(path.join(dir, 'new.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, '.env'), 'utf8')).toBe('secret');
  });

  it('9: a folder in the way of a file is deleted first', async () => {
    const dir = mk({ x: 'file x', 'keep.txt': 'k' });
    const original = bytes(dir);
    const { r } = svc();
    const before = ok(await r.take(dir, 'before'));
    await sleep(40);
    fs.rmSync(path.join(dir, 'x'));
    put(dir, 'x/y', 'why');
    const after = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, before.commit, after.commit, before.at));
    expect(res.left).toEqual([]);
    expect(bytes(dir)).toEqual(original);
  });

  it('9b: a kept file under a folder in the way is never deleted', async () => {
    const dir = mk({ 'old.txt': 'old bytes', x: 'file x' });
    await sleep(40);
    const { r } = svc();
    const before = ok(await r.take(dir, 'before'));
    await sleep(40);
    fs.rmSync(path.join(dir, 'x'));
    fs.mkdirSync(path.join(dir, 'x'));
    fs.renameSync(path.join(dir, 'old.txt'), path.join(dir, 'x', 'old'));
    const after = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, before.commit, after.commit, before.at));
    expect(fs.readFileSync(path.join(dir, 'x', 'old'), 'utf8')).toBe('old bytes');
    expect(res.left).toEqual(['x']);
  });

  describe('traps', () => {
    it('T1: line ends and binary bytes come back untouched', async () => {
      const sysCfg = path.join(tmp('reins-cfg-'), 'sys.gitconfig');
      fs.writeFileSync(sysCfg, '[core]\n\tautocrlf = true\n\teol = crlf\n');
      const bin = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
      const files = { 'lf.txt': 'a\nb\n', 'crlf.txt': 'a\r\nb\r\n', 'mixed.txt': 'a\r\nb\n', 'bin.dat': Buffer.concat([bin, Buffer.from('\r\n'), bin]) };
      const dir = mk(files);
      const original = bytes(dir);
      const { r } = svc({ env: () => ({ ...process.env, GIT_CONFIG_SYSTEM: sysCfg }) });
      const before = ok(await r.take(dir, 'before'));
      await sleep(40);
      for (const f of Object.keys(files)) put(dir, f, 'x');
      const after = ok(await r.take(dir, 'after'));
      ok(await r.put(dir, before.commit, after.commit, before.at));
      expect(bytes(dir)).toEqual(original);
    });

    it('T2: the folder attributes and a config filter do not touch content', async () => {
      const marks = tmp('reins-mark-');
      const mark = path.join(marks, 'MARK').replace(/\\/g, '/');
      const exe = process.execPath.replace(/\\/g, '/');
      const cmd = `"${exe}" -e "require('fs').writeFileSync('${mark}','x')"`;
      const fakeHome = tmp('reins-fh-');
      fs.writeFileSync(path.join(fakeHome, '.gitconfig'), `[filter "x"]\n\tclean = ${cmd}\n\tsmudge = ${cmd}\n`);
      const dir = mk({ '.gitattributes': '* text=auto eol=crlf\n*.txt filter=x\n', 'lf.txt': 'a\nb\n', 'other.dat': 'q\n' });
      const original = bytes(dir);
      const env = () => ({
        ...process.env,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        XDG_CONFIG_HOME: fakeHome,
        GIT_CONFIG_PARAMETERS: `'filter.x.clean'='${cmd}'`,
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'filter.x.smudge',
        GIT_CONFIG_VALUE_0: cmd,
      });
      const { r } = svc({ env });
      const before = ok(await r.take(dir, 'before'));
      await sleep(40);
      put(dir, 'lf.txt', 'edited\n');
      put(dir, 'other.dat', 'edited\n');
      const after = ok(await r.take(dir, 'after'));
      ok(await r.put(dir, before.commit, after.commit, before.at));
      expect(bytes(dir)).toEqual(original);
      expect(fs.existsSync(mark)).toBe(false);
      expect(fs.existsSync(path.join(dir, 'MARK'))).toBe(false);
      expect(fs.existsSync(path.join(process.cwd(), 'MARK'))).toBe(false);
    });

    it('T3: stale locks are cleared before a call', async () => {
      const dir = mk({ 'a.txt': 'a' });
      const { r, shadow } = svc();
      ok(await r.take(dir, 'before'));
      const locks = [path.join(shadow(), 'index.lock'), path.join(shadow(), 'packed-refs.lock'), path.join(shadow(), 'refs', 'reins', 'preview.lock')];
      for (const l of locks) fs.writeFileSync(l, '');
      ok(await r.take(dir, 'preview'));
      for (const l of locks) expect(fs.existsSync(l)).toBe(false);
    });

    it('T4: paths over 300 characters', async () => {
      const dir = tmp();
      const deep = Array.from({ length: 5 }, () => 'd'.repeat(50));
      const rel = [...deep, 'f.txt'].join('/');
      put(dir, rel, 'deep bytes');
      expect(path.join(dir, ...deep, 'f.txt').length).toBeGreaterThan(win ? 260 : 0);
      const { r } = svc();
      const before = ok(await r.take(dir, 'before'));
      await sleep(40);
      fs.rmSync(path.join(dir, ...deep, 'f.txt'));
      const after = ok(await r.take(dir, 'after'));
      const c = ok(await r.changed(dir, before.commit, after.commit));
      expect(c.files.map((f) => f.path)).toEqual([rel]);
      const res = ok(await r.put(dir, before.commit, after.commit, before.at));
      expect(res.left).toEqual([]);
      expect(fs.readFileSync(path.join(dir, ...deep, 'f.txt'), 'utf8')).toBe('deep bytes');
    });

    it.skipIf(process.platform !== 'win32' && process.platform !== 'darwin')('T5: a case-only rename is one changed file', async () => {
      const dir = mk({ 'Readme.md': 'one' });
      const { r } = svc();
      const before = ok(await r.take(dir, 'before'));
      await sleep(40);
      fs.renameSync(path.join(dir, 'Readme.md'), path.join(dir, 'README.md'));
      put(dir, 'README.md', 'two');
      const after = ok(await r.take(dir, 'after'));
      const c = ok(await r.changed(dir, before.commit, after.commit));
      expect(c.files.map((f) => ({ path: f.path, was: f.was }))).toEqual([{ path: 'Readme.md', was: 'changed' }]);
      const res = ok(await r.put(dir, before.commit, after.commit, before.at));
      expect(res.left).toEqual([]);
      const left = fs.readdirSync(dir);
      expect(left).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, left[0]!), 'utf8')).toBe('one');
    });

    it('T6: GIT_DIR and friends in the parent env are ignored', async () => {
      const decoy = mk({ 'z.txt': 'z' });
      sys(decoy, 'init', '-q');
      const listing = names(path.join(decoy, '.git')).sort();
      const dir = mk({ 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' });
      const env = () => ({ ...process.env, GIT_DIR: path.join(decoy, '.git'), GIT_INDEX_FILE: path.join(decoy, 'idx'), GIT_WORK_TREE: decoy });
      const { r } = svc({ env });
      const s = ok(await r.take(dir, 'before'));
      expect(s.files).toBe(3);
      expect(names(path.join(decoy, '.git')).sort()).toEqual(listing);
      expect(fs.existsSync(path.join(decoy, 'idx'))).toBe(false);
    });

    it('T8: a folder swapped for a link is never written through', async () => {
      const dir = mk({ 'sub/a.txt': 'A' });
      const { r } = svc();
      const before = ok(await r.take(dir, 'before'));
      await sleep(40);
      put(dir, 'sub/a.txt', 'B');
      put(dir, 'sub/new.txt', 'new');
      const after = ok(await r.take(dir, 'after'));
      await sleep(40);
      const outside = mk({ 'a.txt': 'O', 'new.txt': 'N' });
      const outsideBytes = bytes(outside);
      fs.rmSync(path.join(dir, 'sub'), { recursive: true });
      fs.symlinkSync(outside, path.join(dir, 'sub'), win ? 'junction' : 'dir');
      const res = ok(await r.put(dir, before.commit, after.commit, before.at));
      expect(bytes(outside)).toEqual(outsideBytes);
      expect(res.left).toEqual(expect.arrayContaining(['sub/a.txt', 'sub/new.txt']));
    });

    it('T9: names that look like options or pathspec magic', async () => {
      const magic = win ? ['[a].txt', 'a.txt'] : [':(top)x', 'x'];
      const files = ['-rf.txt', 'a b.txt', 'é.txt', ...magic];
      const dir = tmp();
      for (const f of files) put(dir, f, `old-${f}`);
      const original = bytes(dir);
      const { r } = svc();
      const before = ok(await r.take(dir, 'before'));
      await sleep(40);
      for (const f of files) put(dir, f, `new-${f}`);
      const after = ok(await r.take(dir, 'after'));
      const p = ok(await r.filePatch(dir, before.commit, after.commit, magic[0]!));
      expect(p.patch).toContain('@@');
      expect(p.patch).toContain(`new-${magic[0]}`);
      expect(p.patch).not.toContain(`new-${magic[1]}`);
      for (const f of files) fs.rmSync(path.join(dir, f));
      const third = ok(await r.take(dir, 'third'));
      const res = ok(await r.put(dir, before.commit, third.commit, before.at));
      expect(res.left).toEqual([]);
      expect(bytes(dir)).toEqual(original);
    });

    it('T11: nested repos', async () => {
      const dir = mk({ 'top.txt': 'one', 'nested/f.txt': 'n' });
      sys(path.join(dir, 'nested'), 'init', '-q');
      sys(path.join(dir, 'nested'), 'add', '-A');
      sys(path.join(dir, 'nested'), 'commit', '-q', '-m', 'n');
      const nestedGit = names(path.join(dir, 'nested', '.git')).sort();
      const { r } = svc();
      const a = ok(await r.take(dir, 'before'));
      expect(a.partial).toBeUndefined();
      put(dir, 'nested/f.txt', 'edited');
      const b = ok(await r.take(dir, 'after'));
      expect(ok(await r.changed(dir, a.commit, b.commit)).files).toEqual([]);
      expect(names(path.join(dir, 'nested', '.git')).sort()).toEqual(nestedGit);
      // no commit in the nested repo: the point still exists, with words
      fs.mkdirSync(path.join(dir, 'empty'));
      put(dir, 'empty/g.txt', 'g');
      sys(path.join(dir, 'empty'), 'init', '-q');
      const c = ok(await r.take(dir, 'third'));
      expect(c.partial).toBe('Some files could not be read when this point was taken. Restore leaves them as they are.');
      expect(c.files).toBeGreaterThanOrEqual(2);
      put(dir, 'top.txt', 'two');
      const d = ok(await r.take(dir, 'fourth'));
      expect(ok(await r.changed(dir, c.commit, d.commit)).files.map((f) => f.path)).toEqual(['top.txt']);
    });

    it.skipIf(!win)('T12: a git.exe planted in the folder never runs', async () => {
      const dir = mk({ 'a.txt': 'a' });
      fs.copyFileSync(process.execPath, path.join(dir, 'git.exe'));
      const { r } = svc();
      const a = ok(await r.take(dir, 'before'));
      expect(a.files).toBe(2);
      ok(await r.take(dir, 'after'));
    });
  });

  it('11: more files than maxFiles is words and no object', async () => {
    const dir = tmp();
    for (let i = 0; i < 101; i++) put(dir, `f${i}.txt`, `file ${i}`);
    const { r, s, shadow } = svc({ settings: { maxFiles: 100 } });
    const w = await r.take(dir, 'before');
    expect('why' in w && w.why).toContain('more than 100 files');
    expect(fs.readdirSync(path.join(shadow(), 'objects')).sort()).toEqual(['info', 'pack']);
    s.maxFiles = 101;
    expect(ok(await r.take(dir, 'before')).files).toBe(101);
  });

  it('12: a commit works with an empty HOME', async () => {
    const dir = mk({ 'a.txt': 'a' });
    const { r } = svc({ env: () => ({ ...process.env, HOME: '', USERPROFILE: '', XDG_CONFIG_HOME: '' }) });
    expect(ok(await r.take(dir, 'before')).files).toBe(1);
  });

  it('13: begin reports overlap for both sessions', () => {
    const { r } = svc();
    const dir = tmp();
    expect(r.busy(dir)).toBe(false);
    const a = r.begin(dir, 'A');
    expect(r.busy(dir)).toBe(true);
    const b = r.begin(dir, 'B');
    expect(b()).toEqual({ overlap: true });
    expect(r.busy(dir)).toBe(true);
    expect(a()).toEqual({ overlap: true });
    expect(r.busy(dir)).toBe(false);
    expect(r.begin(dir, 'C')()).toEqual({ overlap: false });
  });

  describe('14: prune', () => {
    const count = (dir: string, shadow: string) => {
      const o = sys(dir, `--git-dir=${shadow}`, 'count-objects', '-v');
      const n = (k: string) => Number(new RegExp(`^${k}: (\\d+)`, 'm').exec(o)![1]);
      return n('count') + n('in-pack');
    };
    it('deletes old refs and objects and keeps the new ones', async () => {
      const dir = mk({ 'a.txt': 'unique one' });
      const { r, s, shadow } = svc();
      const a = ok(await r.take(dir, 'before'));
      await sleep(1100);
      put(dir, 'a.txt', 'unique two');
      const b = ok(await r.take(dir, 'after'));
      const ta = (await r.timeOf(dir, a.commit))!;
      const tb = (await r.timeOf(dir, b.commit))!;
      expect(tb).toBeGreaterThan(ta);
      await r.prune();
      expect(await r.timeOf(dir, a.commit)).toBe(ta);
      const was = count(dir, shadow());
      s.keepDays = (Date.now() - (ta + tb) / 2) / 86_400_000;
      await r.prune();
      expect(await r.timeOf(dir, a.commit)).toBeUndefined();
      expect(await r.timeOf(dir, b.commit)).toBe(tb);
      expect(count(dir, shadow())).toBeLessThan(was);
    });
    it('removes a shadow with no ref left, after a queued take', async () => {
      const dir = mk({ 'a.txt': 'a' });
      const { r, s, home } = svc();
      ok(await r.take(dir, 'before'));
      s.keepDays = 0;
      const t = r.take(dir, 'late');
      const p = r.prune();
      const snap = ok(await t);
      await p;
      expect(await r.timeOf(dir, snap.commit)).toBeUndefined();
      expect(fs.readdirSync(path.join(home, 'restore')).filter((n) => n.endsWith('.git'))).toEqual([]);
    });
  });

  it('15: two takes at once both answer', async () => {
    const dir = mk({ 'a.txt': 'a' });
    const { r } = svc();
    const [a, b] = await Promise.all([r.take(dir, 'before'), r.take(dir, 'preview')]);
    expect(ok(a as Snap).files).toBe(1);
    expect(ok(b as Snap).files).toBe(1);
  });

  it('16: filePatch holds one file; a 3 MB file is cut', async () => {
    const dir = mk({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
    const { r } = svc();
    const a = ok(await r.take(dir, 'before'));
    put(dir, 'a.txt', 'two\n');
    put(dir, 'b.txt', 'two\n');
    put(dir, 'big.txt', 'x'.repeat(79).concat('\n').repeat(40_000));
    const b = ok(await r.take(dir, 'after'));
    const p = ok(await r.filePatch(dir, a.commit, b.commit, 'a.txt'));
    expect(p.patch).toContain('@@');
    expect(p.patch).toContain('a.txt');
    expect(p.patch).not.toContain('b.txt');
    expect(p.truncated).toBeUndefined();
    const big = ok(await r.filePatch(dir, a.commit, b.commit, 'big.txt'));
    expect(big.truncated).toBe(true);
  });

  it('17: no git program is words', async () => {
    const dir = mk({ 'a.txt': 'a' });
    const { r } = svc({ git: path.join(os.tmpdir(), 'no', 'such', 'git.exe') });
    expect(await r.take(dir, 'before')).toEqual({ why: 'Restore points need Git on this computer. This chat runs without them.' });
  });

  it('18: a git below 2.26 is words', async () => {
    const dir = mk({ 'a.txt': 'a' });
    const old = path.join(tmp('reins-oldgit-'), win ? 'git.exe' : 'git');
    fs.copyFileSync(process.execPath, old); // `--version` prints a node version, which is not a git 2.26
    const { r } = svc({ git: old });
    expect(await r.take(dir, 'before')).toEqual({ why: 'Restore points need Git 2.26 or newer on this computer. This chat runs without them.' });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('19: a failing checkout leaves the rest and names the file', async () => {
    const dir = mk({ 'a.txt': 'a bytes', 'ro/b.txt': 'b bytes' });
    const { r } = svc();
    const before = ok(await r.take(dir, 'before'));
    await sleep(40);
    fs.rmSync(path.join(dir, 'a.txt'));
    fs.rmSync(path.join(dir, 'ro', 'b.txt'));
    const after = ok(await r.take(dir, 'after'));
    fs.chmodSync(path.join(dir, 'ro'), 0o555);
    try {
      const res = ok(await r.put(dir, before.commit, after.commit, before.at));
      expect(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('a bytes');
      expect(res.left).toEqual(['ro/b.txt']);
    } finally {
      fs.chmodSync(path.join(dir, 'ro'), 0o755);
    }
  });
});
