import { createContext, useSyncExternalStore } from 'react';
import type { LogRow } from '@reins/server/store.js';
import { sessionTimings, type RunTiming, type SessionTiming } from '../../server/src/timings.js';
import { clock } from './liveLog.js';

// Time chips (W2b): words over `sessionTimings`, computed in the app from the rows it already has. No fetch for a session.

/** What a node needs to show a time: the session's rows, and whether a span may still grow. Without a provider a node reads the live run's rows. */
export const TimingCtx = createContext<{ rows: LogRow[]; live: boolean } | undefined>(undefined);

const runOf = (t: SessionTiming, runId: string | undefined): RunTiming | undefined => (runId === undefined ? t.runs.at(-1) : t.runs.find((r) => r.runId === runId));

/** The step's chip: the sum of the work of its spans (`t` was made at the clock; an open span of a cut-off run stops at its limit), and `x3` when it started more than once. A step that never ran has none. */
export function stepChip(t: SessionTiming, runId: string | undefined, step: string, _at?: number): { text: string; open: boolean; times: number } | undefined {
  const spans = runOf(t, runId)?.steps.filter((s) => s.step === step) ?? [];
  if (!spans.length) return undefined;
  const ms = spans.reduce((n, s) => n + s.workMs, 0);
  return { text: clock(ms) + (spans.length > 1 ? ` x${spans.length}` : ''), open: spans.some((s) => s.ended === undefined), times: spans.length };
}

/** A fork's wall time and the work in it, found by the branch ids it starts. The newest group of those branches wins. */
export function groupChip(t: SessionTiming, runId: string | undefined, branches: string[], at: number): { wall: string; work: string } | undefined {
  const g = runOf(t, runId)?.groups.filter((x) => x.members.some((m) => branches.includes(m))).at(-1);
  if (!g) return undefined;
  if (g.ended !== undefined) return { wall: clock(g.wallMs), work: clock(g.workMs) };
  // ponytail: an open group's work is its wall time, whatever the branches did; exact work needs the member spans
  const wall = Math.max(0, at - g.started);
  return { wall: clock(wall), work: clock(Math.max(wall, g.workMs)) };
}

/** What the run bar adds to the run time it already shows: time paused, and the wait for a free slot. */
export function runWords(r: RunTiming): string[] {
  return [r.pausedMs > 0 ? `paused ${clock(r.pausedMs)}` : '', r.queuedMs > 0 ? `waited ${Math.round(r.queuedMs / 1000)} s for a free slot` : ''].filter(Boolean);
}

// One entry: every node of a frame asks for the same rows at the same clock.
let last: { rows: LogRow[]; at: number; t: SessionTiming } | undefined;
export function timingOf(rows: LogRow[], at: number): SessionTiming {
  if (last?.rows !== rows || last.at !== at) last = { rows, at, t: sessionTimings(rows, at) };
  return last.t;
}

const subs = new Set<(at: number) => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let current = Date.now();

/** One shared 1 s interval while any subscriber exists. */
export function subscribeTick(fn: (at: number) => void): () => void {
  subs.add(fn);
  if (timer === undefined) {
    current = Date.now();
    timer = setInterval(() => { current = Date.now(); for (const f of [...subs]) f(current); }, 1000);
  }
  return () => {
    subs.delete(fn);
    if (!subs.size && timer !== undefined) { clearInterval(timer); timer = undefined; }
  };
}

const idle = () => () => {};
const read = () => current;

/** The clock of the last tick; it ticks only while `open` (a span may grow), else it holds still. */
export function useTick(open: boolean): number {
  return useSyncExternalStore(open ? subscribeTick : idle, read, read);
}
