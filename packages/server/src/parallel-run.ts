// The git half of a parallel run (worktrees, merge, gate, clean), moved from scripts/parallel.mjs and made async so no session's stream stalls on a git call.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { runCommand } from './commands.js';
import { JobCancelled } from './job-queue.js';
import type { Job } from './job-queue.js';
import type { Runner } from './mods/types.js';
import { under } from './session.js';

import type { ParallelJob, ParallelJobTask, ParallelPatch } from './store.js';
export type { ParallelJob, ParallelJobTask, ParallelPatch, ParallelPhase } from './store.js';

export interface GitDeps { env: () => NodeJS.ProcessEnv; signal: AbortSignal }
/** `job` is required, so no run path can start a command without the limiter. */
export interface RunDeps extends GitDeps { save(patch: ParallelPatch): void; timeoutMs?: number; job<T>(j: Pick<Job<T>, 'name' | 'weight' | 'group' | 'ahead' | 'work'>): Promise<T>; runner?(id: string): Runner | undefined }
export type CheckResult = Awaited<ReturnType<typeof runCommand>> & { flaky?: string[]; accepted?: Record<string, string> };

// ponytail: one timeout for install and gate; a field when a repo's gate passes an hour.
const JOB_MS = 60 * 60_000;
// Instruction files that git ignores but an agent needs. Not hook or tool-config folders: a copy of those would run in every worktree.
const IGNORED_BUT_NEEDED = ['AGENTS.md', 'CLAUDE.md', 'CONTEXT.md', 'KNOWL.md', '.reins/MEMORY.md'];
// Ends a signing prompt or a stuck hook, which nobody could cancel.
const GIT_MS = 5 * 60_000;

const execFileP = promisify(execFile);
/** Async, never spawnSync: `git worktree add` on a big repo would stall every session's stream. */
export const git = async (cwd: string, args: string[], d: GitDeps, o: { noSignal?: true; maxBuffer?: number } = {}): Promise<string> =>
  (await execFileP('git', args, { cwd, env: d.env(), windowsHide: true, encoding: 'utf8', timeout: GIT_MS, ...(o.maxBuffer ? { maxBuffer: o.maxBuffer } : {}), ...(o.noSignal ? {} : { signal: d.signal }) })).stdout.trim();

const lines = (s: string) => s.split('\n').filter(Boolean);
export const last20 = (s: string) => s.trimEnd().split(/\r?\n/).slice(-20).join('\n');

export async function repoOf(cwd: string, d: GitDeps): Promise<string> {
  return path.resolve(await git(cwd, ['rev-parse', '--show-toplevel'], d)); // git prints forward slashes on Windows
}

/** Throws with the file list when the tree is not clean: a worktree starts from HEAD, so uncommitted edits would be invisible to it. */
export async function preflight(repo: string, d: GitDeps): Promise<{ branch: string; head: string }> {
  const dirty = await git(repo, ['status', '--porcelain'], d);
  if (dirty) throw new Error(`The working tree is not clean; commit or stash first:\n${dirty}`);
  return { branch: await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], d), head: await git(repo, ['rev-parse', 'HEAD'], d) };
}

export const MERGE_WORDS = 'Git is in the middle of combining changes. Ask the AI in a chat to "finish the git merge", then come back.';
export const NAME_WORDS = 'Git does not know your name yet. Ask the AI in a chat to "set my git name and email", then come back.';
export const MOVED_WORDS = 'The changes moved since you looked. Check the list and try again.';
// Secret-looking or bulky paths that `git add -A` would take when the folder has no .gitignore for them. `.env.example` and its kin are fine.
const NOT_FOR_GIT = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519))$|(^|\/)node_modules(\/|$)/i; // node_modules anywhere: the list shows every untracked file

/** The changed paths of the repo, as git's machine format gives them (no quoting, a rename gives its new name), and whether any entry is unmerged. */
export async function dirtyOf(repo: string, d: GitDeps): Promise<{ paths: string[]; unmerged: boolean }> {
  const parts = (await git(repo, ['-c', 'core.quotePath=false', 'status', '--porcelain=v2', '-z', '--untracked-files=all'], d)).split('\0');
  const paths: string[] = [];
  let unmerged = false;
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    if (e[0] === '1') paths.push(e.split(' ').slice(8).join(' '));
    else if (e[0] === '2') { paths.push(e.split(' ').slice(9).join(' ')); i++; } // the old name follows as its own entry
    else if (e[0] === 'u') { unmerged = true; paths.push(e.split(' ').slice(10).join(' ')); }
    else if (e[0] === '?') paths.push(e.slice(2));
  }
  return { paths, unmerged };
}

