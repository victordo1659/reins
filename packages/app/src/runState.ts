import type { Receipt, StepKind, Workflow } from '@reins/core';
import { KINDS } from './canvasKinds.js';
import { flatSteps } from './canvas.js';
import type { LogRow } from '@reins/server/store.js';
import { openQuestions, type Sess } from './state.js';
import { liveRows } from '../../server/src/live-rows.js';
import { runRows, stepStatus, type StepMap } from './stepStatus.js';
import { money } from './unknown.js';
import { trackTitle } from './stepStatus.js';
import { offersStop } from './questions.js';
import { statusOf } from './viewEvents.js';

// What the view of a step in the run says about its usage slice (see KindView.slice).
const sliceOf = (v: RunView, id?: string) => KINDS[v.stepsAtStart?.find((s) => s.id === id)?.kind as StepKind]?.slice;

export type RunPhase = 'none' | 'busy' | 'running' | 'waiting' | 'done' | 'stopped' | 'paused' | 'failed';
export interface RunCard { text: string; kind: 'steer' | 'now'; state: 'queued' | 'delivered' | 'unsent' }
export interface Pos { n: number; m: number }
export interface RunView {
  runId?: string; workflow?: string; live: boolean; phase: RunPhase;
  stepsAtStart?: Array<{ id: string; kind: string; title?: string }>;
  steps: StepMap;
  current: string[];
  endedAt?: string;
  went: Array<{ from: string; to: string }>;
  open: LogRow[];
  cards: RunCard[];
  receipt?: Receipt; error?: string;
  turns: number; cost: number; startedAt?: number; endedTs?: number;
  costUnknown?: true;                // a reply of the run cost something nobody knows: `cost` is at least this much
  last?: { seq: number; text: string };
  stepOf: Map<number, string>;
  thinking?: number;                 // tokens, while the newest engine row of the live run is a thinking row
  slice?: { step: string; spent: number; usd: number };   // the open USD slice, from the newest run turn_ended
  sub?: { step: string; title: string; label?: string };   // the subagent at work: subagent_started, gone at its result or the run's end
  tracks?: Array<{ key: string; title: string; paused: boolean; ended: boolean }>;   // the tracks the run started, first started first; absent when none
  budget?: Workflow['budget'];       // from the session's run_started row; an older run has none
  usdLimit?: number;                // the workflow's USD limit after allowances (the newest run_resumed with `usd` and no `step`)
}

type Data = Record<string, any>;
const data = (r: LogRow) => (r.data ?? {}) as Data;

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};
const tail = (v: RunView) => [
  `${v.turns} turn${v.turns === 1 ? '' : 's'}`,
  ...(v.startedAt !== undefined && v.endedTs !== undefined ? [clock(v.endedTs - v.startedAt)] : []),
  money(v.cost, v.costUnknown),
];
export const thinkingWords = (tokens: number) => `thinking… ~${tokens.toLocaleString('en-US')} tokens`;
const where = (word: string, v: RunView) => (v.endedAt ? `${word} at \`${v.endedAt}\`` : word);

// One line for one track or none ("Running `step`"), a count and the titles for more ("Running 2 at once: A, B"); a paused track says so.
const running = (v: RunView) => {
  const live = (v.tracks ?? []).filter((t) => !t.ended);
  if (live.length < 2) return v.current.length ? `Running \`${v.current.at(-1)}\`` : 'Running';
  const shown = live.slice(0, 3).map((t) => trackTitle(t.title) + (t.paused ? ' (paused)' : '')).join(', ');
  return `Running ${live.length} at once: ${shown}${live.length > 3 ? ` and ${live.length - 3} more` : ''}`;
};

