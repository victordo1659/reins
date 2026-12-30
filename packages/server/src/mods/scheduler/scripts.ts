// Which script a job may run. A script runs with nobody asked, so a person allows each one, and what was allowed is kept apart from the jobs:
// <home>/cron-scripts.json is closed to the agent's tools (HOME_CLOSED), as mod-trust.json is. The agent can write jobs.json and the script itself.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isScript, KINDS } from '../../job-script.js';
import { readBoundedSync } from '../../loop/fileio.js';
import { isNetworkForm } from '../../loop/paths.js';
import type { Job } from './jobs.js';

type Scripted = Pick<Job, 'id' | 'script' | 'cwd'>;
const MAX = 1024 * 1024;
const listFile = (dir: string) => join(dir, 'cron-scripts.json');
const CHANGED = 'The script file changed since this job was saved, so it was not run. Look at it, then allow it: Edit and Save job on the Schedule page, or `reins cron allow <id>`.';

/** Why the file cannot be a job's script, or undefined. */
export function scriptWords(file: string): string | undefined {
  if (!isAbsolute(file) || file.includes('\0')) return 'the script must be a full path to a file.';
  if (isNetworkForm(file)) return 'a script in a network folder cannot run.';
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return 'the script file is not there.';
  return isScript(file) ? undefined : KINDS;
}

/** The job's script as it is now: its bytes, its path and the folder it runs in. */
function markOf(job: Scripted): string | undefined {
  try {
    const got = readBoundedSync(job.script!, MAX);
    if (typeof got === 'string' || got.over) return undefined;
    return createHash('sha256').update(JSON.stringify([job.script, job.cwd])).update(got.buf).digest('hex');
  } catch { return undefined; }
}
/** A missing or damaged file allows nothing. */
function readList(dir: string): Record<string, unknown> {
  try { return Object.fromEntries(Object.entries(JSON.parse(readFileSync(listFile(dir), 'utf8')) as object)); } catch { return {}; }
}

/** A person allows the job's script as it is now. `ids`: the jobs there are; what was kept for others goes. Answers why it could not, or undefined. */
export function allowScript(dir: string, job: Scripted, ids: string[]): string | undefined {
  const mark = markOf(job);
  if (!mark) return 'the script file could not be read, or it is over 1 MB.';
  const kept = Object.entries(readList(dir)).filter(([id]) => ids.includes(id));
  const tmp = `${listFile(dir)}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify({ ...Object.fromEntries(kept), [job.id]: mark }, null, 2));
  renameSync(tmp, listFile(dir));
  return undefined;
}

/** Why the job's script must not run now, or undefined. `changed`: only a person can put that right. */
export function scriptProblem(dir: string, job: Scripted): { why: string; changed?: true } | undefined {
  if (!existsSync(job.script!)) return { why: 'The script file is not there.' };
  const mark = markOf(job);
  return mark && readList(dir)[job.id] === mark ? undefined : { why: CHANGED, changed: true };
}