/** Saves the user's own work as one commit before a run: `files` is the list they were shown. Returns the refusal words, or undefined when saved. Nothing is pushed. */
export async function saveWork(repo: string, files: string[], d: GitDeps): Promise<string | undefined> {
  for (const f of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD']) {
    if (fs.existsSync(path.resolve(repo, await git(repo, ['rev-parse', '--git-path', f], d)))) return MERGE_WORDS;
  }
  const dirty = await dirtyOf(repo, d);
  if (dirty.unmerged) return MERGE_WORDS;
  const now = [...dirty.paths].sort(), shown = [...files].sort();
  if (now.length !== shown.length || now.some((p, i) => p !== shown[i])) return MOVED_WORDS;
  const secret = now.filter((p) => NOT_FOR_GIT.test(p));
  if (secret.length) return `Some of these should not go into git: ${secret.slice(0, 5).join(', ')}. Ask the AI in a chat to "add a .gitignore for secrets and node_modules", then come back.`;
  if (!now.length) return undefined;
  const email = await git(repo, ['config', 'user.email'], d).catch(() => '');
  if (!email) return NAME_WORDS;
  try {
    await git(repo, ['add', '-A'], d);
    await git(repo, ['commit', '-q', '-m', 'Saved by Reins before running tasks'], d);
  } catch (e) {
    const out = String((e as { stderr?: string }).stderr || (e as { stdout?: string }).stdout || (e as Error).message);
    return `Could not save: ${out.trim().split(/\r?\n/).at(-1)}`;
  }
  return undefined;
}

/** The wave run's own branch, added last to the tasks of `addWorktrees`. Its slug holds a dot, which no task slug can. */
export const RUN_BRANCH = { name: 'run branch', slug: '.run', playbook: '' };

/** One worktree per task on a flat branch name (a/b next to a would collide) from HEAD, one at a time (git locks .git/worktrees). Each one is saved as soon as it exists. */
export async function addWorktrees(repo: string, folder: string, id: string, tasks: Array<{ name: string; slug: string; playbook: string; prompt?: string; model?: string; effort?: string; needs?: string[]; files?: string[] }>, copy: string[], d: RunDeps): Promise<ParallelJobTask[]> {
  const soFar: ParallelJobTask[] = [];
  const realRepo = fs.realpathSync.native(repo);
  for (const [i, t] of tasks.entries()) {
    // a copy named after its task (`.../regex`) reads to the model as "already inside regex/", and it wrote regex/index.js as index.js: copies get plain numbered names
    const branch = `par-${id}-${t.slug}`, dir = path.join(folder, t.slug.startsWith('.') ? t.slug : `copy-${i + 1}`);
    await git(repo, ['worktree', 'add', '-b', branch, dir, 'HEAD'], d);
    soFar.push({ name: t.name, branch, dir, playbook: t.playbook, ...(t.prompt === undefined ? {} : { prompt: t.prompt }), ...(t.model === undefined ? {} : { model: t.model }), ...(t.effort === undefined ? {} : { effort: t.effort }), ...(t.needs === undefined ? {} : { needs: t.needs }), ...(t.files === undefined ? {} : { files: t.files }) });
    d.save({ job: { tasks: [...soFar] } }); // a failure or a kill from here on leaves no worktree off the record
    for (const f of [...IGNORED_BUT_NEEDED, ...copy, t.playbook]) {
      const from = path.join(repo, f), to = path.join(dir, f);
      if (!fs.existsSync(from) || fs.existsSync(to)) continue;
      if (!under(fs.realpathSync.native(from), realRepo)) throw new Error(`${f} is outside the repo.`); // a link in the repo can lead out of it
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.cpSync(from, to, { recursive: true });
    }
  }
  return soFar;
}

/** True while a merge is open in the folder. */
const merging = (dir: string, d: GitDeps) => git(dir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], d, { noSignal: true }).then(() => true, () => false);

/**
 * The files that clashed in a merge of the task's own branch and still hold conflict markers at its tip, whoever committed them. Read from the merge commits
 * that `base` lacks, so a restart loses nothing. A marker line that a side of the merge already had is the file's own text (a doc or a test about merges). `=======` alone is no marker: it also underlines a heading.
 */
