// Restore points: one shadow bare repo per folder under <home>/restore (spec 5.1, 5.4). The folder's own .git is never read or written.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX, parseNumstat } from './git-changes.js';
import { confine } from './loop/paths.js';
import type { PointFile, RestoreService, Snap } from './safety-types.js';
import type { RestoreSettings } from './settings.js';

const NO_GIT = 'Restore points need Git on this computer. This chat runs without them.';
const OLD_GIT = 'Restore points need Git 2.26 or newer on this computer. This chat runs without them.';
const FAILED = 'Restore points did not work on this computer. This chat runs without them.';
const PARTIAL = 'Some files could not be read when this point was taken. Restore leaves them as they are.';
const STILL = 'Reins is still making its first copy of this folder, so this job has no restore point.';
const TOO_SLOW = 'Copying this folder takes too long, so this job has no restore point. Leave its large folders out in Settings.';
const UNREADABLE = 'Reins could not read what this restore point recorded, so nothing was changed.';
/** The words for a Restore or its preview, which the two above would answer falsely: the point is there. */
const COPYING = 'Reins is still copying this folder, so it cannot look at it yet. Try again in a few minutes.';
const UNCHECKED = 'Files were put back, but Reins could not check the result.';
const LIST_MAX = 2000;
const BIG = 64 * 1024 * 1024;
/** The most time a copy in the background gets, and how long a folder that passed it is not tried again. */
const COPY_MS = 30 * 60_000;
const REST_MS = 60 * 60_000;

/** `git version 2.26.0` or newer (the pathspec file options of `checkout` need 2.26). */
export function gitVersionOk(text: string): boolean {
  const m = /git version (\d+)\.(\d+)/.exec(text);
  return !!m && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 26));
}

interface Ran { code: number | null; out: Buffer; err: string; cut: boolean; timedOut: boolean; aborted: boolean; missing: boolean; nuls: number }
/** The most bytes of ignored paths a point records (a folder is one line). */
const HAD_BYTES = 256 * 1024;
interface Opts { stdin?: Buffer; timeoutMs?: number; signal?: AbortSignal; limit?: number; cap?: number; errCap?: number; magic?: boolean }
/** Marks, in a point's recorded paths, a file git could not read then. No path in a repo starts with `//`. */
const UNREAD = '//unread:';
/** Answers whether `p` is one of the recorded paths, or lies in a recorded folder. */
function coveredBy(had: string[]): (p: string) => boolean {
  const names = new Set(had);
  const folders = had.filter((h) => h.endsWith('/'));
  return (p) => names.has(p) || folders.some((h) => p.startsWith(h));
}
/** Marks a file over `restore.maxFileMB`, with its size and time then: `//large:<size>-<ms>:<name>`. Put-back never touches one. */
const LARGE = /^\/\/large:(\d+--?\d+):(.*)$/;
/** A name that would not survive a line of the message (a line break, a space at its end) is written as JSON. */
const largeLine = (l: Large) => `//large:${l.stamp}:${/[\r\n]|\s$|^"/.test(l.path) ? JSON.stringify(l.path) : l.path}`;
interface Large { path: string; stamp: string }
/** The large files a point recorded: path to stamp. */
function largeIn(had: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of had) {
    const m = LARGE.exec(h);
    if (!m) continue;
    try { out.set(m[2]!.startsWith('"') ? JSON.parse(m[2]!) as string : m[2]!, m[1]!); } catch { /* not ours: a line of an ignored file's name */ }
  }
  return out;
}
/** Answers whether a point has no copy of `p` as it was then: too large, or not readable. */
function uncopied(had: string[]): (p: string) => boolean {
  const large = largeIn(had);
  const covered = coveredBy(had);
  return (p) => large.has(p) || covered(UNREAD + p);
}
/** The files Restore leaves as they are: the undo point (`cur`) has no copy of what is there, or the point (`had`) has none to put back. One git could not read may still come back when it was deleted: an earlier point can hold it. */
export function notCopied(files: PointFile[], had: string[], cur: string[]): string[] {
  const large = largeIn(had);
  const then = uncopied(had);
  const lost = uncopied(cur);
  return files.map((f) => f.path).filter((p, i) => lost(p) || large.has(p) || (files[i]!.was !== 'removed' && then(p)));
}
const largeWords = (n: number, mb: number) => n === 1
  ? `1 file over ${mb} MB is not in this restore point. Restore leaves it as it is, and cannot bring it back if it is deleted.`
  : `${n.toLocaleString('en-US')} files over ${mb} MB are not in this restore point. Restore leaves them as they are, and cannot bring them back if they are deleted.`;
