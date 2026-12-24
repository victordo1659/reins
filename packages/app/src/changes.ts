import { showText } from '../../core/src/display.js';
import { groupedIds, type ParallelView } from './parallel.js';
import type { State } from './state.js';

export type { Changes, FileChange } from '@reins/server/git-changes.js';

export interface DiffLine { cls: 'add' | 'del' | 'hunk' | 'ctx'; text: string }

/** A diff as lines with a class. The header before the first hunk is left out (the file's name is on screen); inside a hunk `---` is a deletion. */
export function diffLines(text: string): DiffLine[] {
  const out: DiffLine[] = [];
  let body = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('@@')) body = true;
    else if (!body) continue;
    const cls = line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'ctx';
    out.push({ cls, text: showText(line, { lines: true }) });
  }
  // the text ends with a newline: the piece after it is not a line
  if (out.at(-1)?.text === '') out.pop();
  return out;
}

/** The folders to ask a branch of, each once through one of its sessions, and none for a parallel task (its job names the branch). */
export function branchJobs(st: State, runs: ParallelView[]): Array<{ cwd: string; id: string }> {
  const grouped = groupedIds(runs);
  const by = new Map<string, string>();
  for (const s of Object.values(st.sessions)) if (!grouped.has(s.id) && !by.has(s.cwd)) by.set(s.cwd, s.id);
  return [...by].map(([cwd, id]) => ({ cwd, id }));
}

/** Runs the jobs, at most `limit` at a time. A job that throws is the job's own business: the pool goes on. */
export async function inPool(jobs: Array<() => Promise<void>>, limit: number): Promise<void> {
  const next = [...jobs];
  const lane = async () => { for (let j = next.shift(); j; j = next.shift()) await j().catch(() => {}); };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, lane));
}