async function markersLeft(t: ParallelJobTask, base: string, d: GitDeps): Promise<string[]> {
  const marks = async (rev: string, file: string): Promise<string[]> => {
    try {
      return lines(await git(t.dir, ['--literal-pathspecs', 'grep', '-hI', '--no-line-number', '--no-column', '--no-color', '-E', '-e', '^(<{7}|[|]{7}|>{7})([[:space:]]|$)', rev, '--', file], d)).map((l) => l.trimEnd());
    } catch (e) {
      if ((e as { code?: unknown }).code === 1) return []; // git's answer "none"
      throw e;
    }
  };
  const left = new Set<string>();
  for (const m of lines(await git(t.dir, ['rev-list', '--merges', '--parents', `${base}..${t.branch}`], d))) {
    const [sha, ...sides] = m.split(' ');
    // Only the files that differ from every side: a clash is always one of them.
    for (const f of (await git(t.dir, ['diff-tree', '-c', '-r', '--no-commit-id', '--name-only', '-z', sha!], d)).split('\0').filter(Boolean)) {
      const now = await marks(t.branch, f);
      if (!now.length) continue;
      const own = new Set((await Promise.all(sides.map((s) => marks(s, f)))).flat());
      if (now.some((l) => !own.has(l))) left.add(f);
    }
  }
  return [...left];
}

/** Commits whatever the agent left in the worktree, and finishes a merge that is open there. Returns the changed files (empty: nothing staged). */
export async function commitAll(task: ParallelJobTask, d: RunDeps): Promise<string[]> {
  await git(task.dir, ['add', '-A'], d);
  const files = lines(await git(task.dir, ['diff', '--cached', '--name-only'], d));
  // A clash solved with the task's own text stages nothing, and the merge must still be finished.
  if (files.length || await merging(task.dir, d)) await git(task.dir, ['commit', '-q', '-m', `parallel: ${task.name}\n\nParallel-Task: ${task.name}`], d);
  return files;
}

/** True when the task has commits (its branch moved past the start commit) and they are already inside the main folder's branch: a second Merge after a failed gate finds its tasks like this. A task that changed nothing is not merged. */
export async function alreadyMerged(repo: string, task: ParallelJobTask, head: string, d: RunDeps): Promise<boolean> {
  try {
    if (await git(repo, ['rev-parse', task.branch], d) === head) return false;
    await git(repo, ['merge-base', '--is-ancestor', task.branch, 'HEAD'], d);
    return true;
  } catch { return false; }
}

type Clash = { task: string; files: string[]; why: string };
/** What git or a hook said. Git's advice on how to go on is dropped: the merge is undone. */
const gitSaid = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message).split(/\r?\n/).filter((l) => l.trim() && !/^(hint:|Not committing merge)/.test(l)).join('\n').trim();
const clashWords = (c: Clash, stuck?: string) => `${c.files.length ? `Conflict in ${c.task}: ${c.files.join(', ')}.` : `${c.task} was not merged. Git said: ${c.why.replace(/\.$/, '')}.`} ${stuck === undefined ? (c.files.length ? 'The merge was aborted.' : 'The folder is as it was.') : `The merge could not be undone, so the folder is still in the middle of it: ${stuck.replace(/\.$/, '')}. ${MERGE_WORDS}`}`;

/** Undoes the merge Reins just started in `repo`. Git keeps edits that are not staged, and refuses when it cannot; it is never forced. */
async function undoMerge(repo: string, branch: string, clashed: boolean, d: GitDeps): Promise<string | undefined> {
  const run = (...a: string[]) => git(repo, a, d, { noSignal: true });
  const names = async (...a: string[]) => (await run('diff', '--name-only', '--no-renames', '-z', ...a)).split('\0').filter(Boolean);
  try {
    if (!clashed) { // a hook ran: what is staged and is not the merge's own result came from someone else, and the abort would delete it
      const made = lines(await run('merge-tree', '--write-tree', 'HEAD', branch))[0]!;
      const others = await names('--cached', made);
      const ours = new Set(await names('HEAD', made));
      const mixed = others.filter((f) => ours.has(f));
      if (mixed.length) return `${mixed.join(', ')} changed while the merge was going`;
      if (others.length) await run('--literal-pathspecs', 'reset', '-q', '--', ...others);
    }
    await run('merge', '--abort');
    return undefined;
  } catch (e) { return gitSaid(e); }
}

/**
 * Merges the task branches into the main folder one at a time, in order. On the first one that clashes or is refused (a commit hook, a file in the way): undo it, say why, stop.
 * `stuck`: why it could not be undone. A kill does not reach these git calls: it could leave index.lock or a half merge.
 */
