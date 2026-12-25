// Read-only git for the Changes view. No shell, the child env the caller gives, and no program a repo's own config names.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface FileChange { path: string; add: number | null; del: number | null; untracked?: true }
export interface Changes { base: string; files: FileChange[]; truncated?: true }

export const MAX =2 * 1024 * 1024;
// A repo's config must not run a program from a read route: no fsmonitor hook, no external diff, no textconv filter.
const SAFE = ['-c', 'core.fsmonitor=false'];
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--relative'];

// A -z listing ends every record with NUL, so the piece after the last NUL is '' or a record the buffer cut: dropped either way.
const records = (z: string) => z.split('\0').slice(0, -1);
const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : null);

export function parseNumstat(z: string): FileChange[] {
  const out: FileChange[] = [];
  for (const r of records(z)) {
    const a = r.indexOf('\t');
    const b = r.indexOf('\t', a + 1);
    if (a < 0 || b < 0) continue;
    out.push({ path: r.slice(b + 1), add: num(r.slice(0, a)), del: num(r.slice(a + 1, b)) });
  }
  return out;
}

export const parseOthers = (z: string): FileChange[] => records(z).filter(Boolean).map((path) => ({ path, add: null, del: null, untracked: true as const }));

interface Ran { ok: boolean; out: string; cut: boolean }
const run = (cwd: string, args: string[], env: NodeJS.ProcessEnv, maxBuffer: number): Promise<Ran> =>
  new Promise((resolve) => {
    execFile('git', [...SAFE, ...args], { cwd, env, windowsHide: true, timeout: 10_000, maxBuffer, encoding: 'utf8' }, (err, stdout) => {
      // `diff --no-index` exits 1 when the files differ: that is its answer.
      if (!err || (args.includes('--no-index') && (err as { code?: unknown }).code === 1)) return resolve({ ok: true, out: stdout, cut: false });
      // Over the buffer is a cut reply, not a failure: what arrived is real.
      if ((err as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve({ ok: true, out: String(stdout ?? ''), cut: true });
      resolve({ ok: false, out: '', cut: false });
    });
  });

/** The changed files against `base`. Not a git folder, or a folder that is gone: no base and no files. */
export async function changesOf(cwd: string, base: string, env: NodeJS.ProcessEnv, o: { maxBuffer?: number } = {}): Promise<Changes> {
  const max = o.maxBuffer ?? MAX;
  if (!(await run(cwd, ['rev-parse', '--is-inside-work-tree'], env, max)).ok) return { base: '', files: [] };
  const diff = () => run(cwd, [...DIFF, '--numstat', '-z', base, '--'], env, max);
  const [first, others] = await Promise.all([diff(), run(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], env, max)]);
  let tracked = first;
  // A repo with no commits has no HEAD to diff against: its staged files are diffed against the empty tree (git knows its name, and SHA-256 repos have another).
  if (!tracked.ok && base === 'HEAD' && !(await run(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], env, max)).ok) {
    const empty = await run(cwd, ['hash-object', '-t', 'tree', '/dev/null'], env, max);
    if (empty.ok) { base = empty.out.trim(); tracked = await diff(); }
  }
  return { base, files: [...parseNumstat(tracked.out), ...parseOthers(others.out)], ...(tracked.cut || others.cut ? { truncated: true as const } : {}) };
}

/** The diff of one file of the list. `file` comes after `--`, so a name that looks like an option is a path. */
export async function diffOf(cwd: string, base: string, env: NodeJS.ProcessEnv, file: string, o: { maxBuffer?: number } = {}): Promise<{ diff: string; truncated?: true }> {
  const r = await run(cwd, [...DIFF, base, '--', file], env, o.maxBuffer ?? MAX);
  return { diff: r.out, ...(r.cut ? { truncated: true as const } : {}) };
}

/** A new file as a diff against nothing: all its lines added. A link shows as its target's name, never the target's content. */
export async function newFileOf(cwd: string, env: NodeJS.ProcessEnv, file: string, o: { maxBuffer?: number } = {}): Promise<{ diff: string; truncated?: true }> {
  const r = await run(cwd, ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--', '/dev/null', file], env, o.maxBuffer ?? MAX);
  return { diff: r.out, ...(r.cut ? { truncated: true as const } : {}) };
}

/** The checked-out branch, none when detached, not a repo, or gone. Read from git's own HEAD file: starting git takes about 0.2 s on Windows, and the Agents page asks for every folder. */
export async function branchOf(cwd: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  try {
    for (let dir = await fs.realpath(cwd); ; dir = path.dirname(dir)) {   // throws when the folder is gone
      const dot = path.join(dir, '.git');
      const st = await fs.stat(dot).catch(() => undefined);
      if (!st) {
        if (await fs.stat(path.join(dir, 'HEAD')).catch(() => undefined)) break;   // inside a bare repo or a .git folder
        if (dir === path.dirname(dir)) return undefined;
        continue;
      }
      // a worktree or a submodule: `.git` is a file that names the folder
      const at = st.isDirectory() ? dot : path.resolve(dir, /^gitdir: (.+)$/m.exec(await fs.readFile(dot, 'utf8'))![1]!.trim());
      const head = (await fs.readFile(path.join(at, 'HEAD'), 'utf8')).trim();
      if (/^[0-9a-f]{40,64}$/.test(head)) return undefined;
      const name = /^ref: refs\/heads\/(.+)$/.exec(head)?.[1];
      if (name && name !== '.invalid') return name;   // `.invalid`: a newer store that keeps the name elsewhere
      break;
    }
  } catch { /* anything unusual: git knows */ }
  const r = await run(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], env, 4096);
  return r.ok && r.out.trim() ? r.out.trim() : undefined;
}
