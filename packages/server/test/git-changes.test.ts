// B7: the read-only changes routes over real HTTP, on real repos.
import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { branchOf, changesOf, parseNumstat, parseOthers } from '../src/git-changes.js';
import { Redactor } from '../src/secrets.js';
import { bootLoop, cleanup, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const T = 30_000;
const KEY = 'sk-test-abcdefghijklmnop1234';
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
const put = (dir: string, name: string, text: string | Buffer) => fs.writeFileSync(path.join(dir, name), text);

/** A repo with one commit: a.txt, b.txt, img.bin. */
function repo(): string {
  const d = tmpDir();
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'a.txt', 'one\n');
  put(d, 'b.txt', 'bye\n');
  put(d, 'img.bin', Buffer.from([0, 1, 2, 3]));
  git(d, 'add', '.');
  git(d, 'commit', '-q', '-m', 'first');
  return d;
}
const byPath = (files: Array<{ path: string }>) => [...files].sort((a, b) => a.path.localeCompare(b.path));

describe('branchOf (W65): read from the HEAD file, the same answer as git', () => {
  it('a folder, one below it, a branch with a slash, a worktree, detached, no repo, gone', async () => {
    const d = repo(), sub = path.join(d, 'x', 'y'), wt = path.join(tmpDir(), 'wt');
    fs.mkdirSync(sub, { recursive: true });
    const none = { PATH: '' };   // git cannot start: what comes back was read, not asked
    expect([await branchOf(d, none), await branchOf(sub, none)]).toEqual(['main', 'main']);
    git(d, 'worktree', 'add', '-q', '-b', 'feat/a-b', wt);
    expect(await branchOf(wt, none)).toBe('feat/a-b');
    git(wt, 'checkout', '-q', '--detach');
    expect(await branchOf(wt, process.env)).toBeUndefined();
    expect(await branchOf(path.join(d, 'gone', 'deep'), process.env)).toBeUndefined();
    const bare = path.join(d, 'x', 'bare.git');
    git(d, 'init', '-q', '--bare', '-b', 'own', bare);
    expect(await branchOf(bare, process.env)).toBe('own');   // not the repo around it
    expect(await branchOf(tmpDir(), none)).toBeUndefined();
  }, T);
});

describe('parsers', () => {
  it('numstat: a space in a path, a binary row, a cut last record', () => {
    expect(parseNumstat('1\t2\ta b.txt\0-\t-\timg.bin\0')).toEqual([{ path: 'a b.txt', add: 1, del: 2 }, { path: 'img.bin', add: null, del: null }]);
    expect(parseNumstat('1\t2\ta.txt\0')).toEqual([{ path: 'a.txt', add: 1, del: 2 }]);
    expect(parseNumstat('1\t2\ta.txt\0' + '3\t4\tb.t')).toEqual([{ path: 'a.txt', add: 1, del: 2 }]);
    expect(parseNumstat('')).toEqual([]);
  });
  it('others: one path per record, a cut last record dropped', () => {
    expect(parseOthers('n 1.txt\0z.txt\0')).toEqual([{ path: 'n 1.txt', add: null, del: null, untracked: true }, { path: 'z.txt', add: null, del: null, untracked: true }]);
    expect(parseOthers('a.txt\0b.t')).toEqual([{ path: 'a.txt', add: null, del: null, untracked: true }]);
  });
});

