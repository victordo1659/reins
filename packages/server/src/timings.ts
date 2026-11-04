// Timings: a pure function over session_log rows (W1 D16-D20). No I/O, no clock; only type imports, so the app can import it.
import type { LogRow } from './store.js';

export interface Span { started: number; ended?: number; workMs: number }
export interface RunTiming extends Span {
  runId: string;
  queuedMs: number;
  pausedMs: number;
  steps: Array<Span & { step: string; track?: string }>;
  agents: Array<Span & { agent: string; step?: string }>;
  groups: Array<{ group: string; members: string[]; started: number; ended?: number; wallMs: number; workMs: number }>;
}
export interface SessionTiming extends Span { sessionId: string; queuedMs: number; settled?: number; runs: RunTiming[] }
export interface ParallelTiming { started?: number; ended?: number; wallMs: number; workMs: number; queuedMs: number; tasks: number }

type Data = Record<string, unknown>;
type Iv = [number, number];

const dataOf = (r: LogRow): Data => (r.data && typeof r.data === 'object' ? (r.data as Data) : {});
const sum = (ivs: Iv[]) => ivs.reduce((n, [a, b]) => n + Math.max(0, b - a), 0);
const span = (started: number, ended: number | undefined, at: number): Span => ({ started, ...(ended === undefined ? {} : { ended }), workMs: Math.max(0, (ended ?? at) - started) });

/** The first row after index `i` that `ok` accepts, without copying the tail. */
function findAfter(rows: LogRow[], i: number, ok: (r: LogRow) => boolean): LogRow | undefined {
  for (let k = i + 1; k < rows.length; k++) if (ok(rows[k]!)) return rows[k];
  return undefined;
}