export async function mergeInOrder(repo: string, tasks: ParallelJobTask[], d: RunDeps): Promise<{ merged: string[]; conflict?: Clash; stuck?: string }> {
  const merged: string[] = [];
  for (const t of tasks) {
    if (d.signal.aborted) break;
    const before = await merging(repo, d); // a merge of the owner's own, which a clean status does not show: never undone here
    try {
      await git(repo, ['merge', '--no-ff', '-q', '-m', `parallel: merge ${t.name}`, t.branch], d, { noSignal: true });
      merged.push(t.name);
    } catch (e) {
      const files = before ? [] : lines(await git(repo, ['diff', '--name-only', '--diff-filter=U'], d, { noSignal: true }));
      const stuck = !before && await merging(repo, d) ? await undoMerge(repo, t.branch, files.length > 0, d) : undefined;
      // Git can fail after the merge commit was made (a hook that runs after it and hangs): then it did land.
      if (stuck === undefined && await git(repo, ['merge-base', '--is-ancestor', t.branch, 'HEAD'], d, { noSignal: true }).then(() => true, () => false)) { merged.push(t.name); continue; }
      return { merged, conflict: { task: t.name, files, why: files.length ? '' : gitSaid(e) || 'the merge commit was refused' }, ...(stuck === undefined ? {} : { stuck }) };
    }
  }
  return { merged };
}

/** The install command, in every worktree at once. A worktree must not share node_modules with the main checkout. */
export async function installAll(job: ParallelJob, d: RunDeps): Promise<void> {
  const cmd = job.install;
  if (!cmd) return;
  // Every install settles before the first failure (in task order) is thrown: no install is left running under a Clean, and the words do not depend on timing.
  const done = await Promise.allSettled(job.tasks.map(async (t) => {
    const r = await d.job({ name: `install ${t.name}`, work: () => runCommand(cmd, { cwd: t.dir, env: d.env, timeoutMs: d.timeoutMs ?? JOB_MS, signal: d.signal }) });
    if (r.exitCode !== 0) throw new Error(`task ${t.name}: install failed:\n${last20(r.stdout)}`);
  }));
  const bad = done.find((x): x is PromiseRejectedResult => x.status === 'rejected');
  if (bad) throw bad.reason;
}

