import { post } from './api.js';
import type { Sess, State } from './state.js';

import { showText } from '../../core/src/display.js';

export type ParallelPhase = 'setup' | 'running' | 'merging' | 'gating' | 'done' | 'failed' | 'interrupted';

/** A row of GET /api/parallel. */
export interface ParallelView {
  id: string; title: string; capUsd?: number; approve?: 'fence'; createdAt: number; tasks: Array<{ name: string; sessionId: string }>;
  phase?: ParallelPhase;
  /** Every task's chat is done and no merge goes. */
  ended?: boolean;
  /** Names of tasks that never started (D26); Resume all re-runs them. */
  unstarted?: string[];
  /** Wave runs: task name to the names it waits on. */
  waits?: Record<string, string[]>;
  job?: {
    repo: string; branch: string; head: string; folder: string;
    /** The chat that started the run, when a chat did. */
    owner?: string;
    install?: string; gate?: string; gateRetry?: string; reports?: string;
    tasks: Array<{ name: string; branch: string; dir: string; playbook: string; model?: string; effort?: string }>;
    words: string; merged: string[]; notMerged: Array<{ name: string; why: string }>;
    conflict?: { task: string; files: string[]; why: string }; gateResult: 'pass' | 'fail' | 'not run';
    runBranch?: { branch: string }; checking?: { task: string };
    fix?: Record<string, { tries: number; redirects: number; limit: { tries: number | null; redirects: number | null }; state?: string }>;
    flaky?: Record<string, string[]>;
  };
}

/** The spec the server's preview returns and start takes back. */
export type { RunSpec } from '@reins/server/parallel.js';

export type TaskState = 'running' | 'waiting' | 'paused' | 'done';

export const taskState = (s: Sess): TaskState =>
  s.status === 'running' ? 'running' : s.status === 'waiting' ? 'waiting' : s.status === 'idle' && s.detached.length ? 'paused' : 'done';

export const busyPhase = (run: ParallelView): boolean =>
  run.phase === 'setup' || run.phase === 'merging' || run.phase === 'gating' || (run.phase === 'running' && !!run.job?.runBranch);

const ofLimit = (n: number | null) => (n === null ? '' : ` of ${n}`);

/** One line per task of a wave run; none for a run with no run branch. */
export const waveLines = (run: ParallelView): string[] => {
  const job = run.job;
  if (!job?.runBranch) return [];
  return job.tasks.map(({ name }) => {
    const out = job.notMerged.find((n) => n.name === name);
    const waits = run.waits?.[name];
    const fix = job.fix?.[name], flaky = job.flaky?.[name];
    return `${name}: ${
      job.checking?.task === name ? 'merged, check running' : job.merged.includes(name) ? `merged${flaky?.length ? `, flaky: ${flaky.join(', ')}` : ''}`
        : fix?.state === 'fixing' ? (fix.tries > 0 ? `fixing (try ${fix.tries}${ofLimit(fix.limit.tries)})` : `redirected (${fix.redirects}${ofLimit(fix.limit.redirects)})`)
        : fix?.state === 'planning' ? 'redirecting' : fix?.state === 'asking' ? 'redirected, waits for your answer' : out ? out.why
        : run.unstarted?.includes(name) ? 'not started' : waits?.length ? `waiting on ${waits.join(', ')}` : 'running'}`;
  });
};

/** "Run again" shows on a wave task that ended and did not land (spec D1d); the server has the last word. */
export const canRerun = (run: ParallelView, name: string, sessions: Sess[]): boolean => {
  const job = run.job;
  if (!job?.runBranch || !['running', 'failed', 'done', 'interrupted'].includes(run.phase ?? '')) return false;
  if (job.merged.includes(name) || job.notMerged.some((n) => n.name === name && n.why === 'no changes')) return false;
  if (job.fix?.[name]?.state || job.checking?.task === name || run.unstarted?.includes(name)) return false;
  const sid = run.tasks.find((t) => t.name === name)?.sessionId;
  const s = sessions.find((x) => x.id === sid);
  return !!s && taskState(s) === 'done';
};

/** Ask for one task to run again; '' when it started, else the server's words (the 409 words). */
export async function rerunTask(runId: string, task: string): Promise<string> {
  try { await post(`/api/parallel/${encodeURIComponent(runId)}/rerun`, { task }); return ''; }
  catch (e) { return (e as Error).message; }
}

export const PHASE_BADGE: Record<ParallelPhase, string> = { setup: 'active', running: '', merging: 'active', gating: 'active', done: 'done', failed: 'failed', interrupted: 'stopped' };

// A session missing from the map is not in `sessions`, so it counts as ended (spec P8).
export const canMerge = (run: ParallelView, sessions: Sess[]): boolean =>
  !!run.job && (run.phase === 'running' || run.phase === 'failed' || run.phase === 'interrupted') && run.tasks.length > 0
  && sessions.every((s) => {
    // A planner is not a job task: only a running or waiting one holds the merge.
    const planner = run.job!.tasks.length > 0 && !run.tasks.some((t) => t.sessionId === s.id && run.job!.tasks.some((j) => j.name === t.name));
    return taskState(s) === 'done' || (planner && taskState(s) === 'paused');
  });
export const canClean = (run: ParallelView): boolean => !!run.job && (run.phase === 'done' || run.phase === 'failed' || run.phase === 'interrupted');
export const groupControls = (run: ParallelView, sessions: Sess[], c: Record<TaskState, number>, over: boolean) => ({
  stop: c.running + c.waiting > 0, resume: c.paused + c.waiting > 0 || !!run.unstarted?.length, cap: !run.job || c.running + c.waiting + c.paused > 0 || over,
  merge: canMerge(run, sessions), clean: canClean(run),
});
export const countWords = (c: Record<TaskState, number>): string =>
  (['running', 'waiting', 'paused', 'done'] as const).filter((k) => c[k] > 0).map((k) => `${c[k]} ${k}`).join(' · ');

export const mergeWords = (run: ParallelView, sessions: Sess[]): string => {
  const lines = [run.job?.runBranch ? `Merge the run branch into ${run.job.branch}?`
    : `Merge into ${run.job?.branch ?? ''}, then run: ${run.job?.gate !== undefined ? showText(run.job.gate) : 'no gate'}?`];
  const never = sessions.filter((s) => taskState(s) === 'done' && !s.rows.some((r) => r.type === 'run_finished' || r.type === 'run_stopped')).length;
  if (never) lines.push(`${never} task(s) never ran and will not be merged.`);
  return lines.join('\n');
};

export const groupedIds = (runs: ParallelView[]): Set<string> => new Set(runs.flatMap((r) => r.tasks.map((t) => t.sessionId)));

export function parallelGroups(st: State, runs: ParallelView[]) {
  return [...runs].sort((a, b) => b.createdAt - a.createdAt).map((run) => {
    const sessions = run.tasks.flatMap((t) => st.sessions[t.sessionId] ?? []);
    const counts: Record<TaskState, number> = { running: 0, waiting: 0, paused: 0, done: 0 };
    for (const s of sessions) counts[taskState(s)]++;
    const cost = sessions.reduce((n, s) => n + s.cost, 0);
    const cap = run.capUsd;
    return { run, sessions, counts, cost, costUnknown: sessions.some((s) => s.costUnknown), ...(cap !== undefined ? { cap } : {}), over: cap !== undefined && cost >= cap - 1e-9 };
  });
}