// ponytail: the newest run only; a history picker would pass a run id. Cards are matched by text, first in first out; `cards_unsent` by position (it has no run id).
export const PHASE: Record<RunPhase, { words: (v: RunView, pos?: Pos) => string; ended: boolean; resumable: boolean }> = {
  none: { words: () => '', ended: false, resumable: false },
  // a switch card after an ended run waits in phase busy: say so, not "working"
  busy: { words: (v, pos) => (v.open.length ? PHASE.waiting.words(v, pos) : 'The agent is working (not a playbook run).'), ended: false, resumable: false },
  running: {
    words: (v, pos) => `${running(v)}${pos ? ` · step ${pos.n} of ${pos.m}` : ''}${v.sub ? ` · subagent ${v.sub.title} on ${v.sub.label ?? 'the session model'}` : ''}${v.thinking !== undefined ? ` · ${thinkingWords(v.thinking)}` : ''}`,
    ended: false, resumable: false,
  },
  waiting: {
    words: (v) => {
      const kinds = v.open.map((r) => data(r).kind).filter((k): k is string => typeof k === 'string');
      return `Waiting for you${kinds.length ? ` · ${kinds.join(', ')} question` : ''}`;
    },
    ended: false, resumable: false,
  },
  done: { words: (v) => ['Done', ...tail(v)].join(' · '), ended: true, resumable: false },
  stopped: { words: (v) => [where('Stopped', v), ...tail(v)].join(' · '), ended: true, resumable: false },
  paused: { words: (v) => `${where('Left paused', v)}. Resume continues it.`, ended: true, resumable: true },
  failed: { words: (v) => `${where('Failed', v)}: ${v.error ?? 'the run failed'}`, ended: true, resumable: true },
};

// One per track: the begin/end pairs (a step, a turn) are paired inside one track.
interface Acc { track: string; v2: boolean; inTurn: boolean; started: string[] }
type Fold = (r: LogRow, x: Data, v: RunView, a: Acc) => void;

const trackOf = (v: RunView, key: unknown, f: (t: NonNullable<RunView['tracks']>[number]) => void) => { const t = v.tracks?.filter((k) => k.key === key).at(-1); if (t) f(t); };
const begin = (v: RunView, path: string[]) => { v.current = path; delete v.endedAt; };
const setStep: Fold = (_r, x, v, a) => {
  if (typeof x.step === 'string' && !(a.v2 && v.current.at(-1) === x.step)) begin(v, [x.step]);
};
const ends: Fold = (_r, _x, v) => { v.endedAt = v.current.at(-1); v.current = []; delete v.error; delete v.sub; }; // an old error goes with the next end; run_detached sets its own after
const delivered = (text: unknown, v: RunView) => {
  const c = v.cards.find((k) => k.state === 'queued' && k.text === text);
  if (c) c.state = 'delivered';
};
const ENGINE: Record<string, Fold> = {
  text: (r, x, v) => { if (typeof x.step !== 'string') v.last = { seq: r.seq, text: String(x.text ?? '') }; },   // a subagent's text (it has a step) is not the run's reply
  card_delivered: (_r, x, v) => delivered(x.card, v),
};

