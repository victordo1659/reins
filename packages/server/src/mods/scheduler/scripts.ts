// Which script a job may run. A script runs with nobody asked, so a person allows each one, and what was allowed is kept apart from the jobs:
// <home>/cron-scripts.json is closed to the agent's tools (HOME_CLOSED), as mod-trust.json is. The agent can write jobs.json and the script itself.
// So jobs.json alone never makes a script run: the file, the job's settings, a pause, the next time and what is left of a repeat are held here.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isScript, KINDS } from '../../job-script.js';
import { readBoundedSync } from '../../loop/fileio.js';
import { isNetworkForm } from '../../loop/paths.js';
import type { Job } from './jobs.js';

/** `file`: the script's path and bytes; `set`: the job's settings; `due`: the earliest next scheduled run (null: none); `left`: runs left of a repeat. */
type Allowed = { file: string; set: string; paused: boolean; due: number | null; left?: number };
type List = Record<string, Allowed>;
const MAX = 1024 * 1024;
const listFile = (dir: string) => join(dir, 'cron-scripts.json');
const ALLOW = 'then allow it: press Allow on the job on the Schedule page, or `reins cron allow <id>`.';
const CHANGED = `The script file changed since this job was saved, so it was not run. Look at it, ${ALLOW}`;
const CHANGED_JOB = `The job changed since a person saved it, so it was not run. Look at the job, ${ALLOW}`;
const UNREAD = 'The script file, or the list of allowed scripts, could not be read, so it was not run. It is tried again at the next time.';
const NO_LIST = 'the list of allowed scripts could not be read. Try again.';
const NO_FILE = 'the script file could not be read, or it is over 1 MB.';

/** Why the file cannot be a job's script, or undefined. */
export function scriptWords(file: string): string | undefined {
  if (!isAbsolute(file) || file.includes('\0')) return 'the script must be a full path to a file.';
  if (isNetworkForm(file)) return 'a script in a network folder cannot run.';
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return 'the script file is not there.';
  return isScript(file) ? undefined : KINDS;
}

/** The script as it is now: its path and bytes. Undefined: too big or not a file. */
function markOf(file: string): { mark?: string; unread?: true } {
  try {
    const got = readBoundedSync(file, MAX);
    if (typeof got === 'string' || got.over) return {};
    return { mark: createHash('sha256').update(JSON.stringify(file)).update(got.buf).digest('hex') };
  } catch { return { unread: true }; }
}
/** What of a job a person allowed beside the file. The scheduler writes none of these. */
const setOf = (j: Job): string => JSON.stringify([j.schedule, j.cwd, j.maxMinutes ?? null, j.deliver ?? [], j.catchUp ?? true, j.graceMinutes ?? null]);
const scheduleIn = (set: string): unknown => (JSON.parse(set) as unknown[])[0];