/** Something other than a folder stands at `p`. */
export const isThere = (cwd: string, p: string): boolean => {
  try { return !fs.lstatSync(path.join(cwd, p)).isDirectory(); } catch { return false; }
};
/** Over `restore.maxFileMB`: Reins makes no copy of it. */
const tooBig = (st: fs.Stats, s: RestoreSettings) => st.isFile() && st.size > s.maxFileMB * 1024 * 1024;
type Result<T> = T | { why: string };

export function createRestore(o: { home: string; env: () => NodeJS.ProcessEnv; settings: () => RestoreSettings; git?: string; platform?: NodeJS.Platform }): RestoreService {
  const plat = o.platform ?? process.platform;
  const bin = o.git ?? 'git';
  const dir = path.join(path.resolve(o.home), 'restore');
  const ci = plat === 'win32' || plat === 'darwin';
  const cfg = [
    '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', `core.ignorecase=${ci}`,
    '-c', `core.symlinks=${plat !== 'win32'}`, '-c', 'core.logAllRefUpdates=false', '-c', 'gc.auto=0',
    '-c', 'user.name=Reins', '-c', 'user.email=reins@localhost', '-c', 'safe.directory=*',
  ];

  // Every GIT_ name of the parent goes (GIT_DIR, GIT_INDEX_FILE, GIT_CONFIG_PARAMETERS ... would point git elsewhere or run a filter), then the four of G4.
  function gitEnv(magic?: boolean, index?: string): NodeJS.ProcessEnv {
    const env = { ...o.env() };
    const own = plat === 'win32' ? /^git_/i : /^GIT_/;
    for (const k of Object.keys(env)) if (own.test(k)) delete env[k];
    // LC_ALL: git's words are read below (`unable to index file`, `git version`), so they must be English.
    return { ...env, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'empty.gitconfig'), ...(magic ? {} : { GIT_LITERAL_PATHSPECS: '1' }), ...(index ? { GIT_INDEX_FILE: index } : {}), GIT_TERMINAL_PROMPT: '0' };
  }

  // cwd is <home>/restore, so a git.exe a job writes into the project is never found first (win32 looks in the child's cwd before PATH).
  // `side`: a copy in the background, with an index of its own and a low priority, so it slows neither the person's programs nor the job.
  const spawnGit = (args: string[], x: Opts, side?: string): Promise<Ran> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const r: Ran = { code: null, out: Buffer.alloc(0), err: '', cut: false, timedOut: false, aborted: false, missing: false, nuls: 0 };
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        x.signal?.removeEventListener('abort', onAbort);
        r.out = Buffer.concat(chunks);
        resolve(r);
      };
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(bin, args, { cwd: dir, env: gitEnv(x.magic, side), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        if (side && child.pid) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it ended already, or the system says no */ }
      } catch {
        r.missing = true;
        return resolve(r);
      }
      const onAbort = () => { r.aborted = true; child.kill(); };
      const timer = setTimeout(() => { r.timedOut = true; child.kill(); }, x.timeoutMs ?? 10_000);
      if (x.signal?.aborted) onAbort();
      else x.signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout!.on('data', (b: Buffer) => {
        if (x.limit !== undefined) {
          for (const byte of b) if (byte === 0) r.nuls++;
          if (r.nuls > x.limit && !r.cut) { r.cut = true; child.kill(); }
          if (r.cut) return;
        }
        size += b.length;
        chunks.push(b);
        if (size > (x.cap ?? MAX) && !r.cut) { r.cut = true; child.kill(); }
      });
      child.stderr!.on('data', (b: Buffer) => { if (r.err.length < (x.errCap ?? 8192)) r.err += b.toString('utf8'); });
      child.stdin!.on('error', () => {});
      child.stdin!.end(x.stdin);
      child.on('error', () => { r.missing = true; finish(); });
      child.on('close', (code) => { r.code = code; finish(); });
    });

  const inShadow = (shadow: string, cwd?: string, side?: string) => (args: string[], x: Opts = {}) =>
    spawnGit([`--git-dir=${shadow}`, ...(cwd ? [`--work-tree=${cwd}`] : []), ...cfg, ...args], x, side);

  let gate: Promise<string | undefined> | undefined;
  /** Words when git cannot be used, else undefined. Asked once. */
  const usable = () => (gate ??= (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const empty = path.join(dir, 'empty.gitconfig');
    if (!fs.existsSync(empty)) fs.writeFileSync(empty, '');
    const v = await spawnGit(['--version'], {});
    if (v.missing || v.code !== 0) return NO_GIT;
    return gitVersionOk(v.out.toString('utf8')) ? undefined : OLD_GIT;
  })().catch(() => FAILED));

  const keyOf = (cwd: string) => {
    let p: string;
    try { p = fs.realpathSync.native(cwd); } catch { p = path.resolve(cwd); }
    return ci ? p.toLowerCase() : p;
  };
  const shadowOf = (cwd: string) => path.join(dir, `${crypto.createHash('sha256').update(keyOf(cwd)).digest('hex').slice(0, 16)}.git`);

  // One queue per shadow: no two git processes share an index, and no prune runs while an add has written objects no ref names yet.
  const queues = new Map<string, Promise<unknown>>();
  function queue<T>(shadow: string, fn: () => Promise<T>, fail: T): Promise<T> {
    const go = async () => { try { return await fn(); } catch { return fail; } };
    const q = (queues.get(shadow) ?? Promise.resolve()).then(go);
    queues.set(shadow, q);
    return q;
  }

  // A killed add, update-ref or gc leaves *.lock files that would refuse every later call, and a killed background copy its index. Safe: this queue is the only user of the shadow, and nothing calls this while a copy runs.
  function clearLocks(shadow: string) {
    const sweep = (d: string, deep: boolean) => {
      let es: fs.Dirent[];
      try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (deep) sweep(p, true); } else if (e.name.endsWith('.lock') || /^copy-.*\.index$/.test(e.name)) { try { fs.rmSync(p, { force: true }); } catch { /* in use: the call that wanted it fails with words */ } }
      }
    };
    sweep(shadow, false);
    sweep(path.join(shadow, 'refs'), true);
  }

  async function prepare(shadow: string, cwd: string): Promise<string | undefined> {
    const bad = await usable();
    if (bad) return bad;
    if (!fs.existsSync(path.join(shadow, 'HEAD'))) {
      const r = await spawnGit([...cfg, 'init', '--bare', '-q', shadow], {});
      if (r.code !== 0) return FAILED;
    }
    clearLocks(shadow);
    fs.mkdirSync(path.join(shadow, 'info'), { recursive: true });
    fs.writeFileSync(path.join(shadow, 'reins-folder.txt'), cwd);
    fs.writeFileSync(path.join(shadow, 'info', 'attributes'), '* -text -ident -filter -working-tree-encoding\n');
    fs.writeFileSync(path.join(shadow, 'info', 'exclude'), `${o.settings().skip.join('\n')}\n`);
    return undefined;
  }

  interface Staged { files: number; had: string[]; partial: boolean; large: number }
  /** Brings the index up to date with the folder. Files over the size limit stay out of it, whatever it held of them before. */
  async function stage(g: ReturnType<typeof inShadow>, cwd: string, s: RestoreSettings, until: number, signal?: AbortSignal): Promise<Staged | 'slow' | { why: string }> {
    const left = () => Math.max(1000, until - Date.now());
    const cancelled = { why: 'Taking a restore point was cancelled, so this job has none.' };
    const ls = await g(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { limit: s.maxFiles, cap: BIG, timeoutMs: Math.max(1, until - Date.now()), signal });
    if (ls.aborted) return cancelled;
    if (ls.timedOut) return 'slow';
    if (ls.cut) {
      return { why: `This folder has more than ${s.maxFiles.toLocaleString('en-US')} files git does not ignore, so this job has no restore point. Add a .gitignore, or raise the limit in Settings.` };
    }
    if (ls.code !== 0) return { why: FAILED };
    const names = ls.out.toString('utf8').split('\0').filter(Boolean);
    const large: Large[] = [];
    // In small groups: the list can be long, and the server answers others meanwhile.
    for (let i = 0; i < names.length; i += 200) {
      if (signal?.aborted) return cancelled;
      if (Date.now() > until) return 'slow';
      const stats = await Promise.all(names.slice(i, i + 200).map((n) => fs.promises.lstat(path.join(cwd, n)).catch(() => undefined)));
      stats.forEach((st, j) => { if (st && tooBig(st, s)) large.push({ path: names[i + j]!, stamp: `${st.size}-${Math.round(st.mtimeMs)}` }); });
    }
    // One that was small before is still in the index: it goes, or the point would hold its old text as if it were the file. So does what the index has below it, when it took the place of a folder.
    if (large.length) {
      const at = new Set(large.map((l) => l.path));
      const below = names.filter((n) => { for (let i = n.indexOf('/'); i > 0; i = n.indexOf('/', i + 1)) if (at.has(n.slice(0, i))) return true; return false; });
      const gone = await g(['update-index', '--force-remove', '-z', '--stdin'], { stdin: Buffer.from([...at, ...below].map((n) => `${n}\0`).join('')), timeoutMs: left(), signal });
      if (gone.aborted) return cancelled;
      if (gone.timedOut) return 'slow';
      if (gone.code !== 0) return { why: FAILED };
    }
    // Only the large files are named, on stdin, and as pathspecs: an exclude file loses to a `!` line of the folder's .gitignore. icase: the index may know a file by another case.
    const but = large.length
      ? { args: ['--pathspec-from-file=-', '--pathspec-file-nul'], opts: { magic: true, stdin: Buffer.from(large.map((l) => `:(top,exclude,literal${ci ? ',icase' : ''})${l.path}\0`).join('')) } }
      : { args: [], opts: {} };
    // The ignored paths at the point (a folder is one line): put-back keeps them even when a clock that stepped back makes one look newer than `at`.
    const [add, ign] = await Promise.all([
      g(['add', '-A', '--ignore-errors', ...but.args], { errCap: HAD_BYTES, timeoutMs: left(), signal, ...but.opts }),
      g(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { cap: HAD_BYTES, timeoutMs: left(), signal }),
    ]);
    if (add.aborted) return cancelled;
    if (add.timedOut) return 'slow';
    // A file git cannot read, or a nested repo with no commit, fails the add after the rest is staged: still a point, with words.
    const partial = add.code !== 0 && /^error:/m.test(add.err);
    // Git also ends with 1 when a large file left out is one it now ignores: the rest is staged all the same.
    if (add.code !== 0 && !partial && !/^The following paths are ignored by/m.test(add.err)) return { why: FAILED };
    // ponytail: past HAD_BYTES of ignored paths the list is left out and put-back falls back to birth times alone.
    const had = ign.code === 0 && !ign.cut ? ign.out.toString('utf8').split('\0').filter(Boolean) : [];
    // The files git could not read are recorded by name: put-back must not take them for new ones (an edit by rename gives a new birth time).
    for (const m of partial ? add.err.matchAll(/^error: unable to index file '(.+)'\r?$/gm) : []) had.push(UNREAD + m[1]!);
    had.push(...large.map(largeLine));
    return { files: ls.nuls, had, partial, large: large.length };
  }

  /** Writes what the index holds as a commit, kept at `refs/reins/<name>`. */
  async function commitIn(g: ReturnType<typeof inShadow>, name: string, had: string[]): Promise<Result<{ commit: string; tree: string }>> {
    const tree = await g(['write-tree']);
    if (tree.code !== 0) return { why: FAILED };
    const treeId = tree.out.toString('utf8').trim();
    // On stdin: the list can be longer than a Windows command line.
    const commit = await g(['commit-tree', treeId, '-F', '-'], { stdin: Buffer.from(`reins\n${had.length ? `\n${had.join('\n')}\n` : ''}`) });
    if (commit.code !== 0) return { why: FAILED };
    const commitId = commit.out.toString('utf8').trim();
    const ref = await g(['update-ref', `refs/reins/${name}`, commitId]);
    return ref.code === 0 ? { commit: commitId, tree: treeId } : { why: FAILED };
  }

  // Copies that go on in the background, one per shadow. Never a restore point: the job may be editing while git reads. They only make the next point quick.
  const copies = new Map<string, { key: string; ac: AbortController; ended: Promise<void> }>();
  /** Folders whose copy ran out of its own time: not tried again for a while, or until what is left out changes. */
  const gaveUp = new Map<string, { key: string; at: number }>();
  /** Folders whose copy ended well: a take that is still too slow after it will not get quicker by copying again. */
  const warmed = new Map<string, string>();
  let closed = false;
  const copyKey = (s: RestoreSettings) => JSON.stringify([s.skip, s.maxFiles, s.maxFileMB]);

  function copyOn(shadow: string, cwd: string, s: RestoreSettings) {
    const me = { key: copyKey(s), ac: new AbortController(), ended: Promise.resolve() };
    // Its own index: one a dead Reins still runs, or one half done, never meets the index the points use.
    const index = path.join(shadow, `copy-${crypto.randomBytes(4).toString('hex')}.index`);
    const real = path.join(shadow, 'index');
    const run = async () => {
      try {
        if (fs.existsSync(real)) fs.copyFileSync(real, index);
        const got = await stage(inShadow(shadow, cwd, index), cwd, s, Date.now() + COPY_MS, me.ac.signal);
        if (got === 'slow') gaveUp.set(shadow, { key: me.key, at: Date.now() });
        if (got === 'slow' || 'why' in got || me.ac.signal.aborted) return;
        await queue(shadow, async () => {
          if (me.ac.signal.aborted) return;
          fs.renameSync(index, real);
          // The ref keeps the copy from the prune when no job has had a point yet.
          await commitIn(inShadow(shadow, cwd), 'first-copy', []);
          warmed.set(shadow, me.key);
        }, undefined);
      } catch { /* the next take starts over */ } finally {
        for (const f of [index, `${index}.lock`]) try { fs.rmSync(f, { force: true }); } catch { /* clearLocks takes it later */ }
        if (copies.get(shadow) === me) copies.delete(shadow);
      }
    };
    copies.set(shadow, me);
    me.ended = run();
  }

  /** `restoring`: the person waits for a Restore or its preview, so the rest after a give-up does not count. */
  async function takeIn(shadow: string, cwd: string, name: string, signal?: AbortSignal, restoring?: boolean): Promise<Result<Snap>> {
    const at = Date.now();
    const s = o.settings();
    const copy = copies.get(shadow);
    if (copy?.key === copyKey(s)) return { why: restoring ? COPYING : STILL };
    // What is left out was changed: that copy is of no use, and this take may well be quick now.
    if (copy) { copy.ac.abort(); copies.delete(shadow); } // not waited for: its end may stand in this queue, behind this take
    const gave = gaveUp.get(shadow);
    if (!restoring && gave?.key === copyKey(s) && at - gave.at < REST_MS) return { why: TOO_SLOW };
    const bad = await prepare(shadow, cwd);
    if (bad) return { why: bad };
    const g = inShadow(shadow, cwd);
    const got = await stage(g, cwd, s, at + s.waitMs, signal);
    if (got === 'slow') {
      const why = `Taking a restore point took longer than ${Math.round(s.waitMs / 1000)} s, so this job has none.`;
      clearLocks(shadow);
      const secs = `Looking through this folder takes longer than ${Math.round(s.waitMs / 1000)} s`;
      // Slow even after a whole copy: no more copies, and no wait for each message, until the rest is over.
      if (warmed.get(shadow) === copyKey(s)) {
        warmed.delete(shadow);
        gaveUp.set(shadow, { key: copyKey(s), at: Date.now() });
        return { why: restoring ? `${secs}, so Reins cannot compare it. Leave its large folders out in Settings, or raise the most time for a copy.` : TOO_SLOW };
      }
      if (closed) return { why: restoring ? `${secs}. Try again.` : why };
      copyOn(shadow, cwd, s);
      if (restoring) return { why: `${secs}. Reins goes on copying it in the background. Try again in a few minutes.` };
      return { why: `${why} Reins goes on copying in the background, so a later job can have one.` };
    }
    if ('why' in got) {
      if (signal?.aborted) clearLocks(shadow);
      return got;
    }
    const c = await commitIn(g, name, got.had);
    if ('why' in c) return c;
    gaveUp.delete(shadow);
    warmed.delete(shadow);
    return { ...c, files: got.files, at, ...(got.partial ? { partial: PARTIAL } : {}), ...(got.large ? { large: largeWords(got.large, s.maxFileMB) } : {}) };
  }

  async function changedIn(shadow: string, cwd: string, a: string, b: string, cap = MAX, limit = LIST_MAX): Promise<Result<{ files: PointFile[]; truncated?: true }>> {
    const g = inShadow(shadow, cwd);
    const base = ['diff-tree', '-r', '-z', '--no-renames', '--no-ext-diff', '--no-textconv'];
    const [num, st] = await Promise.all([g([...base, '--numstat', a, b], { cap }), g([...base, '--name-status', a, b], { cap })]);
    if (num.code !== 0 && !num.cut) return { why: 'Reins could not compare those restore points. One of them may have been removed.' };
    if (st.code !== 0 && !st.cut) return { why: 'Reins could not compare those restore points. One of them may have been removed.' };
    const counts = new Map(parseNumstat(num.out.toString('utf8')).map((f) => [f.path, f]));
    const tok = st.out.toString('utf8').split('\0');
    const files: PointFile[] = [];
    // `S\0path\0` pairs; a record the buffer cut has no path and is dropped.
    for (let i = 0; i + 1 < tok.length; i += 2) {
      const c = counts.get(tok[i + 1]!);
      files.push({ path: tok[i + 1]!, add: c?.add ?? null, del: c?.del ?? null, was: tok[i] === 'A' ? 'added' : tok[i] === 'D' ? 'removed' : 'changed' });
    }
    const cut = num.cut || st.cut || files.length > limit;
    return { files: files.slice(0, limit), ...(cut ? { truncated: true as const } : {}) };
  }

  /** `changedIn`, with the files a point has no copy of told as they are: the trees alone would call one that grew too large deleted, and say nothing of one that is gone. */
  async function toldIn(shadow: string, cwd: string, a: string, b: string): Promise<Result<{ files: PointFile[]; truncated?: true }>> {
    const r = await changedIn(shadow, cwd, a, b);
    if ('why' in r) return r;
    const g = inShadow(shadow, cwd);
    const [ha, hb] = [await hadIn(g, a), await hadIn(g, b)];
    if (!ha || !hb) return { why: UNREADABLE };
    const [la, lb] = [largeIn(ha), largeIn(hb)];
    const [wasOut, isOut] = [uncopied(ha), uncopied(hb)];
    const odd = (p: string, was: PointFile['was']): PointFile => ({ path: p, add: null, del: null, was });
    const files = r.files.map((f) => ((f.was === 'removed' && isOut(f.path)) || (f.was === 'added' && wasOut(f.path)) ? odd(f.path, 'changed') : f));
    if (r.truncated) return { ...r, files };
    const seen = new Set(files.map((f) => f.path));
    const ignored = coveredBy(ha);
    for (const [p, stamp] of la) {
      if (seen.has(p)) continue;
      if (lb.has(p)) { if (lb.get(p) !== stamp) files.push(odd(p, 'changed')); }
      else if (!fs.lstatSync(path.join(cwd, p), { throwIfNoEntry: false })) files.push(odd(p, 'removed'));
    }
    for (const p of lb.keys()) if (!seen.has(p) && !wasOut(p) && !ignored(p)) files.push(odd(p, 'added'));
    return { files: files.slice(0, LIST_MAX), ...(files.length > LIST_MAX ? { truncated: true as const } : {}) };
  }

  const split = (cwd: string, added: string[], since: number, had: string[] = []) => {
    const remove: string[] = [];
    const kept: string[] = [];
    const covered = coveredBy(had);
    const out = uncopied(had);
    for (const p of added) {
      if (covered(p) || out(p)) { kept.push(p); continue; }
      let born = 0;
      try { born = fs.lstatSync(path.join(cwd, p)).birthtimeMs; } catch { /* gone: kept */ }
      (born > since ? remove : kept).push(p);
    }
    return { remove, kept };
  };

  // The folder part of a path must resolve inside the project; the last part is acted on as it stands (a link is removed, never followed).
  function placeOf(cwd: string, rel: string): string | undefined {
    const parent = confine(path.posix.dirname(rel), { cwd, home: o.home });
    return parent.ok && parent.inside ? path.join(parent.abs, path.posix.basename(rel)) : undefined;
  }

  /** The ignored paths recorded with a point (the commit message after its first line); none for an older point, undefined when git could not read it. */
  async function hadIn(g: ReturnType<typeof inShadow>, commit: string): Promise<string[] | undefined> {
    const r = await g(['log', '-1', '--format=%b', commit, '--'], { cap: BIG });
    return r.code === 0 ? r.out.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean) : undefined;
  }

  async function putIn(shadow: string, cwd: string, to: string, current: string, since: number): Promise<Result<{ left: string[]; kept: string[] }>> {
    if (copies.has(shadow)) return { why: 'Reins is copying this folder. Try again in a few minutes.' };
    const bad = await prepare(shadow, cwd);
    if (bad) return { why: bad };
    const s = o.settings();
    const g = inShadow(shadow, cwd);
    const diff = await changedIn(shadow, cwd, to, current, BIG, Infinity);
    if ('why' in diff) return diff;
    if (diff.truncated) return { why: 'Too many files changed to put back at once.' };
    const had = await hadIn(g, to);
    // A file the undo point (`current`) has no copy of is never deleted or written over.
    const now = await hadIn(g, current);
    if (!had || !now) return { why: UNREADABLE };
    const lost = uncopied(now);
    // A file the point could not read may still be in its tree, as an earlier point left it: that old text is not put over it.
    // One deleted since (`removed`) has nothing to be put over, so it comes back.
    const alone = new Set(notCopied(diff.files, had, now));
    const { remove, kept } = split(cwd, diff.files.filter((f) => f.was === 'added' && !alone.has(f.path)).map((f) => f.path), since, had);
    kept.push(...alone);
    const refused = new Set<string>();
    // 1. Delete what is new since the point (only `remove`).
    for (const p of remove) {
      const at = placeOf(cwd, p);
      try {
        const st = at && fs.lstatSync(at);
        if (!at || !st || st.isDirectory()) throw new Error('not a file');
        if (tooBig(st, s)) { kept.push(p); continue; } // grown since the undo point, which holds less than this
        if (st.isSymbolicLink()) { try { fs.unlinkSync(at); } catch { fs.rmdirSync(at); } } else fs.unlinkSync(at);
      } catch (e) {
        if ((e as { code?: string }).code !== 'ENOENT') refused.add(p);
      }
    }
    // 2. Check out what changed or was deleted, only paths the target holds.
    const tree = await g(['ls-tree', '-r', '-z', '--name-only', to], { cap: BIG });
    if (tree.code !== 0) return { why: FAILED };
    const inTarget = new Set(tree.out.toString('utf8').split('\0'));
    const put: string[] = [];
    /** New since the point: the only files in the way that the undo point is known to hold. */
    const added = new Set(diff.files.filter((f) => f.was === 'added').map((f) => f.path));
    // A checkout of `d/a.txt` would delete a file named `d`: one with no copy is not taken away for it.
    const blocked = (p: string): boolean => {
      const up = path.posix.dirname(p);
      if (up === '.') return false;
      const st = fs.lstatSync(path.join(cwd, up), { throwIfNoEntry: false });
      return st?.isDirectory() ? false : (!!st && (!added.has(up) || lost(up) || tooBig(st, s))) || blocked(up);
    };
    for (const f of diff.files) {
      if (f.was === 'added' || !inTarget.has(f.path) || alone.has(f.path)) continue;
      const at = placeOf(cwd, f.path);
      if (!at || blocked(f.path)) { refused.add(f.path); continue; }
      let st: fs.Stats | undefined;
      try { st = fs.lstatSync(at); } catch { /* not there: the checkout makes it */ }
      // A forced checkout would remove a folder in the way, with any kept file inside it.
      if (st?.isDirectory() && !st.isSymbolicLink()) {
        try { fs.rmdirSync(at); } catch { refused.add(f.path); continue; }
      }
      if (st && tooBig(st, s)) { kept.push(f.path); continue; } // as above: no copy of it is anywhere
      // Not in the undo point's tree, yet something is there (ignored by now, or under another case): there is no copy of it.
      if (st && !st.isDirectory() && f.was === 'removed') { kept.push(f.path); continue; }
      put.push(f.path);
    }
    // A non-zero exit means maybe partial: what is still different is read from the next snapshot, never from this exit.
    if (put.length) await g(['checkout', to, '--pathspec-from-file=-', '--pathspec-file-nul'], { stdin: Buffer.from(put.join('\0') + '\0'), timeoutMs: 60_000 });
    // 3. What still differs from the target and is not kept is `left`.
    const cur = await takeIn(shadow, cwd, 'preview', undefined, true);
    if ('why' in cur) return { why: UNCHECKED };
    const rest = await changedIn(shadow, cwd, to, cur.tree, BIG, Infinity);
    if ('why' in rest) return { why: UNCHECKED };
    // One a lower limit leaves out now was put back all the same.
    const after = await hadIn(g, cur.commit);
    if (!after) return { why: UNCHECKED };
    const over = largeIn(after);
    const keep = new Set([...kept, ...rest.files.filter((f) => f.was === 'removed' && over.has(f.path) && put.includes(f.path)).map((f) => f.path)]);
    return { left: [...new Set([...refused, ...rest.files.map((f) => f.path).filter((p) => !keep.has(p))])], kept };
  }

  const jobs = new Map<string, Array<{ sid: string; overlap: boolean }>>();

  async function pruneOne(shadow: string) {
    if (await usable()) return;
    if (copies.has(shadow)) return; // its objects have no ref yet, and gc would take them: the next prune does this folder
    clearLocks(shadow);
    const g = inShadow(shadow);
    const refs = async () => {
      const r = await g(['for-each-ref', '--format=%(refname) %(committerdate:unix)', 'refs/reins/']);
      return r.out.toString('utf8').split('\n').filter(Boolean).map((l) => ({ ref: l.slice(0, l.lastIndexOf(' ')), at: Number(l.slice(l.lastIndexOf(' ') + 1)) * 1000 }));
    };
    const cutoff = Date.now() - o.settings().keepDays * 86_400_000;
    const old = (await refs()).filter((r) => r.at <= cutoff);
    if (old.length) await g(['update-ref', '--stdin'], { stdin: Buffer.from(old.map((r) => `delete ${r.ref}\n`).join('')) });
    if ((await refs()).length === 0) { fs.rmSync(shadow, { recursive: true, force: true }); return; }
    await g(['gc', '--prune=now', '-q'], { timeoutMs: 300_000 });
  }

  return {
    take: (cwd, name, signal, restoring) => queue(shadowOf(cwd), () => takeIn(shadowOf(cwd), path.resolve(cwd), name, signal, restoring), { why: FAILED }),
    changed: (cwd, a, b) => queue<Result<{ files: PointFile[]; truncated?: true }>>(shadowOf(cwd), async () => (await usable() ? { why: (await usable())! } : toldIn(shadowOf(cwd), path.resolve(cwd), a, b)), { why: FAILED }),
    filePatch: (cwd, a, b, file) => queue<Result<{ patch: string; truncated?: true }>>(shadowOf(cwd), async () => {
      const bad = await usable();
      if (bad) return { why: bad };
      const r = await inShadow(shadowOf(cwd), path.resolve(cwd))(['diff-tree', '-p', '-r', '--no-renames', '--no-ext-diff', '--no-textconv', a, b, '--', file]);
      if (r.code !== 0 && !r.cut) return { why: 'Reins could not read that file from the restore points.' };
      return { patch: r.out.toString('utf8'), ...(r.cut ? { truncated: true as const } : {}) };
    }, { why: FAILED }),
    split,
    had: (cwd, commit) => queue<string[] | undefined>(shadowOf(cwd), async () => (await usable() ? undefined : hadIn(inShadow(shadowOf(cwd), path.resolve(cwd)), commit)), undefined),
    put: (cwd, to, current, since) => queue<Result<{ left: string[]; kept: string[] }>>(shadowOf(cwd), () => putIn(shadowOf(cwd), path.resolve(cwd), to, current, since), { why: FAILED }),
    begin(cwd, sid) {
      const key = keyOf(cwd);
      const list = jobs.get(key) ?? [];
      const mine = { sid, overlap: list.some((j) => j.sid !== sid) };
      if (mine.overlap) for (const j of list) if (j.sid !== sid) j.overlap = true;
      list.push(mine);
      jobs.set(key, list);
      return () => {
        const now = jobs.get(key)?.filter((j) => j !== mine) ?? [];
        if (now.length) jobs.set(key, now); else jobs.delete(key);
        return { overlap: mine.overlap };
      };
    },
    busy: (cwd) => (jobs.get(keyOf(cwd))?.length ?? 0) > 0,
    timeOf: (cwd, id) => {
      const shadow = shadowOf(cwd);
      if (!/^[0-9a-f]{4,64}$/.test(id)) return Promise.resolve(undefined);
      return queue<number | undefined>(shadow, async () => {
        if (!fs.existsSync(path.join(shadow, 'HEAD')) || (await usable())) return undefined;
        const r = await inShadow(shadow)(['log', '-1', '--format=%ct', id, '--']);
        const t = Number(r.out.toString('utf8').trim());
        return r.code === 0 && t > 0 ? t * 1000 : undefined;
      }, undefined);
    },
    async stop(closing) {
      if (closing) closed = true;
      const all = [...copies.values()];
      for (const c of all) c.ac.abort();
      await Promise.all(all.map((c) => c.ended));
    },
    async prune() {
      let shadows: string[];
      try { shadows = fs.readdirSync(dir).filter((n) => n.endsWith('.git')).map((n) => path.join(dir, n)); } catch { return; }
      for (const shadow of shadows) await queue(shadow, () => pruneOne(shadow), undefined);
    },
  };
}
