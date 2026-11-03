import type { Sess, State } from './state.js';

import { showText } from '../../core/src/display.js';

export type ParallelPhase = 'setup' | 'running' | 'merging' | 'gating' | 'done' | 'failed' | 'interrupted';

/** A row of GET /api/parallel. */
export interface ParallelView {
  id: string; title: string; capUsd?: number; approve?: 'fence'; createdAt: number; tasks: Array<{ name: string; sessionId: string }>;
  phase?: ParallelPhase;
  /** Names of tasks that never started (D26); Resume all re-runs them. */
  unstarted?: string[];
  /** Wave runs: task name to the names it waits on. */
  waits?: Record<string, string[]>;
  job?: {
    repo: string; branch: string; head: string; folder: string;
    install?: string; gate?: string; gateRetry?: string; reports?: string;
    tasks: Array<{ name: string; branch: string; dir: string; playbook: string; model?: string; effort?: string }>;
    words: string; merged: string[]; notMerged: Array<{ name: string; why: string }>;
    conflict?: { task: string; files: string[]; why: string }; gateResult: 'pass' | 'fail' | 'not run';
    runBranch?: { branch: string }; checking?: { task: string };
    fix?: Record<string, { tries: number; redirects: number; limit: { tries: number; redirects: number }; state?: string }>;
    flaky?: Record<string, string[]>;
  };
}

/** The spec the server's preview returns and start takes back. */
export interface RunSpec { title: string; capUsd?: number; approve?: 'fence'; install?: string; gate?: string; gateRetry?: string; gateWeight?: number; reports?: string; plannerModel?: string; plannerEffort?: string; runner?: string; expectFail?: Array<{ file?: string; test?: string; reason: string }>; copy: string[]; tasks: Array<{ name: string; slug: string; playbook: string; model?: string; effort?: string; needs?: string[]; files?: string[] }> }

export type TaskState = 'running' | 'waiting' | 'paused' | 'done';

export const taskState = (s: Sess): TaskState =>
  s.status === 'running' ? 'running' : s.status === 'waiting' ? 'waiting' : s.status === 'idle' && s.detached.length ? 'paused' : 'done';

export const busyPhase = (run: ParallelView): boolean =>
  run.phase === 'setup' || run.phase === 'merging' || run.phase === 'gating' || (run.phase === 'running' && !!run.job?.runBranch);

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
        : fix?.state === 'fixing' ? (fix.tries > 0 ? `fixing (try ${fix.tries} of ${fix.limit.tries})` : `redirected (${fix.redirects} of ${fix.limit.redirects})`)
        : fix?.state === 'planning' ? 'redirecting' : fix?.state === 'asking' ? 'redirected, waits for your answer' : out ? out.why
        : run.unstarted?.includes(name) ? 'not started' : waits?.length ? `waiting on ${waits.join(', ')}` : 'running'}`;
  });
};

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