const FOLD: Record<string, Fold> = {
  run_started: (r, x, v) => {
    v.startedAt ??= r.ts;
    const b = x.budget;
    if (b && typeof b.turns === 'number' && typeof b.minutes === 'number') v.budget = { turns: b.turns, minutes: b.minutes, ...(typeof b.usd === 'number' ? { usd: b.usd } : {}) };
    if (Array.isArray(x.steps)) {
      v.stepsAtStart = x.steps.filter((s: Data) => typeof s?.id === 'string' && typeof s.kind === 'string')
        .map((s: Data) => ({ id: s.id, kind: s.kind, ...(typeof s.title === 'string' ? { title: s.title } : {}) }));
    }
  },
  step_started: (_r, x, v, a) => {
    if (typeof x.step !== 'string') return;
    a.v2 = true;
    const parents: string[] = Array.isArray(x.parents) ? x.parents.filter((p: unknown) => typeof p === 'string') : [];
    begin(v, [...parents, x.step]);
    a.started.push(x.step);
    // a block outlives nothing: its model step closes or replaces the slice, so the item goes with it
    if (!a.track && sliceOf(v, x.step) === 'opens') delete v.slice;
  },
  turn_started: (r, x, v, a) => { setStep(r, x, v, a); a.inTurn = true; },
  track_started: (_r, x, v) => {
    if (typeof x.track === 'string') (v.tracks ??= []).push({ key: x.track, title: typeof x.title === 'string' ? x.title : x.track, paused: false, ended: false });
  },
  track_ended: (_r, x, v) => { trackOf(v, x.track, (t) => { t.ended = true; t.paused = false; }); },
  run_paused: (_r, x, v, a) => { if (a.track) trackOf(v, x.track, (t) => { t.paused = true; }); },
  subagent_started: (_r, x, v, a) => {
    if (!a.track && typeof x.step === 'string' && typeof x.title === 'string') v.sub = { step: x.step, title: x.title, ...(typeof x.label === 'string' ? { label: x.label } : {}) };
  },
  subagent_result: (_r, _x, v, a) => { if (!a.track) delete v.sub; },
  step_skipped: (_r, _x, v, a) => { if (!a.track) delete v.sub; },
  engine_cost: (_r, x, v) => { if (x.unknown === true) v.costUnknown = true; },   // a call that failed with a spend nobody knows
  say: (r, x, v) => { v.last = { seq: r.seq, text: String(x.text ?? '') }; },
  turn_failed: (r, x, v) => { v.last = { seq: r.seq, text: String(x.error ?? '') }; },
  turn_ended: (_r, x, v, a) => {
    v.turns += 1;
    if (typeof x.cost === 'number') v.cost += x.cost;
    if (x.unknown === true || typeof x.cost !== 'number') v.costUnknown = true;
    if (a.track) return;   // the slice meter is the main line's
    const s = x.slice;
    if (s && typeof s.step === 'string' && typeof s.spent === 'number' && typeof s.usd === 'number') v.slice = { step: s.step, spent: s.spent, usd: s.usd };
    else delete v.slice;
  },
  // the run logs the new limit with an allowance, so the meter keeps no copy of the allowance rule; a slice's allowance names its step
  run_resumed: (_r, x, v, a) => {
    if (a.track) trackOf(v, x.track, (t) => { t.paused = false; });
    if (typeof x.usd !== 'number') return;
    if (x.step === undefined) v.usdLimit = x.usd;
    else if (v.slice && v.slice.step === x.step) v.slice = { step: v.slice.step, spent: v.slice.spent, usd: x.usd };
  },
  card_queued: (_r, x, v) => {
    if ((x.kind === 'steer' || x.kind === 'now') && x.source !== 'auto') v.cards.push({ text: String(x.card ?? ''), kind: x.kind, state: 'queued' });
  },
  card_delivered: (_r, x, v) => delivered(x.card, v),
  engine: (r, x, v, a) => ENGINE[x.type as string]?.(r, x, v, a),
  receipt: (r, _x, v) => { v.receipt = r.data as Receipt; },
  run_finished: ends,
  run_stopped: ends,
  run_detached: (r, x, v, a) => {
    ends(r, x, v, a);
    if (typeof x.error === 'string') v.error = x.error;
  },
};
const END = new Set(['run_finished', 'run_stopped', 'run_detached']);

const thinkingRow = (r: LogRow) => r.type === 'engine' && data(r).type === 'thinking';