// A file name from test output reaches a shell: no space, no leading dash, no `..`.
const SAFE_FILE = /^(?!-)(?!.*\.\.)[\w./@+-]+$/;
const KEEP = 256 * 1024;
const slash = (s: string) => s.replace(/\\/g, '/');
const sameFile = (a: string, b: string) => { a = slash(a); b = slash(b); return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`); };

/** The failing files the owner accepted: file to reason. A `test` entry takes a file only when ALL its failing tests are listed. */
function acceptedOf(list: ParallelJob['expectFail'], files: string[], testsOf: (f: string) => string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of files) {
    const byFile = list?.find((e) => e.file && sameFile(e.file, f));
    if (byFile) { out[f] = byFile.reason; continue; }
    const names = testsOf(f);
    const hits = names.map((n) => list?.find((e) => e.test === n));
    if (names.length && hits.every(Boolean)) out[f] = hits[0]!.reason;
  }
  return out;
}

/** The merge check. Red: the files that failed run alone when the runner proves the list whole, else the whole check once more. Undefined after an abort: save nothing, the phase stays. */
export async function checkIn(job: ParallelJob, cwd: string, name: string, d: RunDeps, extra?: { ahead?: boolean }): Promise<CheckResult | undefined> {
  let all = '';
  const keep = (s: string) => { all += s; if (all.length > 2 * KEEP) all = all.slice(-KEEP); };
  const gate = (n: string, cmd: string, onOutput?: (s: string) => void) => d.job({ name: n, weight: job.gateWeight, ...extra, work: () => runCommand(cmd, { cwd, env: d.env, timeoutMs: d.timeoutMs ?? JOB_MS, signal: d.signal, onOutput }) });
  const g = await gate(name, job.gate!, keep);
  if (d.signal.aborted) return undefined;
  if (g.exitCode === 0) return g;
  const r = job.runner ? d.runner?.(job.runner) : undefined;
  let plan: Array<{ file: string; weight?: number; group?: string; cmd: string }> | undefined;
  let accepted: Record<string, string> = {};
  let rest: string[] = [];
  // runCommand adds the timeout marker to the result only, so a timed out check never parses.
  if (r && !g.stdout.includes('[Reins: timed out')) {
    try {
      const files = r.failed(all);
      if (files.length && files.every((f) => SAFE_FILE.test(f))) {
        accepted = acceptedOf(job.expectFail, files, (f) => r.tests?.(all, f) ?? []);
        rest = files.filter((f) => !(f in accepted));
        const planned = r.jobs(rest);
        plan = rest.map((file) => { const p = planned.find((x) => x.file === file); return { file, weight: p?.weight, group: p?.group, cmd: r.one(file) }; });
      }
    } catch { plan = undefined; } // a mod's throw costs the runner, not the check
  }
  if (!plan) {
    // A load flake passes alone: the retry is the user's own command, once.
    const again = await gate(`${name} retry`, job.gateRetry ?? job.gate!);
    return d.signal.aborted ? undefined : again;
  }
  const outs = await Promise.all(plan.map((j) => d.job({ name: `${name} alone ${j.file}`, weight: j.weight, group: j.group, ...extra, work: () => runCommand(j.cmd, { cwd, env: d.env, timeoutMs: d.timeoutMs ?? JOB_MS, signal: d.signal }) })));
  if (d.signal.aborted) return undefined;
  const hard = rest.filter((_, i) => outs[i]!.exitCode !== 0);
  if (hard.length) return { exitCode: 1, stdout: hard.map((f) => `${f}:\n${outs[rest.indexOf(f)]!.stdout}`).join('\n'), stderr: '', flaky: rest.filter((f) => !hard.includes(f)), accepted };
  return { ...g, exitCode: 0, flaky: rest, accepted };
}
/** A wave task's first step: the run branch tip, then the install on top of it (skipped when the folder is installed at its tip). Returns `job.merged` read right after the merge, for `basedOn`. Throws `JobCancelled` when aborted. */
export async function catchUp(read: () => ParallelJob, t: ParallelJobTask, signal: AbortSignal, d: RunDeps): Promise<string[]> {
  const tip = read().runBranch!.branch;
  try { await git(t.dir, ['merge', '--ff-only', '-q', tip], d, { noSignal: true }); } catch {
    await git(t.dir, ['reset', '--hard', '-q', tip], d, { noSignal: true }); // a retry that diverged; the task never started
  }
  const based = read().merged;
  await installIn(read, t, signal, d);
  return based;
}

/** The abort check, then the install command in the task's folder, skipped when the folder is installed at its tip. Throws `JobCancelled` when aborted. */
async function installIn(read: () => ParallelJob, t: ParallelJobTask, signal: AbortSignal, d: RunDeps): Promise<void> {
  if (signal.aborted) throw new JobCancelled();
  const job = read();
  const cmd = job.install;
  if (!cmd) return;
  const at = job.installed?.[t.name];
  if (at && at === (await git(t.dir, ['rev-parse', 'HEAD'], d, { noSignal: true }))) return;
  const r = await runCommand(cmd, { cwd: t.dir, env: d.env, timeoutMs: d.timeoutMs ?? JOB_MS, signal });
  if (signal.aborted) throw new JobCancelled();
  if (r.exitCode !== 0) throw new Error(`task ${t.name}: install failed:\n${last20(r.stdout)}`);
}

/** Before a fix turn: the task's work committed, the last checked tip merged into its branch, the install. A conflict is left for the lane to report. Throws `JobCancelled` when aborted. */
export async function refreshTask(read: () => ParallelJob, t: ParallelJobTask, signal: AbortSignal, d: RunDeps): Promise<void> {
  await commitAll(t, d);
  const job = read();
  // The tip may be under check: its `before` is the last tip that was checked.
  const ref = job.checking?.before ?? job.runBranch!.branch;
  // A clash is left in the folder as conflict markers, for the fix turn to resolve: commitAll then finishes the merge, and landTask keeps it out while markers are left.
  await git(t.dir, ['merge', '--no-ff', '-q', '-m', 'parallel: merge the run branch', ref], d, { noSignal: true }).catch(() => undefined);
  await installIn(read, t, signal, d);
}

/** Drops a half merge of a kill and what the last check left in the run branch. */
export async function tidyRun(job: ParallelJob, d: GitDeps): Promise<void> {
  const dir = job.runBranch!.dir;
  await git(dir, ['reset', '--hard', '-q', 'HEAD'], d, { noSignal: true });
  await git(dir, ['clean', '-fdq'], d, { noSignal: true });
}

export const MOVED_TIP_WORDS = "The main project's branch (or the run branch) moved while the run was going, so Reins stopped merging. Check it, then Merge.";

/** One step of the lane: merge a task into the run branch. `job` is a fresh read. 'stopped' leaves `checking` set, or the run `failed` with the moved-branch words. */
export async function landTask(job: ParallelJob, t: ParallelJobTask, end: string | undefined, d: RunDeps): Promise<'kept out' | 'merged' | 'stopped'> {
  const dir = job.runBranch!.dir;
  const keep = (why: string) => d.save({ job: { notMerged: [...job.notMerged, { name: t.name, why }], checking: undefined } });
  await tidyRun(job, d);
  if (end !== 'run_finished') { keep(end ?? 'never ran'); return 'kept out'; }
  await commitAll(t, d);
  try { await git(dir, ['merge-base', '--is-ancestor', t.branch, 'HEAD'], d); keep('no changes'); return 'kept out'; } catch (e) {
    if ((e as { code?: unknown }).code !== 1) throw e; // exit 1 is the answer "no"; anything else is a real failure
  }
  const before = await git(dir, ['rev-parse', 'HEAD'], d);
  // The main branch and the run branch must be where the run left them: a task's shell shares both with this repo.
  await checkMain(job, d);
  if (await git(job.repo, ['rev-parse', 'HEAD'], d) !== job.head || before !== (job.tip ?? job.head)) {
    d.save({ phase: 'failed', job: { words: MOVED_TIP_WORDS } });
    return 'stopped';
  }
  // Treated like a failed check: the fix loop sends the task back with the clash to resolve, instead of dropping its work.
  const sendBack = (words: string) => d.save({ job: { notMerged: [...job.notMerged, { name: t.name, why: 'check failed, undone' }], failures: { ...job.failures, [t.name]: words }, checking: undefined } });
  const left = await markersLeft(t, before, d);
  if (left.length) {
    sendBack(`Conflict markers (<<<<<<<, =======, >>>>>>>) are still in: ${left.join(', ')}. The work was not merged. Resolve them keeping both sides' changes, take the marker lines out, then run the tests.`);
    return 'kept out';
  }
  d.save({ job: { checking: { task: t.name, before } } }); // BEFORE the merge: a kill between the two is read back from `before`
  const r = await mergeInOrder(dir, [t], d);
  if (r.conflict) {
    sendBack(!r.conflict.files.length ? `Git refused the merge, so the work was not merged. Git said:\n${r.conflict.why}` : `Merge conflict with the other tasks' work in: ${r.conflict.files.join(', ')}. The run branch is merged into this folder and the clashing files hold conflict markers (<<<<<<<, =======, >>>>>>>). Resolve them keeping both sides' changes, then run the tests.`);
    return 'kept out';
  }
  if (!r.merged.length) return 'stopped';
  d.save({ job: { merged: [...job.merged, t.name], tip: await git(dir, ['rev-parse', 'HEAD'], d, { noSignal: true }) } }); // the check may undo it: undoTask puts `before` back
  return 'merged';
}

