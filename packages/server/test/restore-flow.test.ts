// Restore preview and apply against the real git (spec 5.4; plan C3).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { apply, preview, type FlowDeps, type FlowSession } from '../src/restore-flow.js';
import { createRestore } from '../src/restore.js';
import type { PointChoice, PointRow, RestorePreview } from '../src/safety-types.js';
import { openStore } from '../src/store.js';

const git = spawnSync('git', ['--version']).status === 0;
if (!git && process.env.REINS_REQUIRE_REAL === '1') throw new Error('git is required');

const tmps: string[] = [];
const tmp = (p: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  tmps.push(d);
  return d;
};
afterEach(() => {
  for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const write = (dir: string, rel: string, data: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), data);
};

/** A folder, a real service, a store and a fake session; `job` runs between the before and after points, as a job would. */
async function world(files: Record<string, string>, job: (dir: string) => void, id = 'sess1') {
  const home = tmp('reins-flow-home-');
  const dir = tmp('reins-flow-dir-');
  for (const [rel, data] of Object.entries(files)) write(dir, rel, data);
  const restore = createRestore({ home, env: () => ({ ...process.env }), settings: () => ({ keepDays: 14, maxFiles: 20000, maxFileMB: 20, waitMs: 30000, skip: ['node_modules/'] }) });
  const store = openStore(':memory:');
  store.createSession({ id, cwd: dir, engine: 'fake' });
  const pid = `r_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
  const ok = <T extends object>(x: T | { why: string }): T => {
    if ('why' in x) throw new Error(x.why);
    return x as T;
  };
  const before = ok(await restore.take(dir, `${pid}-before`));
  await sleep(40);
  job(dir);
  const after = ok(await restore.take(dir, `${pid}-after`));
  const ch = ok(await restore.changed(dir, before.commit, after.commit));
  const row: PointRow = { id: pid, at: before.at, ms: 1, ended: Date.now(), before: before.commit, after: after.commit, files: ch.files };
  store.appendLog(id, { type: 'point', data: row });
  const calls: Array<[PointChoice, boolean]> = [];
  let st = 'idle';
  const s: FlowSession = { id, info: () => ({ cwd: dir }), status: () => st, choose: (c, r) => { calls.push([c, r]); return { ok: true }; } };
  const d: FlowDeps = { restore, store, keepDays: () => 14 };
  return { home, dir, restore, store, pid, before, after, calls, s, d, status: (v: string) => { st = v; } };
}
const body = <T,>(r: { status: number; body: unknown }) => r.body as T;

describe.skipIf(!git)('restore flow (real git)', () => {
  it('1: preview to before lists the job file as added, with the tree now', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const r = await preview(w.d, w.s, { point: w.pid, to: 'before' });
    expect(r.status).toBe(200);
    const p = body<RestorePreview>(r);
    expect(p.point).toBe(w.pid);
    expect(p.to).toBe('before');
    expect(p.at).toBe(w.before.at);
    expect(p.files.map((f) => [f.path, f.was])).toEqual([['cart.js', 'added']]);
    expect(p.kept).toEqual([]);
    expect(p.later).toBe(0);
    expect(p.current).toMatch(/^[0-9a-f]{40}$/);
    expect(p.busy).toBeUndefined();
  });

  it('2: file answers a patch, and refuses a path that did not change', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const r = await preview(w.d, w.s, { point: w.pid, to: 'before', file: 'cart.js' });
    expect(r.status).toBe(200);
    expect(body<{ patch: string }>(r).patch).toContain('+x');
    const bad = await preview(w.d, w.s, { point: w.pid, to: 'before', file: 'other.js' });
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: 'file must be a path of the changed files.' });
  });

  it('3: apply puts the files back and logs one restored choice', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const cur = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' })).current;
    const r = await apply(w.d, w.s, { point: w.pid, to: 'before', current: cur });
    expect(r.status).toBe(200);
    const c = body<{ choice: PointChoice }>(r).choice;
    expect(c.to).toBe('restored');
    expect(c.id).toBe(w.pid);
    expect(c.undo).toMatch(/^[0-9a-f]{40}$/);
    expect(fs.existsSync(path.join(w.dir, 'cart.js'))).toBe(false);
    expect(fs.readFileSync(path.join(w.dir, 'a.txt'), 'utf8')).toBe('a');
    expect(w.calls.length).toBe(1);
    expect(w.calls[0][1]).toBe(true);
    expect(w.calls[0][0].to).toBe('restored');
  });

  it('4: undo brings the file back with its bytes', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x bytes\n'));
    const cur = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' })).current;
    const done = body<{ choice: PointChoice }>(await apply(w.d, w.s, { point: w.pid, to: 'before', current: cur })).choice;
    expect(fs.existsSync(path.join(w.dir, 'cart.js'))).toBe(false);
    w.store.appendLog(w.s.id, { type: 'point_choice', data: done });
    const pv = await preview(w.d, w.s, { point: w.pid, to: 'undo' });
    expect(pv.status).toBe(200);
    const r = await apply(w.d, w.s, { point: w.pid, to: 'undo', current: body<RestorePreview>(pv).current });
    expect(r.status).toBe(200);
    expect(fs.readFileSync(path.join(w.dir, 'cart.js'), 'utf8')).toBe('x bytes\n');
    expect(w.calls.length).toBe(2);
  });

  it('4b: undo without a restore has nothing to undo', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const r = await preview(w.d, w.s, { point: w.pid, to: 'undo' });
    expect(r.status).toBe(404);
  });

  it('5: a file written between preview and apply is a 409 and logs nothing', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const cur = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' })).current;
    write(w.dir, 'late.txt', 'late');
    const r = await apply(w.d, w.s, { point: w.pid, to: 'before', current: cur });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: 'Files changed since you looked. Look again.' });
    expect(w.calls.length).toBe(0);
    expect(fs.existsSync(path.join(w.dir, 'cart.js'))).toBe(true);
  });

  it('6: a running chat or another chat in the folder refuses apply; idle applies', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const pv = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' }));
    w.status('running');
    const busyPv = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' }));
    expect(busyPv.busy).toBe('Wait until the AI is done, or press Stop.');
    const r1 = await apply(w.d, w.s, { point: w.pid, to: 'before', current: pv.current });
    expect(r1.status).toBe(409);
    expect(r1.body).toEqual({ error: 'Wait until the AI is done, or press Stop.' });
    w.status('idle');
    const end = w.restore.begin(w.dir, 'other');
    const otherPv = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' }));
    expect(otherPv.busy).toBe('Another chat is working in this folder.');
    const r2 = await apply(w.d, w.s, { point: w.pid, to: 'before', current: pv.current });
    expect(r2.status).toBe(409);
    expect(r2.body).toEqual({ error: 'Another chat is working in this folder.' });
    expect(w.calls.length).toBe(0);
    end();
    const r3 = await apply(w.d, w.s, { point: w.pid, to: 'before', current: pv.current });
    expect(r3.status).toBe(200);
    expect(w.calls.length).toBe(1);
  });

  it('7: a point of another chat is 404, a malformed id is 400', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const other = { ...w.s, id: 'sess2' };
    const r = await preview(w.d, other, { point: w.pid, to: 'before' });
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'No such restore point in this chat.' });
    expect((await apply(w.d, other, { point: w.pid, to: 'before', current: 'a'.repeat(40) })).status).toBe(404);
    expect((await preview(w.d, w.s, { point: 'r_zz', to: 'before' })).status).toBe(400);
    expect((await preview(w.d, w.s, { point: w.pid, to: 'sideways' })).status).toBe(400);
    expect((await apply(w.d, w.s, { point: w.pid, to: 'before', current: 'nope' })).status).toBe(400);
    expect((await preview(w.d, w.s, { point: 'r_00000000', to: 'before' })).status).toBe(404);
  });

  it('8: a point whose before commit is gone is 410', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    const dir = path.join(w.home, 'restore');
    const shadow = path.join(dir, fs.readdirSync(dir).find((n) => n.endsWith('.git'))!);
    for (const args of [['update-ref', '-d', `refs/reins/${w.pid}-before`], ['gc', '--prune=now', '-q']]) {
      const r = spawnSync('git', [`--git-dir=${shadow}`, ...args], { encoding: 'utf8' });
      expect(r.status).toBe(0);
    }
    const words = { error: 'This restore point was removed after 14 days.' };
    const pv = await preview(w.d, w.s, { point: w.pid, to: 'before' });
    expect(pv.status).toBe(410);
    expect(pv.body).toEqual(words);
    const ap = await apply(w.d, w.s, { point: w.pid, to: 'before', current: 'a'.repeat(40) });
    expect(ap.status).toBe(410);
    expect(ap.body).toEqual(words);
    expect(w.calls.length).toBe(0);
  });

  it('9: later jobs of the chat that changed files are counted', async () => {
    const w = await world({ 'a.txt': 'a' }, (d) => write(d, 'cart.js', 'x\n'));
    // a later job of the same chat that changed a file
    w.store.appendLog(w.s.id, { type: 'point', data: { id: 'r_00000001', at: 1, ms: 1, ended: 2, files: [{ path: 'z.txt', add: 1, del: 0, was: 'added' }] } });
    w.store.appendLog(w.s.id, { type: 'point', data: { id: 'r_00000002', at: 1, ms: 1, ended: 2, files: [] } });
    const p = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' }));
    expect(p.later).toBe(1);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('10: a path that could not be put back is named in the choice and the words', async () => {
    const w = await world({ 'a.txt': 'a bytes', 'ro/b.txt': 'b bytes' }, (d) => {
      fs.rmSync(path.join(d, 'a.txt'));
      fs.rmSync(path.join(d, 'ro', 'b.txt'));
    });
    const cur = body<RestorePreview>(await preview(w.d, w.s, { point: w.pid, to: 'before' })).current;
    fs.chmodSync(path.join(w.dir, 'ro'), 0o555);
    try {
      const r = await apply(w.d, w.s, { point: w.pid, to: 'before', current: cur });
      expect(r.status).toBe(200);
      const b = body<{ choice: PointChoice; words: string }>(r);
      expect(b.choice.left).toEqual(['ro/b.txt']);
      expect(b.words).toBe('Put back 1 of 2 files. Not put back: ro/b.txt (in use by another program?).');
    } finally {
      fs.chmodSync(path.join(w.dir, 'ro'), 0o755);
    }
  });
});
