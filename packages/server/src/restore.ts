// Restore points: one shadow bare repo per folder under <home>/restore (spec 5.1, 5.4). The folder's own .git is never read or written.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MAX, parseNumstat } from './git-changes.js';
import { confine } from './loop/paths.js';
import type { PointFile, RestoreService, Snap } from './safety-types.js';
import type { RestoreSettings } from './settings.js';

const NO_GIT = 'Restore points need Git on this computer. This chat runs without them.';
const OLD_GIT = 'Restore points need Git 2.26 or newer on this computer. This chat runs without them.';
const FAILED = 'Restore points did not work on this computer. This chat runs without them.';
const PARTIAL = 'Some files could not be read when this point was taken. Restore leaves them as they are.';
const UNCHECKED = 'Files were put back, but Reins could not check the result.';
const LIST_MAX = 2000;
const BIG = 64 * 1024 * 1024;

/** `git version 2.26.0` or newer (the pathspec file options of `checkout` need 2.26). */
export function gitVersionOk(text: string): boolean {
  const m = /git version (\d+)\.(\d+)/.exec(text);
  return !!m && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 26));
}

interface Ran { code: number | null; out: Buffer; err: string; cut: boolean; timedOut: boolean; aborted: boolean; missing: boolean; nuls: number }
/** The most bytes of ignored paths a point records (a folder is one line). */
const HAD_BYTES = 256 * 1024;
interface Opts { stdin?: Buffer; timeoutMs?: number; signal?: AbortSignal; count?: boolean; limit?: number; cap?: number; errCap?: number }
/** Marks, in a point's recorded paths, a file git could not read then. No path in a repo starts with `//`. */
const UNREAD = '//unread:';
/** Answers whether `p` is one of the recorded paths, or lies in a recorded folder. */
function coveredBy(had: string[]): (p: string) => boolean {
  const names = new Set(had);
  const folders = had.filter((h) => h.endsWith('/'));
  return (p) => names.has(p) || folders.some((h) => p.startsWith(h));
}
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
  function gitEnv(): NodeJS.ProcessEnv {
    const env = { ...o.env() };
    const own = plat === 'win32' ? /^git_/i : /^GIT_/;
    for (const k of Object.keys(env)) if (own.test(k)) delete env[k];
    // LC_ALL: git's words are read below (`unable to index file`, `git version`), so they must be English.
    return { ...env, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'empty.gitconfig'), GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0' };
  }

  // cwd is <home>/restore, so a git.exe a job writes into the project is never found first (win32 looks in the child's cwd before PATH).
  const spawnGit = (args: string[], x: Opts): Promise<Ran> =>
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
        child = spawn(bin, args, { cwd: dir, env: gitEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch {
        r.missing = true;
        return resolve(r);
      }
      const onAbort = () => { r.aborted = true; child.kill(); };
      const timer = setTimeout(() => { r.timedOut = true; child.kill(); }, x.timeoutMs ?? 10_000);
      if (x.signal?.aborted) onAbort();
      else x.signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout!.on('data', (b: Buffer) => {
        if (x.count) {
          for (const byte of b) if (byte === 0) r.nuls++;
          if (x.limit !== undefined && r.nuls > x.limit && !r.cut) { r.cut = true; child.kill(); }
          return;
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

  const inShadow = (shadow: string, cwd?: string) => (args: string[], x: Opts = {}) =>
    spawnGit([`--git-dir=${shadow}`, ...(cwd ? [`--work-tree=${cwd}`] : []), ...cfg, ...args], x);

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

  // A killed add, update-ref or gc leaves *.lock files that would refuse every later call. Safe: this queue is the only user of the shadow.
  function clearLocks(shadow: string) {
    const sweep = (d: string, deep: boolean) => {
      let es: fs.Dirent[];
      try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (deep) sweep(p, true); } else if (e.name.endsWith('.lock')) { try { fs.rmSync(p, { force: true }); } catch { /* in use: the call that wanted it fails with words */ } }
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

  async function takeIn(shadow: string, cwd: string, name: string, signal?: AbortSignal): Promise<Result<Snap>> {
    const at = Date.now();
    const s = o.settings();
    const bad = await prepare(shadow, cwd);
    if (bad) return { why: bad };
    const g = inShadow(shadow, cwd);
    const secs = Math.round(s.waitMs / 1000);
    const slow = { why: `Taking a restore point took longer than ${secs} s, so this job has none.` };
    const ls = await g(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { count: true, limit: s.maxFiles, timeoutMs: s.waitMs, signal });
    if (ls.aborted) return { why: 'Taking a restore point was cancelled, so this job has none.' };
    if (ls.timedOut) return slow;
    if (ls.cut) {
      return { why: `This folder has more than ${s.maxFiles.toLocaleString('en-US')} files git does not ignore, so this job has no restore point. Add a .gitignore, or raise the limit in Settings.` };
    }
    if (ls.code !== 0) return { why: FAILED };
    // The ignored paths at the point (a folder is one line): put-back keeps them even when a clock that stepped back makes one look newer than `at`.
    const [add, ign] = await Promise.all([
      g(['add', '-A', '--ignore-errors'], { errCap: HAD_BYTES, timeoutMs: Math.max(1000, at + s.waitMs - Date.now()), signal }),
      g(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { cap: HAD_BYTES, timeoutMs: Math.max(1000, at + s.waitMs - Date.now()), signal }),
    ]);
    if (add.timedOut || add.aborted) {
      fs.rmSync(path.join(shadow, 'index.lock'), { force: true });
      return add.aborted ? { why: 'Taking a restore point was cancelled, so this job has none.' } : slow;
    }
    // A file git cannot read, or a nested repo with no commit, fails the add after the rest is staged: still a point, with words.
    const partial = add.code !== 0 && /^error:/m.test(add.err);
    if (add.code !== 0 && !partial) return { why: FAILED };
    const tree = await g(['write-tree']);
    if (tree.code !== 0) return { why: FAILED };
    const treeId = tree.out.toString('utf8').trim();
    // ponytail: past HAD_BYTES of ignored paths the list is left out and put-back falls back to birth times alone.
    const had = ign.code === 0 && !ign.cut ? ign.out.toString('utf8').split('\0').filter(Boolean) : [];
    // The files git could not read are recorded by name: put-back must not take them for new ones (an edit by rename gives a new birth time).
    for (const m of partial ? add.err.matchAll(/^error: unable to index file '(.+)'\r?$/gm) : []) had.push(UNREAD + m[1]!);
    // On stdin: the list can be longer than a Windows command line.
    const commit = await g(['commit-tree', treeId, '-F', '-'], { stdin: Buffer.from(`reins\n${had.length ? `\n${had.join('\n')}\n` : ''}`) });
    if (commit.code !== 0) return { why: FAILED };
    const commitId = commit.out.toString('utf8').trim();
    const ref = await g(['update-ref', `refs/reins/${name}`, commitId]);
    if (ref.code !== 0) return { why: FAILED };
    return { commit: commitId, tree: treeId, files: ls.nuls, at, ...(partial ? { partial: PARTIAL } : {}) };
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

  const split = (cwd: string, added: string[], since: number, had: string[] = []) => {
    const remove: string[] = [];
    const kept: string[] = [];
    const covered = coveredBy(had);
    for (const p of added) {
      if (covered(p) || covered(UNREAD + p)) { kept.push(p); continue; }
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

  /** The ignored paths recorded with a point (the commit message after its first line); none for an older point. */
  async function hadIn(g: ReturnType<typeof inShadow>, commit: string): Promise<string[]> {
    const r = await g(['log', '-1', '--format=%b', commit, '--']);
    return r.code === 0 ? r.out.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [];
  }

  async function putIn(shadow: string, cwd: string, to: string, current: string, since: number): Promise<Result<{ left: string[]; kept: string[] }>> {
    const bad = await prepare(shadow, cwd);
    if (bad) return { why: bad };
    const g = inShadow(shadow, cwd);
    const diff = await changedIn(shadow, cwd, to, current, BIG, Infinity);
    if ('why' in diff) return diff;
    if (diff.truncated) return { why: 'Too many files changed to put back at once.' };
    const had = await hadIn(g, to);
    // A file the undo point (`current`) could not read has no copy of what is on disk now: it is never deleted or written over.
    const lost = coveredBy(await hadIn(g, current));
    const noWayBack = new Set(diff.files.filter((f) => lost(UNREAD + f.path)).map((f) => f.path));
    const { remove, kept } = split(cwd, diff.files.filter((f) => f.was === 'added' && !noWayBack.has(f.path)).map((f) => f.path), since, had);
    // A file the point could not read may still be in its tree, as an earlier point left it: that old text is not put over it.
    // One deleted since (`removed`) has nothing to be put over, so it comes back.
    const covered = coveredBy(had);
    const unread = new Set([...noWayBack, ...diff.files.filter((f) => f.was === 'changed' && covered(UNREAD + f.path)).map((f) => f.path)]);
    kept.push(...unread);
    const refused = new Set<string>();
    // 1. Delete what is new since the point (only `remove`).
    for (const p of remove) {
      const at = placeOf(cwd, p);
      try {
        const st = at && fs.lstatSync(at);
        if (!at || !st || st.isDirectory()) throw new Error('not a file');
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
    for (const f of diff.files) {
      if (f.was === 'added' || !inTarget.has(f.path) || unread.has(f.path)) continue;
      const at = placeOf(cwd, f.path);
      if (!at) { refused.add(f.path); continue; }
      let st: fs.Stats | undefined;
      try { st = fs.lstatSync(at); } catch { /* not there: the checkout makes it */ }
      // A forced checkout would remove a folder in the way, with any kept file inside it.
      if (st?.isDirectory() && !st.isSymbolicLink()) {
        try { fs.rmdirSync(at); } catch { refused.add(f.path); continue; }
      }
      put.push(f.path);
    }
    // A non-zero exit means maybe partial: what is still different is read from the next snapshot, never from this exit.
    if (put.length) await g(['checkout', to, '--pathspec-from-file=-', '--pathspec-file-nul'], { stdin: Buffer.from(put.join('\0') + '\0'), timeoutMs: 60_000 });
    // 3. What still differs from the target and is not kept is `left`.
    const cur = await takeIn(shadow, cwd, 'preview');
    if ('why' in cur) return { why: UNCHECKED };
    const rest = await changedIn(shadow, cwd, to, cur.tree, BIG, Infinity);
    if ('why' in rest) return { why: UNCHECKED };
    const keep = new Set(kept);
    return { left: [...new Set([...refused, ...rest.files.map((f) => f.path).filter((p) => !keep.has(p))])], kept };
  }

  const jobs = new Map<string, Array<{ sid: string; overlap: boolean }>>();

  async function pruneOne(shadow: string) {
    if (await usable()) return;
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
    take: (cwd, name, signal) => queue(shadowOf(cwd), () => takeIn(shadowOf(cwd), path.resolve(cwd), name, signal), { why: FAILED }),
    changed: (cwd, a, b) => queue<Result<{ files: PointFile[]; truncated?: true }>>(shadowOf(cwd), async () => (await usable() ? { why: (await usable())! } : changedIn(shadowOf(cwd), path.resolve(cwd), a, b)), { why: FAILED }),
    filePatch: (cwd, a, b, file) => queue<Result<{ patch: string; truncated?: true }>>(shadowOf(cwd), async () => {
      const bad = await usable();
      if (bad) return { why: bad };
      const r = await inShadow(shadowOf(cwd), path.resolve(cwd))(['diff-tree', '-p', '-r', '--no-renames', '--no-ext-diff', '--no-textconv', a, b, '--', file]);
      if (r.code !== 0 && !r.cut) return { why: 'Reins could not read that file from the restore points.' };
      return { patch: r.out.toString('utf8'), ...(r.cut ? { truncated: true as const } : {}) };
    }, { why: FAILED }),
    split,
    had: (cwd, commit) => queue<string[]>(shadowOf(cwd), async () => (await usable() ? [] : hadIn(inShadow(shadowOf(cwd), path.resolve(cwd)), commit)), []),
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
    async prune() {
      let shadows: string[];
      try { shadows = fs.readdirSync(dir).filter((n) => n.endsWith('.git')).map((n) => path.join(dir, n)); } catch { return; }
      for (const shadow of shadows) await queue(shadow, () => pruneOne(shadow), undefined);
    },
  };
}