/** Resets the run branch to before the merge. Not a revert: a later merge of the same branch must bring the whole branch again. */
export async function undoTask(job: ParallelJob, t: ParallelJobTask, output: string, d: RunDeps): Promise<void> {
  await git(job.runBranch!.dir, ['reset', '--hard', '-q', job.checking!.before], d, { noSignal: true });
  d.save({ job: { merged: job.merged.filter((n) => n !== t.name), notMerged: [...job.notMerged, { name: t.name, why: 'check failed, undone' }], failures: { ...job.failures, [t.name]: output }, checking: undefined, tip: job.checking!.before } });
}

/** Throws when the main folder is dirty or off its branch. Saves nothing. */
async function checkMain(job: ParallelJob, d: RunDeps): Promise<void> {
  const changed = await git(job.repo, ['status', '--porcelain'], d);
  if (changed) throw new Error(`The main tree changed while merging:\n${changed}`);
  if (await git(job.repo, ['rev-parse', '--abbrev-ref', 'HEAD'], d) !== job.branch) throw new Error(`The main folder is no longer on branch ${job.branch}.`);
}
/**
 * Commits every finished task, merges in order, stops on the first conflict, then runs the gate (and its retry once).
 * `ends` maps a task name to its end row type (`run_finished`, `run_stopped`) or undefined. Anything thrown goes up to the caller.
 */