/** Seqs of the head of each burst: the thinking rows of one run with no other engine row between them. The parser emits several count rows per burst and, with summaries on, one row with the text: the text row draws, else the last count row. */
export function thinkingHeads(rows: LogRow[]): Set<number> {
  const heads = new Set<number>();
  let prev: LogRow | undefined;
  let texted = false;   // the burst already has its text row
  for (const r of rows) {
    if (r.type !== 'engine') continue;
    const same = prev && thinkingRow(prev) && thinkingRow(r) && prev.runId === r.runId;
    if (!same) texted = false;
    else if (!texted) heads.delete(prev!.seq);
    if (thinkingRow(r) && typeof data(r).text === 'string') { heads.add(r.seq); texted = true; }
    else if (thinkingRow(r) && !texted) heads.add(r.seq);
    prev = r;
  }
  return heads;
}

/** The newest engine row, when it is a thinking row: the agent is thinking right now (if the session is busy). */
export function thinkingNow(rows: LogRow[]): { seq: number; tokens: number } | undefined {
  const r = rows.filter((x) => x.type === 'engine').at(-1);
  return r && thinkingRow(r) && typeof data(r).tokens === 'number' ? { seq: r.seq, tokens: data(r).tokens } : undefined;
}

export function runView(s: Sess): RunView {
  const chat = liveRows(s.rows);   // a run in a replaced part is not the chat's run
  const { rows, workflow, live } = runRows(chat);
  const v: RunView = {
    live, phase: 'none', steps: stepStatus(rows), current: [], went: [], open: openQuestions(s),
    cards: [], turns: 0, cost: 0, stepOf: new Map(),
    ...(workflow !== undefined ? { workflow } : {}), ...(rows.length ? { runId: rows[0]!.runId! } : {}),
  };
  const accs = new Map<string, Acc>();
  const paths = new Map<string, string[]>();   // each track's own path; `v.current` is the main line's
  let finish: LogRow | undefined;
  let closeAt = -1;
  for (const r of rows) {
    const x = data(r);
    const track = typeof x.track === 'string' ? x.track : '';
    let a = accs.get(track);
    if (!a) accs.set(track, (a = { track, v2: false, inTurn: false, started: [] }));
    // a track's row folds against the track's own path and leaves the main line's as it was
    const main = track ? { current: v.current, endedAt: v.endedAt } : undefined;
    if (main) { v.current = paths.get(track) ?? []; delete v.endedAt; }
    // a kind's event whose view rule says `cursor` moves the current step like a turn does (the view carries the name, not this file)
    (Object.hasOwn(FOLD, r.type) ? FOLD[r.type] : statusOf(r.type)?.cursor ? setStep : undefined)?.(r, x, v, a);
    const at = v.current.at(-1);
    if (at && (a.v2 || a.inTurn)) v.stepOf.set(r.seq, at);
    if (main) {
      paths.set(track, v.current);
      v.current = main.current;
      if (main.endedAt === undefined) delete v.endedAt; else v.endedAt = main.endedAt;
    }
    if (r.type === 'turn_ended' || r.type === 'turn_failed') a.inTurn = false;
    if (END.has(r.type)) { finish = r; v.endedTs = r.ts; }
    if (r.type === 'receipt' || r.type === 'run_detached') closeAt = r.seq;
  }
  v.went = [...accs.values()].flatMap(({ started }) => started.flatMap((to, i) => (i > 0 && started[i - 1] !== to ? [{ from: started[i - 1]!, to }] : [])));
  if (live) {
    delete v.endedTs;
    delete v.error; // resumed: the failure it left is history
    const t = thinkingNow(rows);
    if (t) v.thinking = t.tokens;
  }

  if (closeAt >= 0) {
    for (const r of chat) {
      if (r.seq <= closeAt || r.type !== 'cards_unsent' || r.runId !== undefined || !Array.isArray(data(r).cards)) continue;
      for (const text of data(r).cards as string[]) {
        const c = v.cards.find((k) => k.state === 'queued' && k.text === text);
        if (c) c.state = 'unsent'; else v.cards.push({ text, kind: 'steer', state: 'unsent' });
      }
    }
  }

  const working = s.status === 'running' || s.status === 'waiting';
  const lastSeq = rows.at(-1)?.seq ?? 0;
  const next = chat.some((r) => r.seq > lastSeq && (r.type === 'message' || r.type === 'question'));
  if (!rows.length) v.phase = working ? 'busy' : 'none';
  else if (live) v.phase = s.status === 'waiting' ? 'waiting' : 'running';
  else if (working && next) v.phase = 'busy';
  else v.phase = finish?.type === 'run_stopped' ? 'stopped' : finish?.type === 'run_detached' ? (v.error !== undefined ? 'failed' : 'paused') : 'done';
  return v;
}

