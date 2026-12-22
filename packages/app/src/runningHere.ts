// W53 T10 (S8): what this chat started and that still runs, from what the app already has. Pure; RunStrip.tsx draws it.
// Not here, for want of data: helpers of a plain chat turn (they only leave notes) and scheduled runs a chat made (a job does not name its chat).
import { agentRows } from './agents.js';
import type { ParallelView } from './parallel.js';
import type { RunView } from './runState.js';
import type { Sess } from './state.js';

export interface RunningItem { key: string; id: string; source: 'playbook' | 'helper' | 'parallel' | 'background' | 'computer'; name: string; state: string; since?: number }

const GOING: Partial<Record<NonNullable<ParallelView['phase']>, string>> = { setup: 'setting up', running: 'running', merging: 'merging', gating: 'checking' };
const BAD = new Set(['failed', 'stopped', 'interrupted']);

export function runningHere(sess: Sess, run: RunView, runs: ParallelView[], held: boolean): RunningItem[] {
  const out: RunningItem[] = [];
  if (run.live && run.runId) {
    out.push({ key: `play:${run.runId}`, id: run.runId, source: 'playbook', name: run.workflow ?? 'Playbook', state: run.phase === 'waiting' ? 'needs you' : 'running', ...(run.startedAt !== undefined ? { since: run.startedAt } : {}) });
  }
  for (const r of agentRows({ sessions: { [sess.id]: sess } }, [], {})) {
    if (r.role !== 'sub' || r.bg !== undefined || r.state !== 'running') continue;
    out.push({ key: `sub:${r.key}`, id: r.key, source: 'helper', name: r.name, state: 'running' });
  }
  for (const r of runs) {
    const state = r.phase && GOING[r.phase];
    if (r.job?.owner !== sess.id || r.ended || !state) continue;
    out.push({ key: `par:${r.id}`, id: r.id, source: 'parallel', name: r.title, state, since: r.createdAt });
  }
  for (const [id, b] of Object.entries(sess.bg ?? {})) out.push({ key: `bg:${id}`, id, source: 'background', name: b.name, state: 'running', since: b.startedAt });
  if (held) out.push({ key: 'computer', id: 'computer', source: 'computer', name: 'Reins is using the computer', state: 'now' });
  return out;
}

/** How an item that left the list ended: true for a cross, false for a tick. */
export function endedBadly(sess: Sess, run: RunView, runs: ParallelView[], item: RunningItem): boolean {
  if (item.source === 'playbook') return BAD.has(run.phase);
  if (item.source === 'parallel') return BAD.has(runs.find((r) => r.id === item.id)?.phase ?? '');
  if (item.source !== 'background') return false;
  const end = [...sess.rows].reverse().find((r) => r.type === 'bg_ended' && (r.data as { bg?: string }).bg === item.id)?.data as { exit?: number; failed?: boolean } | undefined;
  return end?.failed === true || (end?.exit !== undefined && end.exit !== 0);
}