export async function mergeRun(job: ParallelJob, ends: Record<string, string | undefined>, d: RunDeps): Promise<void> {
  d.save({ phase: 'merging', job: { words: '', conflict: undefined, gateResult: 'not run' } });
  // Once, whatever there is to merge: a rerun with nothing left must not gate someone's edits or another branch.
  await checkMain(job, d);

  const ready: ParallelJobTask[] = [], notMerged: Array<{ name: string; why: string }> = [], done: string[] = [], marked: string[] = [];
  for (const t of job.tasks) {
    if (ends[t.name] !== 'run_finished') { notMerged.push({ name: t.name, why: ends[t.name] ?? 'never ran' }); continue; }
    const files = await commitAll(t, d);
    const left = await markersLeft(t, job.head, d);
    if (left.length) { marked.push(t.name); notMerged.push({ name: t.name, why: `conflict markers are still in ${left.join(', ')}` }); }
    else if (files.length) ready.push(t);
    else if (await alreadyMerged(job.repo, t, job.head, d)) done.push(t.name);
    else if (await git(job.repo, ['rev-parse', t.branch], d) === job.head) notMerged.push({ name: t.name, why: 'no changes' });
    else ready.push(t); // committed by an earlier Merge, then stopped by a conflict or a kill
  }
  const r = await mergeInOrder(job.repo, ready, d);
  if (d.signal.aborted) return;
  const merged = [...done, ...r.merged];
  for (const t of ready) if (!r.merged.includes(t.name)) notMerged.push({ name: t.name, why: t.name !== r.conflict?.task ? 'after conflict' : r.conflict.files.length ? 'conflict' : 'merge refused' });
  if (r.conflict) {
    d.save({ phase: 'failed', job: { merged, notMerged, conflict: r.conflict, gateResult: 'not run', words: clashWords(r.conflict, r.stuck) } });
    return;
  }
  // A task kept out for its markers can still come in: not `done`, so Merge works again after they are cleaned up.
  const end = marked.length
    ? { phase: 'failed' as const, words: `Conflict markers are still in the work of ${marked.join(', ')}, so it was not merged. Take them out in its folder, then press Merge again.` }
    : { phase: 'done' as const, words: '' };
  if (!job.gate || !merged.length) { // an abandoned run costs no gate
    d.save({ phase: end.phase, job: { merged, notMerged, gateResult: 'not run', words: end.words } });
    return;
  }
  d.save({ phase: 'gating', job: { merged, notMerged } });
  const g = await checkIn(job, job.repo, 'merge check', d);
  if (!g) return; // no save: the phase stays, and the next start reads `interrupted`
  if (g.exitCode === 0) d.save({ phase: end.phase, job: { gateResult: 'pass', words: end.words } });
  else d.save({ phase: 'failed', job: { gateResult: 'fail', words: `The gate failed twice.\n${last20(g.stdout)}` } });
}

/** Merge (or auto-land) on a wave run: the run branch into the owner's branch. `job.words` is already the report. Anything thrown goes up to the caller. */
export async function landRun(job: ParallelJob, ends: Record<string, string | undefined>, d: RunDeps): Promise<void> {
  await checkMain(job, d); // first, so a refusal saves nothing
  const late: string[] = [];
  for (const n of job.merged) {
    const t = job.tasks.find((x) => x.name === n);
    if (!t) continue;
    let dirty = '', inTip = true;
    try { dirty = await git(t.dir, ['status', '--porcelain'], d); } catch { /* folder gone: nothing to lose */ }
    try { await git(job.repo, ['merge-base', '--is-ancestor', t.branch, job.runBranch!.branch], d); } catch { inTip = false; }
    if (dirty || !inTip) late.push(`${n} has edits after its merge. They did not land.`);
  }
  const notMerged = [...job.notMerged];
  for (const t of job.tasks) if (!job.merged.includes(t.name) && !notMerged.some((x) => x.name === t.name)) notMerged.push({ name: t.name, why: ends[t.name] ?? 'never ran' });
  d.save({ phase: 'merging', job: { conflict: undefined, notMerged, words: [job.words, ...late].filter(Boolean).join('\n') } });
  if (!job.merged.length) { d.save({ phase: 'done', job: { gateResult: 'not run' } }); return; }
  const moved = await git(job.repo, ['rev-parse', 'HEAD'], d) !== job.head;
  const r = await mergeInOrder(job.repo, [job.runBranch!], d);
  if (r.conflict) {
    d.save({ phase: 'failed', job: { conflict: r.conflict, gateResult: 'not run', words: clashWords(r.conflict, r.stuck) } });
    return;
  }
  if (d.signal.aborted) return;
  if (!job.gate) { d.save({ phase: 'done', job: { gateResult: 'not run' } }); return; }
  if (!moved && !job.checking) { d.save({ phase: 'done', job: { gateResult: 'pass' } }); return; } // the tip was checked in the run branch
  d.save({ phase: 'gating' });
  const g = await checkIn(job, job.repo, 'merge check', d);
  if (!g) return;
  if (g.exitCode === 0) d.save({ phase: 'done', job: { gateResult: 'pass', checking: undefined } });
  else d.save({ phase: 'failed', job: { gateResult: 'fail', words: `The gate failed twice.\n${last20(g.stdout)}` } });
}