/** A missing or damaged file allows nothing. Undefined: it is there and could not be read. */
function readList(dir: string): List | undefined {
  let text: string;
  try { text = readFileSync(listFile(dir), 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? {} : undefined; }
  try { return Object.fromEntries(Object.entries(JSON.parse(text) as object).filter(([, v]) => typeof (v as Partial<Allowed> | null)?.set === 'string')) as List; } catch { return {}; }
}
function writeList(dir: string, list: List): void {
  const tmp = `${listFile(dir)}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(list, null, 2));
  renameSync(tmp, listFile(dir));
}
/** Keeps one job's entry; with `ids`, the jobs there are, what was kept for others goes. */
function keep(dir: string, list: List, id: string, entry: Allowed, ids?: string[]): void {
  writeList(dir, { ...Object.fromEntries(Object.entries(list).filter(([k]) => !ids || ids.includes(k))), [id]: entry });
}

/** A person allows the job as it is now, the file and the settings. Answers why it could not, or undefined. */
export function allowScript(dir: string, job: Job, ids: string[]): string | undefined {
  const { mark } = markOf(job.script!);
  if (!mark) return NO_FILE;
  const list = readList(dir);
  if (!list) return NO_LIST;
  keep(dir, list, job.id, { file: mark, set: setOf(job), paused: false, due: job.ended ? null : job.nextAt, left: list[job.id]?.left ?? job.repeat }, ids);
  return undefined;
}

/**
 * A person's save. The file is allowed as it is now only by a save that names it, and the new settings only then or when the old ones were the
 * allowed ones: an edit of something else must not let a changed file or a changed jobs.json through. Sets `next.paused` from what was allowed.
 */
export function saveAllowed(dir: string, old: Job | undefined, next: Job, body: Record<string, unknown>, ids: string[]): string | undefined {
  if (next.script === undefined) return old?.script === undefined ? undefined : dropAllowed(dir, next.id);
  const list = readList(dir);
  if (!list) return NO_LIST;
  const prev = list[next.id];
  const named = body.script !== undefined;
  if (!named && !prev) return undefined; // never allowed, and this save does not ask for it
  const file = named ? markOf(next.script).mark : prev!.file;
  if (!file) return NO_FILE;
  const set = named || (old && setOf(old) === prev!.set) ? setOf(next) : prev!.set;
  const moved = !prev || scheduleIn(set) !== scheduleIn(prev.set);
  next.paused = (body.paused as boolean | undefined) ?? prev?.paused ?? next.paused;
  const left = body.repeat !== undefined || !prev ? next.repeat : moved && prev.left === 0 ? 1 : prev.left;
  keep(dir, list, next.id, { file, set, paused: next.paused, due: next.ended ? null : moved ? next.nextAt : prev.due, left }, ids);
  return undefined;
}

/** The job is gone, or runs no script any more: nothing stays allowed for its id. */
export function dropAllowed(dir: string, id: string): string | undefined {
  const list = readList(dir);
  if (!list) return NO_LIST;
  if (list[id]) { delete list[id]; writeList(dir, list); }
  return undefined;
}

/** A pause, or a person's resume (`due`: its new next time). */
export function setPaused(dir: string, id: string, paused: boolean, due?: number): string | undefined {
  const list = readList(dir);
  if (!list) return NO_LIST;
  const a = list[id];
  if (a) keep(dir, list, id, { ...a, paused, ...(due === undefined ? {} : { due }) });
  return undefined;
}

/** At a scheduled time: what to put back in the job when it is not to run now, whatever jobs.json says. */
export function heldBack(dir: string, id: string, now: number): Partial<Job> | undefined {
  const a = readList(dir)?.[id]; // none, or not readable: scriptProblem says it
  if (!a) return undefined;
  if (a.paused) return { paused: true };
  if (a.due === null || a.left === 0) return { ended: true };
  return now < a.due ? { nextAt: a.due } : undefined;
}

/** A scheduled time is used: the next one (null: none), and `runs` less of a repeat. -1 gives back a run that did not start. */
export function useTime(dir: string, id: string, due: number | null, runs: 1 | 0 | -1): void {
  const list = readList(dir);
  const a = list?.[id];
  if (a) keep(dir, list, id, { ...a, due, ...(a.left !== undefined ? { left: a.left - runs } : {}) });
}

/** Why the job's script must not run now, or undefined. `changed`: only a person can put that right. `unread`: it may work the next time. */
export function scriptProblem(dir: string, job: Job): { why: string; changed?: true; unread?: true } | undefined {
  if (!existsSync(job.script!)) return { why: 'The script file is not there.' };
  const { mark, unread } = markOf(job.script!);
  const list = readList(dir);
  if (unread || !list) return { why: UNREAD, unread: true };
  const a = list[job.id];
  if (a && a.file !== mark) return { why: CHANGED, changed: true };
  return a?.set === setOf(job) ? undefined : { why: CHANGED_JOB, changed: true };
}