export function sameSteps(a: Array<{ id: string; kind: string }>, b: Array<{ id: string; kind: string }>): boolean {
  return a.length === b.length && a.every((s, i) => s.id === b[i]!.id && s.kind === b[i]!.kind);
}

export function firstRowOf(v: RunView, rows: LogRow[], step: string): number | undefined {
  const have = new Set(rows.map((r) => r.seq));
  for (const [seq, id] of v.stepOf) if (id === step && have.has(seq)) return seq;
  return undefined;
}

export function stepPos(w: Workflow, current: string[]): Pos | undefined {
  const i = w.steps.findIndex((s) => flatSteps([s]).some((k) => current.includes(k.id)));
  return i < 0 ? undefined : { n: i + 1, m: w.steps.length };
}

export type MeterItem = { key: 'turns' | 'minutes' | 'usd' | 'block'; text: string; level: 'ok' | 'near' | 'over'; enforced: boolean };
const OVER: Record<MeterItem['key'], string> = {
  turns: ' · turn budget used: the run stops',
  minutes: ' · over (not enforced)',
  usd: ' · USD budget used: the run pauses',
  block: ' · block budget used: the run pauses',
};
// a subagent's finished reply over its slice does not pause the run (it is noted and its result kept); a capped reply does, on the usd card, and then the block's words apply
const SUBAGENT_OVER = ' · subagent budget used';
export function meter(v: RunView, budget: Workflow['budget'], now: number): MeterItem[] {
  const ms = Math.max(0, (v.endedTs ?? now) - (v.startedAt ?? now));
  const seconds = Math.floor(ms / 1000);
  const usd = v.usdLimit ?? budget.usd ?? 0;
  const of = (limit: number, words: string) => (limit ? ` / ${words}` : '');   // 0 turns or minutes: the playbook has no such limit
  const clock = `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  const values: Array<{ key: MeterItem['key']; used: number; limit: number; text: string }> = [
    { key: 'turns', used: v.turns, limit: budget.turns || Infinity, text: `${v.turns}${of(budget.turns, String(budget.turns))} turns` },
    { key: 'minutes', used: ms / 60_000, limit: budget.minutes || Infinity, text: clock + of(budget.minutes, `${budget.minutes}m`) },
    ...(budget.usd === undefined ? [] : [{ key: 'usd' as const, used: v.cost, limit: usd, text: `${money(v.cost, v.costUnknown)} / $${usd.toFixed(2)}` }]),
    ...(v.slice ? [{ key: 'block' as const, used: v.slice.spent, limit: v.slice.usd, text: `${v.slice.step}: ${money(v.slice.spent)} / $${v.slice.usd.toFixed(2)}` }] : []),
  ];
  return values.map(({ key, used, limit, text }) => {
    const level = used >= limit ? 'over' : used >= limit * 0.8 ? 'near' : 'ok';
    const enforced = key !== 'minutes';
    return { key, text: text + (level === 'over' ? (key === 'block' && sliceOf(v, v.slice?.step) === 'own' && !v.open.some((r) => data(r).kind === 'usd') ? SUBAGENT_OVER : OVER[key]) : level === 'near' ? ' · near' : ''), level, enforced };
  });
}

/** The chat's own turn holds on the person: an open question that is not a background helper's. A helper's card outside a run is the turn's own only while the helpers call is still open. */
// ponytail: a background helper that asks during a later foreground helpers call reads as the turn's own; the server would have to mark the card to tell them apart.
export function waitsForPerson(s: Sess): boolean {
  return openQuestions(s).some((q) => q.runId !== undefined || !data(q).owner) || (s.open.length > 0 && helpersCallOpen(s.rows));
}
const helpersCallOpen = (rows: LogRow[]) => {
  const closed = new Set<unknown>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    const x = data(r);
    if (r.type === 'message') return false;
    if (r.type !== 'engine' || x.tool !== 'reins_helpers') continue;
    if (x.type === 'tool_result' || x.type === 'refusal') closed.add(x.id);
    else if (x.type === 'tool_call' && !closed.has(x.id)) return true;
  }
  return false;
};

export interface RunLineView {
  head: string; pos?: string; attempt?: string; tail: string;
  title?: string;                    // the step's title, only while a question is open: the Chat tab shows it in place of the words
  progress?: number;                 // 0 to 1, the step's place in the list
  cue?: MeterItem;                   // the first budget item that is near or over
  asking: boolean;
}

/** The run line's words, from one RunView. It shows while a run is live or any question is open; with no run it holds the status words only. */
export function runLineOf(v: RunView, now: number): RunLineView | undefined {
  const asking = v.open.length > 0;
  if (!v.live && !asking) return undefined;
  if (!v.live) return { head: PHASE.waiting.words(v).replace(/`/g, ''), tail: '', asking };
  const { thinking: _t, sub: _s, ...still } = v;
  const words = PHASE[v.phase].words(still).replace(/`/g, '');
  const several = (v.tracks ?? []).filter((t) => !t.ended).length > 1;
  const step = several ? undefined : v.current.at(-1);
  const i = step === undefined ? -1 : (v.stepsAtStart ?? []).findIndex((s) => s.id === step);
  const total = v.stepsAtStart?.length ?? 0;
  const attempts = [...v.current].reverse().map((id) => v.steps[id]?.attempts).find((a) => a !== undefined);
  const title = i < 0 ? undefined : v.stepsAtStart![i]!.title ?? step;
  const usd = v.budget?.usd;
  const cue = v.budget && v.phase === 'running' ? meter(v, v.budget, now).find((m) => m.level !== 'ok') : undefined;
  return {
    head: v.phase === 'waiting' || title === undefined ? words : title,
    ...(asking && title !== undefined ? { title } : {}),
    ...(i < 0 ? {} : { pos: `step ${i + 1} of ${total}`, progress: (i + 1) / total }),
    ...(attempts === undefined ? {} : { attempt: `attempt ${attempts}` }),
    tail: [`${v.turns} turn${v.turns === 1 ? '' : 's'}`, ...(v.startedAt === undefined ? [] : [clock(now - v.startedAt)]),
      money(v.cost, v.costUnknown) + (usd === undefined ? '' : ` of $${usd}`)].join(' · '),
    ...(cue ? { cue } : {}),
    asking,
  };
}

// One Stop on screen: a card that offers Stop is it. There is no Pause: the stop card already asks Resume or Stop.
export const showStop = (run: RunView, sess: Sess): boolean =>
  (sess.status === 'running' || sess.status === 'waiting') && !run.open.some((r) => offersStop((r.data as { kind: string }).kind));

export function didNotStart(rows: LogRow[], afterSeq: number): string | undefined {
  const after = rows.filter((r) => r.seq > afterSeq);
  if (after.some((r) => r.type === 'run_started')) return undefined;
  const busy = after.findIndex((r) => r.type === 'status' && ['running', 'waiting'].includes(data(r).status));
  if (busy < 0 || !after.slice(busy + 1).some((r) => r.type === 'status' && data(r).status === 'idle')) return undefined;
  const note = after.filter((r) => r.type === 'note' && typeof data(r).text === 'string').at(-1);
  return note ? String(data(note).text) : 'The run did not start.';
}
