// Files too large to copy, and a first copy that takes longer than a message may wait (real git).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apply, preview, type FlowDeps, type FlowSession } from '../src/restore-flow.js';
import { createRestore } from '../src/restore.js';
import { fileWords } from '../src/restore-words.js';
import type { PointChoice, PointRow, RestorePreview, RestoreService } from '../src/safety-types.js';
import type { RestoreSettings } from '../src/settings.js';
import { openStore } from '../src/store.js';

vi.setConfig({ testTimeout: 90_000 });
const git = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const win = process.platform === 'win32';
const tmps: string[] = [];
const open: RestoreService[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-lg-'))); tmps.push(d); return d; };
afterEach(async () => {
  for (const r of open.splice(0)) await r.stop(true);
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;
const big = (ch: string, mb = 1.5) => Buffer.alloc(Math.round(mb * MB), ch);
const put = (dir: string, rel: string, data: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), data); };
/** As Edit writes: a temp file and a rename, so the file is born now. */
const replace = (dir: string, rel: string, data: string | Buffer) => { put(dir, `${rel}.tmp`, data); fs.renameSync(path.join(dir, `${rel}.tmp`), path.join(dir, rel)); };
const head = (dir: string, rel: string) => { try { return fs.readFileSync(path.join(dir, rel), 'utf8').slice(0, 5); } catch (e) { return `<${(e as { code?: string }).code}>`; } };
const ok = <T extends object>(x: T | { why: string }): T => { if ('why' in x) throw new Error(`unexpected why: ${x.why}`); return x as T; };

function svc(settings: Partial<RestoreSettings> = {}) {
  const home = tmp();
  const s: RestoreSettings = { keepDays: 14, maxFiles: 20000, maxFileMB: 1, waitMs: 30000, skip: [], ...settings };
  const make = () => { const x = createRestore({ home, env: () => ({ ...process.env }), settings: () => s }); open.push(x); return x; };
  const shadows = () => fs.readdirSync(path.join(home, 'restore')).filter((n) => n.endsWith('.git')).map((n) => path.join(home, 'restore', n));
  const inShadow = (...a: string[]) => spawnSync('git', [`--git-dir=${shadows()[0]!}`, ...a], { encoding: 'utf8', windowsHide: true }).stdout;
  return { home, s, r: make(), make, shadows, inShadow };
}

describe.skipIf(!git)('files over the size limit', () => {
  it('are not copied, and the point says how many', async () => {
    const dir = tmp();
    put(dir, 'a.txt', 'A');
    put(dir, 'one.mp4', big('1'));
    const { r, inShadow } = svc();
    const p = ok(await r.take(dir, 'before'));
    expect(inShadow('ls-tree', '-r', '--name-only', p.tree).trim()).toBe('a.txt');
    expect(p.partial).toBeUndefined();
    expect(p.large).toBe('1 file over 1 MB is not in this restore point. Restore leaves it as it is, and cannot bring it back if it is deleted.');
    put(dir, 'two.mp4', big('2'));
    expect(ok(await r.take(dir, 'next')).large).toBe('2 files over 1 MB are not in this restore point. Restore leaves them as they are, and cannot bring them back if they are deleted.');
    fs.rmSync(path.join(dir, 'one.mp4'));
    fs.rmSync(path.join(dir, 'two.mp4'));
    expect(ok(await r.take(dir, 'last')).large).toBeUndefined();
  });

  const NAMES = ['a b.mp4', 'café 电影.mp4', '[a].mp4', '!not.mp4', '#hash.mp4', 'sub dir/x.mp4', ...(win ? [] : ['tail .mp4 ', 'two\nlines.mp4', '"quoted".mp4', ':(top)x.mp4', 'star*.mp4'])];
  it('keep any name, and a .gitignore that asks for them back does not copy them', async () => {
    const dir = tmp();
    put(dir, '.gitignore', '!*.mp4\n');
    put(dir, 'a.mp4', 'small'); // `[a].mp4` read as a pattern would leave this one out
    for (const n of NAMES) put(dir, n, big('1'));
    const { r, inShadow } = svc();
    const p = ok(await r.take(dir, 'before'));
    expect(inShadow('ls-tree', '-r', '--name-only', p.tree).trim().split('\n').sort()).toEqual(['.gitignore', 'a.mp4']);
    await sleep(40);
    for (const n of NAMES) replace(dir, n, 'NOW');
    const now = ok(await r.take(dir, 'after'));
    const res = ok(await r.put(dir, p.commit, now.commit, p.at));
    for (const n of NAMES) expect(head(dir, n)).toBe('NOW');
    expect([...res.kept].sort()).toEqual([...NAMES].sort());
    expect(res.left).toEqual([]);
  });

  it('a small file that has grown is never written over by its old text', async () => {
    const dir = tmp();
    put(dir, 'a.txt', 'OLD');
    put(dir, 'log.txt', 'small');
    const { r } = svc();
    const p = ok(await r.take(dir, 'before'));
    await sleep(40);
    put(dir, 'a.txt', 'NEW');
    put(dir, 'log.txt', big('G'));
    const now = ok(await r.take(dir, 'after'));
    expect(ok(await r.changed(dir, p.commit, now.commit)).files.find((f) => f.path === 'log.txt')).toEqual({ path: 'log.txt', add: null, del: null, was: 'changed' });
    const res = ok(await r.put(dir, p.commit, now.commit, p.at));
    expect(head(dir, 'log.txt')).toBe('GGGGG');
    expect(head(dir, 'a.txt')).toBe('OLD');
    expect(res).toEqual({ left: [], kept: ['log.txt'] });
  });

  it('one that grew after the undo point was taken is not written over either', async () => {
    const dir = tmp();
    put(dir, 'log.txt', 'small');
    const { r } = svc();
    const p = ok(await r.take(dir, 'before'));
    await sleep(40);
    put(dir, 'log.txt', 'other');
    put(dir, 'new.txt', 'new');
    const now = ok(await r.take(dir, 'after'));
    put(dir, 'log.txt', big('G'));
    replace(dir, 'new.txt', big('N'));
    const res = ok(await r.put(dir, p.commit, now.commit, p.at));
    expect([head(dir, 'log.txt'), head(dir, 'new.txt')]).toEqual(['GGGGG', 'NNNNN']);
    expect({ left: res.left, kept: [...res.kept].sort() }).toEqual({ left: [], kept: ['log.txt', 'new.txt'] });
  });

  it('one that is new since the point stays, and so does one that takes the place of a folder', async () => {
    const dir = tmp();
    put(dir, 'd/a.txt', 'A');
    const { r } = svc();
    const p = ok(await r.take(dir, 'before'));
    await sleep(40);
    fs.rmSync(path.join(dir, 'd'), { recursive: true });
    put(dir, 'd', big('D'));
    put(dir, 'new.mp4', big('N'));
    const now = ok(await r.take(dir, 'after'));
    expect(ok(await r.changed(dir, p.commit, now.commit)).files).toEqual(expect.arrayContaining([{ path: 'new.mp4', add: null, del: null, was: 'added' }]));
    const res = ok(await r.put(dir, p.commit, now.commit, p.at));
    expect([head(dir, 'd'), head(dir, 'new.mp4')]).toEqual(['DDDDD', 'NNNNN']);
    expect(res.left).toEqual(['d/a.txt']);
  });

  it('the job card names the large files a job touched, and only those', async () => {
    const dir = tmp();
    for (const n of ['same.mp4', 'edited.mp4', 'gone.mp4']) put(dir, n, big('1'));
    const { r } = svc();
    const p = ok(await r.take(dir, 'before'));
    await sleep(40);
    put(dir, 'edited.mp4', big('2'));
    fs.rmSync(path.join(dir, 'gone.mp4'));
    const now = ok(await r.take(dir, 'after'));
    expect(ok(await r.changed(dir, p.commit, now.commit)).files.map((f) => `${f.path}:${f.was}`).sort()).toEqual(['edited.mp4:changed', 'gone.mp4:removed']);
  });

  it('a lower limit: a file it leaves out now comes back when it was deleted, and is not reported as missing', async () => {
    const dir = tmp();
    put(dir, 'v.mp4', big('V'));
    const { r, s } = svc({ maxFileMB: 20 });
    const p = ok(await r.take(dir, 'before'));
    s.maxFileMB = 1;
    fs.rmSync(path.join(dir, 'v.mp4'));
    const now = ok(await r.take(dir, 'after'));
    expect(ok(await r.put(dir, p.commit, now.commit, p.at))).toEqual({ left: [], kept: [] });
    expect(head(dir, 'v.mp4')).toBe('VVVVV');
  });

  it('the preview and the answer of Restore say what cannot come back', async () => {
    const dir = tmp();
    put(dir, 'a.txt', 'OLD');
    put(dir, 'gone.mp4', big('1'));
    put(dir, 'grew.txt', 'small');
    const { r } = svc();
    const before = ok(await r.take(dir, 'r_00000001-before'));
    await sleep(40);
    put(dir, 'a.txt', 'NEW');
    fs.rmSync(path.join(dir, 'gone.mp4'));
    put(dir, 'grew.txt', big('G'));
    const store = openStore(':memory:');
    store.createSession({ id: 's', cwd: dir, engine: 'fake' });
    const row: PointRow = { id: 'r_00000001', at: before.at, ms: 1, ended: Date.now(), before: before.commit, files: [] };
    store.appendLog('s', { type: 'point', data: row });
    const s: FlowSession = { id: 's', info: () => ({ cwd: dir }), status: () => 'idle', choose: () => ({ ok: true }) };
    const d: FlowDeps = { restore: r, store, keepDays: () => 14 };
    const look = await preview(d, s, { point: row.id, to: 'before' });
    const p = look.body as RestorePreview;
    const said = Object.fromEntries(p.files.map((f) => [f.path, fileWords(f, p)]));
    expect(said).toEqual({
      'a.txt': 'goes back (+1 -1)',
      'gone.mp4': 'cannot come back (it was too large to copy)',
      'grew.txt': 'stays as it is now (too large to copy, or it could not be read)',
    });
    const done = await apply(d, s, { point: row.id, to: 'before', current: p.current });
    expect(done.body).toMatchObject({ choice: { to: 'restored' } satisfies Partial<PointChoice>, words: 'Put back 1 of 2 files. Reins had no copy of gone.mp4: it was too large.' });
    expect([head(dir, 'a.txt'), head(dir, 'grew.txt')]).toEqual(['OLD', 'GGGGG']);
  });

  /** A chat with one restore point, taken as `before`. */
  function chat(r: RestoreService, dir: string, before: { commit: string; at: number }) {
    const store = openStore(':memory:');
    store.createSession({ id: 's', cwd: dir, engine: 'fake' });
    const row: PointRow = { id: 'r_00000001', at: before.at, ms: 1, ended: Date.now(), before: before.commit, files: [] };
    store.appendLog('s', { type: 'point', data: row });
    const s: FlowSession = { id: 's', info: () => ({ cwd: dir }), status: () => 'idle', choose: () => ({ ok: true }) };
    const d: FlowDeps = { restore: r, store, keepDays: () => 14 };
    return { s, d, point: row.id };
  }

  it('a file the undo point has no copy of is never written over: grown, ignored, then small again', async () => {
    const dir = tmp();
    put(dir, 'x.db', 'OLD');
    put(dir, 'notes.env', 'OLD');
    const { r } = svc();
    const p = ok(await r.take(dir, 'r_00000001-before'));
    await sleep(40);
    fs.rmSync(path.join(dir, 'notes.env'));
    put(dir, '.gitignore', '*.db\n*.env\n');
    put(dir, 'x.db', big('G', 2));
    ok(await r.take(dir, 'second'));
    put(dir, 'x.db', 'NEW WORK');
    put(dir, 'notes.env', 'NEW WORK');
    const c = chat(r, dir, p);
    const look = (await preview(c.d, c.s, { point: c.point, to: 'before' })).body as RestorePreview;
    expect([...look.kept].sort()).toEqual(['notes.env', 'x.db']);
    for (const f of look.files.filter((x) => x.path !== '.gitignore')) expect(fileWords(f, look)).toBe('stays as it is now (Reins has no copy of what is there)');
    const undo = ok(await r.take(dir, 'undo'));
    const res = ok(await r.put(dir, p.commit, undo.commit, p.at));
    expect([head(dir, 'x.db'), head(dir, 'notes.env')]).toEqual(['NEW W', 'NEW W']);
    expect({ left: res.left, kept: [...res.kept].sort() }).toEqual({ left: [], kept: ['notes.env', 'x.db'] });
  });

  it('an ignored file in the way of a folder is not removed for it', async () => {
    const dir = tmp();
    put(dir, 'd/a.txt', 'A');
    const { r } = svc();
    const p = ok(await r.take(dir, 'before'));
    fs.rmSync(path.join(dir, 'd'), { recursive: true });
    put(dir, '.gitignore', 'd\n');
    put(dir, 'd', 'mine');
    const undo = ok(await r.take(dir, 'undo'));
    const res = ok(await r.put(dir, p.commit, undo.commit, p.at));
    expect(head(dir, 'd')).toBe('mine');
    expect(res.left).toContain('d/a.txt');
  });

  it('a large file edited since the point is not counted as put back', async () => {
    const dir = tmp();
    put(dir, 'a.txt', 'OLD');
    put(dir, 'gone.mp4', big('1'));
    put(dir, 'edited.mp4', big('1'));
    const { r } = svc();
    const p = ok(await r.take(dir, 'before'));
    await sleep(40);
    put(dir, 'a.txt', 'NEW');
    put(dir, 'edited.mp4', big('2', 2));
    fs.rmSync(path.join(dir, 'gone.mp4'));
    const c = chat(r, dir, p);
    const look = (await preview(c.d, c.s, { point: c.point, to: 'before' })).body as RestorePreview;
    const done = await apply(c.d, c.s, { point: c.point, to: 'before', current: look.current });
    expect((done.body as { words: string }).words).toBe('Put back 1 of 2 files. Reins had no copy of gone.mp4: it was too large.');
  });

  it('when what a point recorded cannot be read, nothing is put back', async () => {
    const dir = tmp();
    put(dir, 'a.txt', 'OLD');
    const { r, shadows } = svc();
    const p = ok(await r.take(dir, 'before'));
    put(dir, 'a.txt', 'NEW');
    const undo = ok(await r.take(dir, 'undo'));
    fs.appendFileSync(path.join(shadows()[0]!, 'config'), '[log]\n\tdate = bogus\n'); // makes `git log` fail, and only it
    const why = 'Reins could not read what this restore point recorded, so nothing was changed.';
    expect(await r.put(dir, p.commit, undo.commit, p.at)).toEqual({ why });
    expect(await r.had(dir, p.commit)).toBeUndefined();
    expect(await r.changed(dir, p.commit, undo.commit)).toEqual({ why });
    expect(head(dir, 'a.txt')).toBe('NEW');
  });
});

describe.skipIf(!git)('a first copy that takes too long', () => {
  const STILL = 'Reins is still making its first copy of this folder, so this job has no restore point.';
  const fill = (n = 30) => { const dir = tmp(); for (let i = 0; i < n; i++) put(dir, `f${i}.txt`, `file ${i}`); return dir; };
  /** A take whose time is over before git can answer, so it always runs out. */
  async function late(x: ReturnType<typeof svc>, dir: string) {
    const had = x.s.waitMs;
    x.s.waitMs = 1;
    const a = await x.r.take(dir, 'before');
    x.s.waitMs = had;
    return a;
  }
  /** Waits for the copy: takes answer STILL until it is done. */
  async function warm(r: RestoreService, dir: string) {
    for (;;) {
      const a = await r.take(dir, 'next');
      if (!('why' in a) || a.why !== STILL) return a;
      await sleep(30);
    }
  }

  it('goes on in the background: a message in between has words at once, the one after it a point', async () => {
    const dir = fill();
    const x = svc();
    expect(await late(x, dir)).toEqual({ why: expect.stringMatching(/^Taking a restore point took longer than .* so this job has none\. Reins goes on copying in the background, so a later job can have one\.$/) });
    const both = await Promise.all([x.r.take(dir, 'chat1'), x.r.take(dir, 'chat2')]);
    expect(both).toEqual([{ why: STILL }, { why: STILL }]);
    put(dir, 'f1.txt', 'edited by the agent meanwhile');
    const p = ok(await warm(x.r, dir));
    expect(p.files).toBe(30);
    expect(x.inShadow('show', `${p.commit}:f1.txt`)).toBe('edited by the agent meanwhile');
    expect(x.inShadow('for-each-ref', '--format=%(refname)').trim().split('\n').sort()).toEqual(['refs/reins/first-copy', 'refs/reins/next']);
    expect(fs.readdirSync(x.shadows()[0]!).filter((n) => n.startsWith('copy-') || n.endsWith('.lock'))).toEqual([]);
  });

  it('a prune leaves the copy alone while it runs, and after it when no job has a point yet', async () => {
    const dir = fill();
    const x = svc();
    await late(x, dir);
    await x.r.prune();
    const p = ok(await warm(x.r, dir));
    expect(p.files).toBe(30);
    const y = svc();
    await late(y, dir);
    await vi.waitFor(() => expect(y.inShadow('for-each-ref', '--format=%(refname)').trim()).toBe('refs/reins/first-copy'), { timeout: 20_000 });
    await y.r.prune();
    expect(fs.existsSync(path.join(y.shadows()[0]!, 'index'))).toBe(true);
  });

  it('stops when Reins closes, and starts no other; the next Reins begins again', async () => {
    const dir = fill();
    const x = svc();
    await late(x, dir);
    await x.r.stop(true);
    expect(fs.readdirSync(x.shadows()[0]!).filter((n) => n.startsWith('copy-') || n === 'index')).toEqual([]);
    expect(await late(x, dir)).toEqual({ why: expect.not.stringContaining('background') });
    expect(ok(await x.make().take(dir, 'again')).files).toBe(30);
  });

  it('what a killed Reins left half way is swept, never used', async () => {
    const dir = fill();
    const x = svc();
    ok(await x.r.take(dir, 'before'));
    const shadow = x.shadows()[0]!;
    for (const n of ['copy-0a0b0c0d.index', 'copy-0a0b0c0d.index.lock']) fs.writeFileSync(path.join(shadow, n), 'half');
    put(dir, 'f1.txt', 'edited');
    const p = ok(await x.make().take(dir, 'after'));
    expect(x.inShadow('show', `${p.commit}:f1.txt`)).toBe('edited');
    expect(fs.readdirSync(shadow).filter((n) => n.startsWith('copy-'))).toEqual([]);
  });

  it('turned off and on again: stop ends the copy and a later take starts a new one', async () => {
    const dir = fill();
    const x = svc();
    await late(x, dir);
    await x.r.stop();
    expect(await late(x, dir)).toEqual({ why: expect.stringContaining('in the background') });
    ok(await warm(x.r, dir));
  });

  it('Restore during the copy says the folder is being copied', async () => {
    const said = { status: 500, body: { error: 'Reins is still copying this folder, so it cannot look at it yet. Try again in a few minutes.' } };
    const dir = fill();
    const x = svc();
    const p = ok(await x.r.take(dir, 'before'));
    const store = openStore(':memory:');
    store.createSession({ id: 's', cwd: dir, engine: 'fake' });
    store.appendLog('s', { type: 'point', data: { id: 'r_00000001', at: p.at, ms: 1, ended: Date.now(), before: p.commit, files: [] } satisfies PointRow });
    const s: FlowSession = { id: 's', info: () => ({ cwd: dir }), status: () => 'idle', choose: () => ({ ok: true }) };
    const d: FlowDeps = { restore: x.r, store, keepDays: () => 14 };
    // The copy waits at its first look at a file until both are answered: left alone, a fast machine is done with it before Restore asks.
    let go = () => {};
    const held = new Promise<void>((r) => { go = r; });
    const lstat = fs.promises.lstat;
    const spy = vi.spyOn(fs.promises, 'lstat').mockImplementation((async (f: string) => { await held; return lstat(f); }) as never);
    try {
      await late(x, dir);
      expect(await preview(d, s, { point: 'r_00000001', to: 'before' })).toEqual(said);
      expect(await apply(d, s, { point: 'r_00000001', to: 'before', current: 'a'.repeat(40) })).toEqual(said);
    } finally { go(); spy.mockRestore(); }
    ok(await warm(x.r, dir));
  });

  it('a folder still too slow after its copy rests, and Restore looks at it all the same', async () => {
    const dir = fill();
    const x = svc();
    await late(x, dir);
    let again = await late(x, dir);
    while ('why' in again && again.why === STILL) { await sleep(30); again = await late(x, dir); }
    const rest = 'Copying this folder takes too long, so this job has no restore point. Leave its large folders out in Settings.';
    expect(again).toEqual({ why: rest });
    expect(await x.r.take(dir, 'next')).toEqual({ why: rest });
    expect(ok(await x.r.take(dir, 'preview', undefined, true)).files).toBe(30);
  });

  it('a folder left out in Settings meanwhile counts at once', async () => {
    const dir = fill();
    put(dir, 'videos/v.txt', 'v');
    const x = svc();
    await late(x, dir);
    x.s.skip = ['videos/'];
    expect(ok(await x.r.take(dir, 'next')).files).toBe(30);
  });
});