/** The union of the intervals, so overlapping pauses count once. */
function merge(ivs: Iv[]): Iv[] {
  const out: Iv[] = [];
  for (const iv of [...ivs].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

/** Waits (D17): a note with `queued: true` to the next `queue_ended`, else to the next idle or closed status, else `at`. */
function queuedIntervals(rows: LogRow[], at: number): Iv[] {
  const out: Iv[] = [];
  rows.forEach((r, i) => {
    if (r.type !== 'note' || dataOf(r).queued !== true) return;
    const fin = findAfter(rows, i, (x) => x.type === 'queue_ended' || (x.type === 'status' && ['idle', 'closed'].includes(String(dataOf(x).status))));
    out.push([r.ts, fin?.ts ?? at]);
  });
  return out;
}

function runTiming(runId: string, rows: LogRow[], queued: Iv[], prevStart: number | undefined, at: number): RunTiming {
  const first = rows.find((r) => r.type === 'run_started') ?? rows[0]!;
  const started = first.ts;
  const endRow = rows.find((r) => r.type === 'run_finished' || r.type === 'run_stopped');
  const ended = endRow?.ts;
  // A run cut off by a restart (last row a detach) stops growing at that row.
  const lastRow = rows.at(-1);
  const limit = ended ?? (lastRow?.type === 'run_detached' ? lastRow.ts : at);
  const mainLine = (r: LogRow) => dataOf(r).track === undefined;

  // D18: main-line pauses and detaches, clipped to the run, counted once.
  const pauses: Iv[] = [];
  rows.forEach((r, i) => {
    if (r.type === 'run_paused' && mainLine(r)) {
      pauses.push([r.ts, findAfter(rows, i, (x) => x.type === 'run_resumed' && mainLine(x))?.ts ?? limit]);
    } else if (r.type === 'run_detached') {
      pauses.push([r.ts, rows[i + 1]?.ts ?? limit]);
    }
  });
  const pausedMs = sum(merge(pauses.filter(([a]) => a >= started && a < limit).map(([a, b]): Iv => [a, Math.min(b, limit)])));

  // D17: the last wait that ended at or before this start and after the previous start.
  const wait = queued.filter(([, b]) => b <= started && (prevStart === undefined || b > prevStart)).at(-1);

  // D19: a step ends at the next start on its track that is not nested in it, else the track's end, else the run end.
  const steps: RunTiming['steps'] = [];
  rows.forEach((r, i) => {
    if (r.type !== 'step_started') return;
    const d = dataOf(r), step = String(d.step), track = d.track === undefined ? undefined : String(d.track);
    const next = findAfter(rows, i, (x) => x.type === 'step_started' && dataOf(x).track === d.track && !((dataOf(x).parents as unknown[] | undefined) ?? []).includes(step));
    const fin = next ?? (track === undefined ? undefined : findAfter(rows, i, (x) => x.type === 'track_ended' && dataOf(x).track === d.track));
    steps.push({ step, ...(track === undefined ? {} : { track }), ...span(r.ts, fin?.ts ?? ended, limit) });
  });

  // D20: the main line lasts the run; a helper has a span per start of its step, else one from its own row.
  const agents: RunTiming['agents'] = [];
  for (const r of rows) {
    if (r.type !== 'agent_started') continue;
    const d = dataOf(r), agent = String(d.agent), step = d.step === undefined ? undefined : String(d.step);
    if (step === undefined) { agents.push({ agent, ...span(r.ts, ended, limit) }); continue; }
    const startsStep = (x: LogRow) => (x.type === 'subagent_started' && dataOf(x).step === step) || (x.type === 'track_started' && dataOf(x).track === step);
    const endsStep = (x: LogRow) => (x.type === 'subagent_result' && dataOf(x).step === step) || (x.type === 'track_ended' && dataOf(x).track === step);
    const starts = rows.map((x, i) => [x, i] as const).filter(([x]) => startsStep(x));
    if (!starts.length) agents.push({ agent, step, ...span(r.ts, ended, limit) });
    for (const [x, i] of starts) agents.push({ agent, step, ...span(x.ts, findAfter(rows, i, endsStep)?.ts ?? ended, limit) });
  }

  // D20: a group entry takes the tracks started while one of its members is still live.
  type Member = { track: string; started: number; ended?: number };
  const entries: Array<{ group: string; members: Member[] }> = [];
  for (const r of rows) {
    const d = dataOf(r);
    if (r.type === 'track_started') {
      const group = String(d.group ?? ''), m: Member = { track: String(d.track), started: r.ts };
      const open = entries.filter((e) => e.group === group && e.members.some((x) => x.ended === undefined)).at(-1);
      if (open) open.members.push(m); else entries.push({ group, members: [m] });
    } else if (r.type === 'track_ended') {
      const m = entries.flatMap((e) => e.members).filter((x) => x.track === String(d.track) && x.ended === undefined).at(-1);
      if (m) m.ended = r.ts;
    }
  }
  const groups: RunTiming['groups'] = entries.map((e) => {
    const ends = e.members.map((m) => m.ended ?? ended);
    const gStart = Math.min(...e.members.map((m) => m.started));
    const gEnd = ends.every((x) => x !== undefined) ? Math.max(...(ends as number[])) : undefined;
    return {
      group: e.group, members: e.members.map((m) => m.track), started: gStart,
      ...(gEnd === undefined ? {} : { ended: gEnd }),
      wallMs: Math.max(0, (gEnd ?? limit) - gStart),
      workMs: e.members.reduce((n, m) => n + span(m.started, m.ended ?? ended, limit).workMs, 0),
    };
  });

  return { runId, ...span(started, ended, limit), workMs: Math.max(0, limit - started - pausedMs), queuedMs: wait ? Math.max(0, wait[1] - wait[0]) : 0, pausedMs, steps, agents, groups };
}

export function sessionTimings(rows: LogRow[], at: number): SessionTiming {
  const sessionId = rows[0]?.sessionId ?? '';
  const started = rows[0]?.ts ?? at;
  const statuses = rows.filter((r) => r.type === 'status');
  const last = statuses.at(-1);
  const lastWord = last ? String(dataOf(last).status) : undefined;
  const ended = lastWord === 'closed' ? last!.ts : undefined;
  // A parallel task session logs no status row: it settles at its last row.
  const settled = lastWord === 'idle' || lastWord === 'closed' ? last!.ts : last ? undefined : rows.at(-1)?.ts;

  const working: Iv[] = [];
  let from: number | undefined;
  for (const r of statuses) {
    if (String(dataOf(r).status) === 'running') from ??= r.ts;
    else if (from !== undefined) { working.push([from, r.ts]); from = undefined; }
  }
  if (from !== undefined) working.push([from, at]);

  const queued = queuedIntervals(rows, at);
  const queuedMs = sum(queued);
  const ids = [...new Set(rows.filter((r) => r.runId).map((r) => r.runId!))];
  const runs: RunTiming[] = [];
  let prevStart: number | undefined;
  for (const id of ids) {
    const mine = rows.filter((r) => r.runId === id);
    const run = runTiming(id, mine, queued, prevStart, at);
    prevStart = run.started;
    runs.push(run);
  }
  return { sessionId, ...span(started, ended, at), workMs: Math.max(0, sum(working) - queuedMs), queuedMs, ...(settled === undefined ? {} : { settled }), runs };
}

export function parallelTimings(sessions: SessionTiming[], at: number): ParallelTiming {
  const started = sessions.length ? Math.min(...sessions.map((s) => s.started)) : undefined;
  const ended = sessions.length && sessions.every((s) => s.settled !== undefined) ? Math.max(...sessions.map((s) => s.settled!)) : undefined;
  return {
    ...(started === undefined ? {} : { started }),
    ...(ended === undefined ? {} : { ended }),
    wallMs: started === undefined ? 0 : Math.max(0, (ended ?? at) - started),
    workMs: sessions.reduce((n, s) => n + s.workMs, 0),
    queuedMs: sessions.reduce((n, s) => n + s.queuedMs, 0),
    tasks: sessions.length,
  };
}
