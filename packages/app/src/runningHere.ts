// W53 T10 (S8): what this chat started and that still runs, from what the app already has. Pure; RunStrip.tsx draws it.
// Not here, for want of data: helpers of a plain chat turn (they only leave notes) and scheduled runs a chat made (a job does not name its chat).
import { agentRows } from './agents.js';
import type { ParallelView } from './parallel.js';
import type { RunView } from './runState.js';
import type { Sess } from './state.js';

export interface RunningItem { key: string; id: string; source: 'playbook' | 'helper' | 'parallel' | 'background' | 'computer'; name: string; state: string; since?: number }

const GOING: Partial<Record<NonNullable<ParallelView['phase']>, string>> = { setup: 'setting up', running: 'running', merging: 'merging', gating: 'checking' };

export function runningHere(sess: Sess, run: RunView, runs: ParallelView[], held: boolean): RunningItem[] {
  const out: RunningItem[] = [];
  if (run.live && run.runId) {
    out.push({ key: `play:${run.runId}`, id: run.runId, source: 'playbook', name: run.workflow ?? 'Playbook', state: run.phase === 'waiting' ? 'waiting' : 'running', ...(run.startedAt !== undefined ? { since: run.startedAt } : {}) });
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

/** How an item that left the list ended: the word, and its mark (a tick, a cross, or neither). */
export interface Ended { word: string; mark: 'ok' | 'bad' | 'idle' }
const DONE: Ended = { word: 'done', mark: 'ok' };
const end = (word: string): Ended => (word === 'done' ? DONE : { word, mark: word === 'failed' || word === 'interrupted' ? 'bad' : 'idle' });
/** A run that already made way for another says no more than "ended". */
const runEnd = (run: RunView): Ended => end(run.phase === 'done' || run.phase === 'failed' || run.phase === 'stopped' || run.phase === 'paused' ? run.phase : 'ended');

export function endOf(sess: Sess, run: RunView, runs: ParallelView[], item: RunningItem): Ended {
  if (item.source === 'playbook') return runEnd(run);
  if (item.source === 'parallel') {
    const phase = runs.find((r) => r.id === item.id)?.phase;
    return end(phase === 'done' || phase === 'failed' || phase === 'interrupted' ? phase : 'ended');
  }
  const newest = (type: string, is: (d: { bg?: string; step?: string }) => boolean) => [...sess.rows].reverse().find((r) => r.type === type && is(r.data as { bg?: string; step?: string }));
  if (item.source === 'helper' && newest('step_skipped', (d) => d.step === item.id.slice(sess.id.length + 1))) return end('skipped');
  if (item.source === 'helper') return newest('subagent_result', (d) => d.step === item.id.slice(sess.id.length + 1)) ? DONE : runEnd(run);
  if (item.source !== 'background') return DONE;
  const last = newest('bg_ended', (d) => d.bg === item.id)?.data as { exit?: number; failed?: boolean } | undefined;
  if (last?.failed || (last?.exit !== undefined && last.exit !== 0)) return end('failed');
  // a shell command with no exit code was stopped before it ended by itself
  const shell = (newest('bg_started', (d) => d.bg === item.id)?.data as { kind?: string } | undefined)?.kind === 'shell';
  return shell && last?.exit === undefined ? end('stopped') : DONE;
}
