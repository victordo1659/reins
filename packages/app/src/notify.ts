import type { LogRow } from '@reins/server/store.js';
import { runOf, stateOf } from './agents.js';
import { PHASE } from './runState.js';
import type { ParallelView } from './parallel.js';
import { title, type Sess, type State } from './state.js';

export interface Note { sessionId: string; title: string; body: string }

export const NOTIFY_KEY = 'reins-notify';

/** `Done`, or `Failed: <why>` when a turn failed after the last message the user sent. */
const endWords = (s: Sess): string => {
  let bad: LogRow | undefined;
  for (const r of s.rows) { if (r.type === 'message') bad = undefined; else if (r.type === 'turn_failed') bad = r; }
  return bad ? `Failed: ${String((bad.data as { error?: unknown } | undefined)?.error ?? '').slice(0, 120)}` : 'Done';
};

/** What to tell the user between two states: a session that now needs them, a run that has now ended, a plain job that has now ended. One note per session. Nothing while the log is still replaying. */
export function changes(prev: State, next: State): Note[] {
  if (!next.replayed) return [];
  const notes: Note[] = [];
  for (const s of Object.values(next.sessions)) {
    const was = prev.sessions[s.id];
    if (!was) continue;
    const t = title(s);
    if (stateOf(s) === 'need' && stateOf(was) !== 'need') { notes.push({ sessionId: s.id, title: t, body: 'Needs you' }); continue; }
    const run = runOf(s), before = runOf(was);
    if (PHASE[run.phase].ended && !PHASE[before.phase].ended && before.phase !== 'busy') { notes.push({ sessionId: s.id, title: t, body: PHASE[run.phase].words(run) }); continue; }
    if (stateOf(was) === 'running' && s.status === 'idle') notes.push({ sessionId: s.id, title: t, body: endWords(s) });
  }
  return notes;
}

export const isDesktop = (ua: string): boolean => / Electron\//.test(ua);
/** One note per task that now reads failed and did not before. A first read (`prev` empty) says nothing. */
export const failedNotes = (prev: ParallelView[], next: ParallelView[]): Note[] => {
  if (!prev.length) return [];
  const failedOf = (run?: ParallelView) => new Set(run?.job?.notMerged.filter((n) => n.why.startsWith('failed')).map((n) => n.name));
  return next.flatMap((run) => {
    const was = failedOf(prev.find((p) => p.id === run.id));
    return [...failedOf(run)].filter((name) => !was.has(name))
      .map((name) => ({ sessionId: run.tasks.find((t) => t.name === name)?.sessionId ?? '', title: run.title, body: `${name} failed` }));
  });
};

/** A visible window behind another is not focused, so `focused` is `document.hasFocus()`, not visibility. */
export const shouldNotify = (o: { enabled: boolean; supported: boolean; granted: boolean; focused: boolean }): boolean => o.enabled && o.supported && o.granted && !o.focused;