/** The owner-folder half of the auto-land: main clean, on its branch, still at the start commit. False keeps the Merge press; a condition not holding saves nothing. */
export async function autoLand(job: ParallelJob, ends: Record<string, string | undefined>, d: RunDeps): Promise<boolean> {
  try {
    await checkMain(job, d);
    if (await git(job.repo, ['rev-parse', 'HEAD'], d) !== job.head) return false;
  } catch { return false; }
  try { await landRun(job, ends, d); return true; } catch { d.save({ phase: 'running' }); return false; }
}
/**
 * Removes the merged worktrees and their branches. The server has closed the sessions first.
 * A task not merged stays on disk (not unfinished); a dirty, busy or undeletable one stays and is unfinished, so Clean can run again.
 */
export async function cleanRun(job: ParallelJob, d: RunDeps): Promise<{ removed: string[]; kept: Array<{ name: string; why: string }>; unfinished: boolean }> {
  const removed: string[] = [], kept: Array<{ name: string; why: string }> = [];
  let unfinished = false;
  for (const t of [...job.tasks, ...(job.runBranch ? [job.runBranch] : [])]) {
    if (await git(job.repo, ['branch', '--merged', 'HEAD', '--list', t.branch], d) === '') { kept.push({ name: t.name, why: `${t.branch} is not merged; ${t.dir} stays` }); continue; }
    let dirty = '';
    // The run branch holds check litter, so it is never dirty: its commits are all that matter.
    if (t !== job.runBranch) try { dirty = await git(t.dir, ['status', '--porcelain'], d); } catch { /* folder already gone: nothing to lose */ }
    if (dirty) { kept.push({ name: t.name, why: `${t.dir} has uncommitted changes; commit or discard there, then clean again` }); unfinished = true; continue; }
    copyReports(job, t);
    // Git on Windows follows a junction and empties its target (a task may link the main checkout's node_modules into its copy).
    const stuck = await unlinkAll(t.dir);
    // A copy that stays gets its tracked links back, or every later clean would find it changed. It was clean just above, so nothing else is lost.
    // Only with its own `.git` file still there: without it git would act on a repo further up.
    const relink = async () => {
      if (t !== job.runBranch && fs.existsSync(path.join(t.dir, '.git'))) await git(t.dir, ['checkout', '--', '.'], d, { noSignal: true }).catch(() => undefined);
    };
    if (stuck) { await relink(); kept.push({ name: t.name, why: `${t.dir} stays: the link or folder ${stuck} could not be cleared; remove it by hand, then clean again` }); unfinished = true; continue; }
    try { await git(job.repo, ['worktree', 'remove', '--force', t.dir], d); } catch (e) {
      if (!/not a working tree/.test(String((e as { stderr?: string }).stderr))) { await relink(); kept.push({ name: t.name, why: `${t.dir} is still in use; run clean again` }); unfinished = true; continue; } // already gone: still drop the branch
    }
    try { await git(job.repo, ['branch', '-d', t.branch], d); } catch { kept.push({ name: t.name, why: `${t.branch} could not be deleted; run clean again` }); unfinished = true; continue; }
    removed.push(t.name);
  }
  try { fs.rmdirSync(job.folder); } catch { /* not empty, or gone */ }
  return { removed, kept, unfinished };
}

/** Removes every link at or below `p`, at any depth, as a link: its target is never entered. Answers the first path it could not clear, else undefined. */
async function unlinkAll(p: string): Promise<string | undefined> {
  try {
    const st = await fs.promises.lstat(p);
    if (st.isSymbolicLink()) await fs.promises.unlink(p).catch(() => fs.promises.rmdir(p));
    else if (st.isDirectory()) {
      for (const e of await fs.promises.readdir(p, { withFileTypes: true })) {
        if (!e.isDirectory() && !e.isSymbolicLink()) continue;
        const stuck = await unlinkAll(path.join(p, e.name));
        if (stuck) return stuck;
      }
    }
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code === 'ENOENT' ? undefined : p;
  }
}

/** `<dir>/<reports>/*-report.md` to `<repo>/<reports>/reports/`: the folder is usually ignored, and the remove deletes ignored files. */
function copyReports(job: ParallelJob, t: ParallelJobTask): void {
  if (!job.reports) return;
  const from = path.join(t.dir, job.reports);
  if (!fs.existsSync(from)) return;
  for (const f of fs.readdirSync(from).filter((x) => x.endsWith('-report.md'))) {
    fs.mkdirSync(path.join(job.repo, job.reports, 'reports'), { recursive: true });
    fs.copyFileSync(path.join(from, f), path.join(job.repo, job.reports, 'reports', f));
  }
}