describe('changes routes', () => {
  it('lists modified, deleted, binary and new files, and diffs one', async () => {
    const d = repo();
    put(d, 'a.txt', 'one\ntwo\n');
    fs.rmSync(path.join(d, 'b.txt'));
    put(d, 'img.bin', Buffer.from([0, 9, 9, 9, 9]));
    put(d, 'new file.txt', 'hello\n');
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    const r = await w.api('GET', `/api/sessions/${id}/changes`);
    expect(r.status).toBe(200);
    expect(r.json.base).toBe('HEAD');
    expect(r.json.truncated).toBeUndefined();
    expect(byPath(r.json.files)).toEqual([
      { path: 'a.txt', add: 1, del: 0 },
      { path: 'b.txt', add: 0, del: 1 },
      { path: 'img.bin', add: null, del: null },
      { path: 'new file.txt', add: null, del: null, untracked: true },
    ]);
    const a = await w.api('GET', `/api/sessions/${id}/changes?file=${encodeURIComponent('a.txt')}`);
    expect(a.status).toBe(200);
    expect(a.json.diff).toContain('+two');
    const gone = await w.api('GET', `/api/sessions/${id}/changes?file=b.txt`);
    expect(gone.json.diff).toContain('-bye');
    const fresh = await w.api('GET', `/api/sessions/${id}/changes?file=${encodeURIComponent('new file.txt')}`);
    expect(fresh.json.diff).toContain('+hello');
    expect(fresh.json.diff).toContain('@@ -0,0 +1 @@');
    expect((await w.api('GET', `/api/sessions/${id}/branch`)).json).toEqual({ branch: 'main' });
  }, T);

  it('a path outside the list is a 400, an option too', async () => {
    const d = repo();
    put(d, 'a.txt', 'two\n');
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    expect((await w.api('GET', `/api/sessions/${id}/changes?file=other.txt`)).status).toBe(400);
    expect((await w.api('GET', `/api/sessions/${id}/changes?file=--output%3Dx`)).status).toBe(400);
    expect((await w.api('GET', `/api/sessions/${id}/changes?file=`)).status).toBe(400);
    expect(fs.existsSync(path.join(d, 'x'))).toBe(false);
  }, T);

  it('a repo with no commits lists its files as new', async () => {
    const d = tmpDir();
    git(d, 'init', '-q', '-b', 'main');
    put(d, 'a.txt', 'x\n');
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    const r = await w.api('GET', `/api/sessions/${id}/changes`);
    expect(r.json.files).toEqual([{ path: 'a.txt', add: null, del: null, untracked: true }]);
    expect((await w.api('GET', `/api/sessions/${id}/branch`)).json).toEqual({ branch: 'main' });
  }, T);

  it('a repo with no commits lists its staged files too, as they are on disk now, and diffs one', async () => {
    const d = tmpDir();
    git(d, 'init', '-q', '-b', 'main');
    put(d, 'a.txt', 'x\n');
    put(d, 'b.txt', 'one\n');
    put(d, 'gone.txt', 'gone\n');
    git(d, 'add', '.');
    put(d, 'b.txt', 'one\ntwo\n');   // changed again after it was staged
    fs.rmSync(path.join(d, 'gone.txt'));
    put(d, 'c.txt', 'never staged\n');
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    const r = await w.api('GET', `/api/sessions/${id}/changes`);
    expect(byPath(r.json.files)).toEqual([
      { path: 'a.txt', add: 1, del: 0 },
      { path: 'b.txt', add: 2, del: 0 },
      { path: 'c.txt', add: null, del: null, untracked: true },
    ]);
    const b = await w.api('GET', `/api/sessions/${id}/changes?file=b.txt`);
    expect(b.status).toBe(200);
    expect(b.json.diff).toContain('+one\n+two\n');
    // a base that is not there in a repo with commits is not "everything is new"
    expect((await changesOf(repo(), 'f'.repeat(40), process.env)).files).toEqual([]);
  }, T);

  it('no git, or the folder gone, is empty and not an error', async () => {
    const plain = tmpDir();
    const w = await bootLoop();
    const id = await w.session({ cwd: plain });
    expect((await w.api('GET', `/api/sessions/${id}/changes`)).json).toEqual({ base: '', files: [] });
    expect((await w.api('GET', `/api/sessions/${id}/branch`)).json).toEqual({});
    const d = tmpDir();
    const id2 = await w.session({ cwd: d });
    fs.rmSync(d, { recursive: true, force: true });
    const r = await w.api('GET', `/api/sessions/${id2}/changes`);
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ base: '', files: [] });
    expect((await w.api('GET', `/api/sessions/${id2}/branch`)).json).toEqual({});
  }, T);

  it('needs the bearer token', async () => {
    const d = repo();
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    expect((await w.api('GET', `/api/sessions/${id}/changes`, { auth: false })).status).toBe(401);
    expect((await w.api('GET', `/api/sessions/${id}/branch`, { auth: false })).status).toBe(401);
  }, T);

  it('runs no program the repo names: not diff.external, not core.fsmonitor', async () => {
    const d = repo();
    const marker = path.join(tmpDir(), 'ran');
    const hook = path.join(tmpDir(), 'hook.sh');
    fs.writeFileSync(hook, `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
    git(d, 'config', 'diff.external', hook.replace(/\\/g, '/'));
    git(d, 'config', 'core.fsmonitor', hook.replace(/\\/g, '/'));
    put(d, 'a.txt', 'two\n');
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    const r = await w.api('GET', `/api/sessions/${id}/changes?file=a.txt`);
    expect(r.json.diff).toContain('+two');
    await w.api('GET', `/api/sessions/${id}/changes`);
    expect(fs.existsSync(marker)).toBe(false);
  }, T);

  it('a list over the buffer says it was cut', async () => {
    const d = repo();
    for (let i = 0; i < 30; i++) put(d, `file-number-${i}.txt`, 'x\n');
    const cut = await changesOf(d, 'HEAD', process.env, { maxBuffer: 200 });
    expect(cut.truncated).toBe(true);
    expect(cut.files.length).toBeLessThan(30);
    expect((await changesOf(d, 'HEAD', process.env)).truncated).toBeUndefined();
  }, T);

  it('a parallel task diffs from the head its run began at', async () => {
    const d = repo();
    const head = git(d, 'rev-parse', 'HEAD');
    put(d, 'a.txt', 'one\ntwo\n');
    git(d, 'commit', '-q', '-am', 'task work');
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    expect((await w.api('GET', `/api/sessions/${id}/changes`)).json.files).toEqual([]);
    w.store.createParallel({ id: 'p1', title: 'run', tasks: [{ name: 'a', sessionId: id }], phase: 'running', job: { repo: d, branch: 'main', head, folder: d, tasks: [], words: '', merged: [], notMerged: [], gateResult: 'not run' } });
    const r = await w.api('GET', `/api/sessions/${id}/changes`);
    expect(r.json.base).toBe(head);
    expect(r.json.files).toEqual([{ path: 'a.txt', add: 1, del: 0 }]);
  }, T);

  it('text=1 gives the text of a changed file, an untracked one, and says gone, over, binary', async () => {
    const d = repo();
    put(d, 'a.txt', 'one\ntwo\n');
    put(d, 'new.txt', 'hello\n');
    fs.rmSync(path.join(d, 'b.txt'));
    put(d, 'img.bin', Buffer.from([0, 9, 9, 9, 9]));
    put(d, 'big.txt', Buffer.alloc(3 * 1024 * 1024, 97));
    const w = await bootLoop();
    const id = await w.session({ cwd: d });
    const at = (f: string) => w.api('GET', `/api/sessions/${id}/changes?file=${encodeURIComponent(f)}&text=1`);
    expect((await at('a.txt')).json).toEqual({ text: 'one\ntwo\n' });
    expect((await at('new.txt')).json).toEqual({ text: 'hello\n' });
    expect((await at('b.txt')).json).toEqual({ gone: true });
    expect((await at('img.bin')).json).toEqual({ binary: true });
    const big = await at('big.txt');
    expect(big.json.over).toBe(true);
    expect(big.json.size).toBe(3 * 1024 * 1024);
    expect(big.json.text).toBeUndefined();
    expect((await at('other.txt')).status).toBe(400);
  }, T);

  it('text=1 refuses a hard-linked alias of a closed file in the Reins home', async () => {
    const d = repo();
    const w = await bootLoop();
    const secret = path.join(w.dir, 'open.html');
    fs.writeFileSync(secret, 'private\n');
    try {
      fs.linkSync(secret, path.join(d, 'alias.txt'));
    } catch {
      return; // no hard links on this volume
    }
    const id = await w.session({ cwd: d });
    const r = await w.api('GET', `/api/sessions/${id}/changes?file=alias.txt&text=1`);
    expect(r.status).toBe(400);
    expect(r.text).not.toContain('private');
  }, T);

  it('a secret in a diff comes back hidden', async () => {
    const redactor = new Redactor({ home: tmpDir(), env: { P_API_KEY: KEY }, keyEnvNames: () => ['P_API_KEY'] });
    const d = repo();
    put(d, 'a.txt', `token ${KEY}\n`);
    const w = await bootLoop([], { redactor });
    const id = await w.session({ cwd: d });
    const r = await w.api('GET', `/api/sessions/${id}/changes?file=a.txt`);
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(KEY);
    expect(r.json.diff).toContain('token');
  }, T);

  it('a secret inside the served text of a changed or a new file comes back hidden', async () => {
    const redactor = new Redactor({ home: tmpDir(), env: { P_API_KEY: KEY }, keyEnvNames: () => ['P_API_KEY'] });
    const d = repo();
    put(d, 'a.txt', `token ${KEY}\n`);
    put(d, 'new.txt', `key=${KEY}\n`);
    const w = await bootLoop([], { redactor });
    const id = await w.session({ cwd: d });
    for (const f of ['a.txt', 'new.txt']) {
      const r = await w.api('GET', `/api/sessions/${id}/changes?file=${f}&text=1`);
      expect(r.status).toBe(200);
      expect(r.text).not.toContain(KEY);
      expect(r.json.text).toMatch(/^(token|key=)/);
    }
  }, T);
});
