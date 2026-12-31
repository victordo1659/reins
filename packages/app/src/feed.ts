// The Reins feed's grouping (pure, no React, no DOM): the run is a rein, its steps are knots on it, what the agent does in a step hangs under the knot.
import type { LogRow } from '@reins/server/store.js';
import { KINDS } from './canvasKinds.js';
import { drawable, hidden } from './rows/hidden.js';
import { duration } from './elapsed.js';
import { holds, statusOf } from './viewEvents.js';
import type { RunView } from './runState.js';
import { STATE_WORDS } from './stepStatus.js';
import { brief, money } from './unknown.js';

export type KnotState = 'running' | 'waiting' | 'done' | 'failed' | 'stuck' | 'stopped' | 'paused';
export interface Knot {
  key: string;                       // `${runId}:${n}` (n per run id, continues across a resume) or `turn:${seq}`
  type: 'step' | 'turn';
  runId?: string; step?: string; kind?: string; title: string; depth: number; pass: number; // pass 2 = "2nd time"
  skipped?: true;                    // the user left it with Skip
  state: KnotState; why?: string; asking: boolean; // asking: holds an open question: forced open
  running: boolean;                  // the knot of view.current.at(-1) in the newest live strand, while it runs: working bead, flow
  start: number; end?: number;       // row ts (display only; order is by seq)
  cost: number; tools: { count: number; one?: string };
  beads: LogRow[]; first: number;    // drawable rows; seq of the opening row
}
export type CardState = { state: 'queued' | 'mid-turn' | 'next-turn' | 'interrupt' | 'unsent'; landed?: string };
export type Piece =
  | { type: 'note'; row: LogRow }                       // a user message pinned to the rein
  | { type: 'bead'; row: LogRow }                       // a loose bead between knots
  | { type: 'turn'; knot: Knot }                        // a plain turn (no toggle)
  | { type: 'run'; runId: string; workflow: string; newest: boolean; state: KnotState | 'live';
      items: Array<{ knot: Knot } | { row: LogRow }>;   // knots and mid-strand beads (run_detached, notes) in seq order
      end: LogRow[] };                                  // the receipt
// pending: sent, no answer yet, so the working line shows
// asked: tool-call row seq -> the raw answer a person gave to its question (e.g. y, or n too risky); the call row shows it as a mark
export interface Feed { pieces: Piece[]; now?: Knot; cards: Map<number, CardState>; pending?: boolean; asked: Map<number, string> }

// ponytail: re-walks every row once per 16 ms batch (as mergeOutput does); make it incremental if a 5,000-row log is slow. A loop's passes are separate knots ("2nd time"); an inline playbook's inner steps are knots named by their prefixed ids; rows are placed by the cursor (the strand's current knot).
type Data = Record<string, any>;
type Run = Extract<Piece, { type: 'run' }>;
type Ended = { state: 'done' | 'stopped' | 'paused' | 'failed'; why?: string; ts: number };
interface Strand { piece: Run; steps: Array<{ id: string; kind?: string; title?: string }>; v2: boolean; n: number; knots: Knot[]; cur?: Knot; ended?: Ended }
interface Walk {
  pieces: Piece[]; strands: Map<string, Strand>; plain?: Knot; plains: number; cards: Map<number, CardState>;
  queued: Array<{ seq: number; text: string; scope: string }>; // cards waiting for their delivery, first in first out; scope = run id or '' (plain)
  evidence: Map<Knot, { state: 'failed' | 'stuck'; why?: string }>;
  answers: Map<string, { answer: string; by?: string; ts: number }>; asked: Map<number, string>;
}
// a structural handler returns true when the row is consumed (it is not a bead)
type Fold = (w: Walk, row: LogRow, x: Data, s?: Strand) => boolean;

const data = (r: LogRow) => (r.data ?? {}) as Data;
const ENDED: Record<Ended['state'], KnotState> = { done: 'done', stopped: 'stopped', paused: 'paused', failed: 'failed' };

export const KNOT: Record<KnotState, { words: string; open: boolean; mark: 'dot' | 'ring' | 'broken' | 'square' | 'hollow' }> = {
  running: { words: STATE_WORDS.active, open: true, mark: 'dot' },
  waiting: { words: STATE_WORDS.waiting, open: true, mark: 'ring' },
  done: { words: STATE_WORDS.done, open: false, mark: 'dot' },
  failed: { words: STATE_WORDS.failed, open: true, mark: 'broken' },
  stuck: { words: STATE_WORDS.stuck, open: true, mark: 'broken' },
  stopped: { words: STATE_WORDS.stopped, open: true, mark: 'square' },
  paused: { words: STATE_WORDS.paused, open: true, mark: 'hollow' },
};

/** A knot holding an open question is always open. A plain turn folds its work only when it is done and not opened by the user; a step takes the user's choice, else its state's default. */
export const isOpen = (k: Knot, choice: boolean | undefined): boolean => k.asking || (k.type === 'turn' ? k.state !== 'done' || choice === true : choice ?? KNOT[k.state].open);

export function ordinal(n: number): string {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** The visible words of a knot in three runs, so the component can colour the state: title, ` · state …`, ` · cost · tools · pass`.
 *  `at`: the clock, for a plain turn that is running (it has no end yet); an ended turn keeps its duration. */
export function knotParts(k: Knot, at?: number): { title: string; state: string; rest: string } {
  const words = (k.skipped && k.state === 'done' ? 'skipped' : KNOT[k.state].words) + (k.why ? ` (${k.why})` : '');
  if (k.type === 'turn') {
    const span = k.end ?? (k.state === 'running' ? at : undefined);
    return { title: k.title, state: ` · ${words}${span === undefined ? '' : ` · ${duration(Math.max(0, span - k.start))}`}`, rest: k.cost > 0 ? ` · ${brief(k.cost)}` : '' };
  }
  const dur = k.end !== undefined ? duration(k.end - k.start) : undefined;
  const worked = k.cost > 0 || k.tools.count > 0;
  const state = !dur ? words : k.state === 'done' && worked && !k.skipped ? `${words} in ${dur}` : `${words} · ${dur}`;
  const rest = [
    ...(k.cost > 0 ? [money(k.cost)] : []),
    ...(k.tools.count === 1 ? [`used ${k.tools.one}`] : k.tools.count > 1 ? [`used ${k.tools.count} tools`] : []),
    ...(k.pass > 1 ? [`${ordinal(k.pass)} time`] : []),
  ];
  return { title: k.title, state: ` · ${state}`, rest: rest.map((r) => ` · ${r}`).join('') };
}
export const knotLine = (k: Knot): string => { const p = knotParts(k); return p.title + p.state + p.rest; };
/** The working line while a check runs ("Checking: npm test"); undefined: the caller keeps its own words. */
export function workingWords(rows: LogRow[]): string | undefined {
  const last = rows.at(-1);
  const c = last?.type === 'check_started' ? (last.data as { command?: unknown } | undefined)?.command : undefined;
  return typeof c === 'string' ? `Checking: ${c}` : undefined;
}
/** The working line's state (a key of the phrase pack) by the tool the agent is using; a tool not here has no state. */
export const STATE_OF: Record<string, string> = {
  Read: 'reading', Glob: 'reading', Grep: 'reading', Write: 'editing', Edit: 'editing', Bash: 'running', PowerShell: 'running',
  web_search: 'searching', web_fetch: 'fetching', browser: 'browsing', computer: 'computer', reins_helpers: 'helpers',
};
/** What the working line is about: the state (a key of the phrase pack) and the one thing it is on (file, command, host, query), from the last open tool call or a running check. */
export function workingNow(rows: LogRow[]): { state: string; specific?: string; since: number } | undefined {
  const last = rows.at(-1);
  const cmd = last?.type === 'check_started' ? (last.data as { command?: unknown } | undefined)?.command : undefined;
  if (typeof cmd === 'string') return { state: 'running', specific: cmd.slice(0, 40), since: last!.ts };
  // the restore point wait: the newest row that draws, or waits, is a wait note (a tool call after it would be an engine row)
  let newest: LogRow | undefined;
  for (let i = rows.length - 1; i >= 0 && !newest; i--) if (drawable(rows[i]!) || waitNote(rows[i]!)) newest = rows[i];
  if (newest && waitNote(newest)) return { state: 'thinking', specific: 'Taking a restore point', since: newest.ts };
  const closed = new Set<unknown>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    const d = data(r);
    if (r.type !== 'engine') continue;
    if (d.type === 'tool_result' || d.type === 'refusal') closed.add(d.id ?? d.tool);
    else if (d.type === 'tool_call' && !closed.has(d.id ?? d.tool)) {
      const state = STATE_OF[d.tool as string];
      if (!state) return undefined;
      const inp = (d.input ?? {}) as Record<string, unknown>;
      const one = [inp.command, inp.path, inp.file_path, inp.url, inp.query, inp.pattern, inp.question, inp.window].find((v) => typeof v === 'string' && v !== '') as string | undefined;
      const specific = one === undefined ? undefined : state === 'browsing' || state === 'fetching' ? hostOf(one) : state === 'reading' || state === 'editing' ? one.split(/[\\/]/).pop() : one;
      return { state, ...(specific ? { specific: specific.slice(0, 40) } : {}), since: r.ts };
    }
  }
  return undefined;
}
const waitNote = (r: LogRow) => r.type === 'note' && data(r).wait === true;
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };
/** The toggle's accessible name: it contains the visible text, and adds the id (when the title differs) and the run's age. */
export function knotName(k: Knot, older: boolean): string {
  if (k.type === 'turn') return knotLine(k);
  const p = knotParts(k);
  return `Step ${p.title}${k.step !== undefined && k.step !== p.title ? ` (${k.step})` : ''}${p.state}${p.rest}${older ? ' (earlier run)' : ''}`;
}

const blank = (key: string, type: Knot['type'], title: string, row: LogRow): Knot => ({
  key, type, title, depth: 0, pass: 1, state: 'running', asking: false, running: false, start: row.ts, cost: 0, tools: { count: 0 }, beads: [], first: row.seq,
});

function strandOf(w: Walk, row: LogRow): Strand {
  let s = w.strands.get(row.runId!);
  if (!s) {
    const piece: Run = { type: 'run', runId: row.runId!, workflow: '', newest: false, state: 'live', items: [], end: [] };
    s = { piece, steps: [], v2: false, n: 0, knots: [] };
    w.strands.set(row.runId!, s);
    w.pieces.push(piece);
  }
  return s;
}

function openKnot(s: Strand, row: LogRow, step: string, parents: string[], kind?: string): Knot {
  const decl = s.steps.find((d) => d.id === step);
  const k = kind ?? decl?.kind;
  const label = k !== undefined ? (KINDS as Record<string, { card?: { label: string } }>)[k]?.card?.label : undefined;
  const knot: Knot = {
    ...blank(`${row.runId}:${++s.n}`, 'step', decl?.title ?? label ?? step, row),
    runId: row.runId!, step, depth: Math.min(parents.length, 3), pass: s.knots.filter((x) => x.step === step).length + 1,
    ...(k !== undefined ? { kind: k } : {}),
  };
  s.knots.push(knot);
  s.piece.items.push({ knot });
  s.cur = knot;
  return knot;
}
const latest = (s: Strand, step: unknown) => s.knots.filter((k) => k.step === step).at(-1);

/** The newest user message with only loose rows (a memory row, a note) after it: what the person is waiting on. */
function sentMessage(pieces: Piece[]): LogRow | undefined {
  for (let i = pieces.length - 1; i >= 0; i--) {
    const p = pieces[i]!;
    if (p.type === 'bead') continue;
    return p.type === 'note' && p.row.type === 'message' && (data(p.row).role ?? 'user') === 'user' ? p.row : undefined;
  }
  return undefined;
}
function openPlain(w: Walk, row: LogRow): Knot {
  const k = blank(`turn:${row.seq}`, 'turn', `Reply ${++w.plains}`, row);
  // The turn began when the person sent the message, not at its first engine row (the model's first words come seconds later).
  const sent = sentMessage(w.pieces);
  if (sent && sent.ts <= row.ts) k.start = sent.ts;
  w.plain = k;
  w.pieces.push({ type: 'turn', knot: k });
  return k;
}
function closePlain(w: Walk, ts: number, state: KnotState, why?: string) {
  const k = w.plain;
  if (!k) return;
  Object.assign(k, { state, end: ts }, why !== undefined ? { why } : {});
  w.plain = undefined;
}

// A card waits for its delivery, first in first out by text, inside its own run (or the plain thread).
function deliver(w: Walk, scope: string, text: unknown, state: CardState['state'], landed?: string): boolean {
  const i = w.queued.findIndex((c) => c.scope === scope && c.text === text);
  if (i < 0) return false;
  w.cards.set(w.queued[i]!.seq, { state, ...(landed !== undefined ? { landed } : {}) });
  w.queued.splice(i, 1);
  return true;
}
const delivery: Fold = (w, _row, x, s) => deliver(w, s?.piece.runId ?? '', x.card, x.channel === 'next-turn' || x.channel === 'interrupt' ? x.channel : 'mid-turn', s?.cur?.step);

const endOf = (state: Ended['state']): Fold => (_w, row, x, s) => {
  if (s) { s.ended = { state, ts: row.ts, ...(typeof x.error === 'string' ? { why: x.error } : {}) }; s.cur = undefined; }
  return true;
};

// Structural rows, keyed by type or `engine:<sub-type>`. They run BEFORE the drawable filter: a hidden command_result still fails its knot.
export const ROLE: Record<string, Fold> = {
  message: (w, row, x) => {
    closePlain(w, row.ts, 'stopped'); // a message is only logged when nothing is in flight: an open turn never ended
    if (x.fromCards === true) for (const c of [...w.queued]) if (c.scope === '' && typeof x.text === 'string' && x.text.includes(c.text)) deliver(w, '', c.text, 'next-turn');
    w.pieces.push({ type: 'note', row });
    return true;
  },
  // a side question stands beside the turn it was asked in: never folded into it, and it never ends it
  btw: (w, row) => { w.pieces.push({ type: 'bead', row }); return true; },
  btw_answer: (w, row) => { w.pieces.push({ type: 'bead', row }); return true; },
  status: (w, row, x) => { if (x.status === 'idle' || x.status === 'closed') closePlain(w, row.ts, 'stopped'); return false; },
  run_started: (_w, _row, x, s) => {
    if (s) {
      if (typeof x.workflow === 'string') s.piece.workflow = x.workflow;
      if (Array.isArray(x.steps)) s.steps = x.steps.filter((d: Data) => typeof d?.id === 'string').map((d: Data) => ({ id: d.id, kind: d.kind, title: d.title }));
    }
    return true;
  },
  step_started: (_w, row, x, s) => {
    if (s && typeof x.step === 'string') {
      s.v2 = true;
      openKnot(s, row, x.step, Array.isArray(x.parents) ? x.parents : [], typeof x.kind === 'string' ? x.kind : undefined);
    }
    return true;
  },
  // beside the steps, not in the skipped one: that folds shut
  step_skipped: (_w, row, x, s) => {
    const k = s && latest(s, x.step);
    if (k) k.skipped = true;
    s?.piece.items.push({ row });
    return !!s;
  },
  // older logs have no step_started: the first turn or gate of a step opens its knot
  turn_started: (_w, row, x, s) => { if (s && !s.v2 && typeof x.step === 'string' && s.cur?.step !== x.step) openKnot(s, row, x.step, []); return true; },
  turn_ended: (w, row, x, s) => {
    if (s) { const k = latest(s, x.step) ?? s.cur; if (k && typeof x.cost === 'number') k.cost += x.cost; return true; }
    // a row with `by` is a cost row, not a turn end: a turn's own cost (cost) is added to the open turn, a review's or a learn pass's belongs to no turn
    if (typeof x.by === 'string') { if (x.by === 'cost' && w.plain && typeof x.cost === 'number') w.plain.cost += x.cost; return true; }
    const k = w.plain ?? openPlain(w, row);
    if (typeof x.cost === 'number') k.cost += x.cost;
    closePlain(w, row.ts, x.stopped === true ? 'stopped' : 'done');
    return true;
  },
  turn_failed: (w, row, x, s) => {
    if (s) return true;
    w.plain ??= openPlain(w, row);
    closePlain(w, row.ts, 'failed', String(x.error ?? '').slice(0, 160));
    // The failure is drawn as its own row: it carries Retry (and Log in for a login failure).
    return false;
  },
  // A tool question that has an answer is not a card: an automatic yes shows nothing; a person's answer is a mark on the tool row it was about.
  question: (w, row, x, s) => {
    const a = x.kind === 'tool' ? w.answers.get(String(x.id)) : undefined;
    if (!a) return false;
    // an answer logged before W50 has no `by`: a yes at the very moment of its question was automatic
    const auto = a.by !== undefined || (a.answer === 'y' && a.ts === row.ts);
    if (auto) return a.answer === 'y';
    // ponytail: with no callId (an old log) it pairs with the newest call of its knot, because the engine logs the tool_call row before it asks (loop/engine.ts:914, 997)
    const beads = (s ? s.cur : w.plain)?.beads ?? [];
    const calls = beads.filter((r) => r.type === 'engine' && data(r).type === 'tool_call');
    const call = (typeof x.callId === 'string' ? calls.find((r) => data(r).id === x.callId) : undefined) ?? calls.at(-1);
    if (!call) return false;
    w.asked.set(call.seq, a.answer);
    return true;
  },
  gate_approved: () => true,
  run_resumed: () => true,
  link_budget_exceeded: () => true,
  command_result: (w, _row, x, s) => {
    const k = s && latest(s, x.step);
    if (k && typeof x.exitCode === 'number') { if (x.exitCode !== 0) w.evidence.set(k, { state: 'failed', why: `exit ${x.exitCode}` }); else w.evidence.delete(k); }
    return true;
  },
  run_finished: endOf('done'),
  run_stopped: endOf('stopped'),
  // a detach stays a bead in the middle of the strand (Resume lives on it)
  run_detached: (w, row, x, s) => { endOf(typeof x.error === 'string' ? 'failed' : 'paused')(w, row, x, s); return false; },
  receipt: (_w, row, _x, s) => { s?.piece.end.push(row); return !!s; },
  card_queued: (w, row, x, s) => {
    if ((x.kind === 'steer' || x.kind === 'now') && x.source !== 'auto') {
      w.queued.push({ seq: row.seq, text: String(x.card ?? ''), scope: s?.piece.runId ?? '' });
      w.cards.set(row.seq, { state: 'queued' });
    }
    return x.kind === 'stop';
  },
  card_delivered: delivery,
  'engine:card_delivered': delivery,
  cards_unsent: (w, _row, x) => {
    if (Array.isArray(x.cards)) {
      for (const text of x.cards) {
        const i = w.queued.findIndex((c) => c.scope === '' && c.text === text);
        const j = i >= 0 ? i : w.queued.map((c) => c.text).lastIndexOf(text);
        if (j >= 0) { w.cards.set(w.queued[j]!.seq, { state: 'unsent' }); w.queued.splice(j, 1); }
      }
    }
    return false;
  },
};
// A kind's event with a `status` rule in its view is structure too (not a bead), unless the views hide it: `opens` opens the step's knot in a log without
// `step_started`; a rule that ends in `failed` or `stuck` marks the knot (the step the rule names, or the strand's current knot with `step: 'track'`).
function kindRole(type: string): Fold | undefined {
  const r = statusOf(type);
  if (!r || hidden.has(type)) return undefined;
  return (w, row, x, s) => {
    if (r.opens && s && !s.v2 && typeof x.step === 'string' && s.cur?.step !== x.step) openKnot(s, row, x.step, []);
    if ((r.state === 'failed' || r.state === 'stuck') && (!r.when || holds(x, r.when))) {
      const k = r.step === 'track' ? s?.cur : s && latest(s, x.step);
      if (k) w.evidence.set(k, { state: r.state, ...(typeof r.why === 'string' ? { why: r.why } : {}) });
    }
    return true;
  };
}

// rows that open a plain turn when none is open (a question or a note never does)
const OPENS = new Set(['engine', 'say']);

function place(w: Walk, row: LogRow, s?: Strand) {
  if (s) {
    if (!s.cur) { s.piece.items.push({ row }); return; }
    s.cur.beads.push(row);
    const e = data(row);
    if (row.type === 'engine' && e.type === 'tool_call') {
      s.cur.tools.count += 1;
      if (s.cur.tools.count === 1) s.cur.tools.one = String(e.tool ?? 'a tool'); else delete s.cur.tools.one;
    }
    return;
  }
  // the background review's rows stay in the log for the Inspector but are never drawn in the chat
  if (!s && data(row).step === 'review') return;
  // a subagent's rows (step set, no run) join an open turn but never open one: nothing would close it
  const k = w.plain ?? (OPENS.has(row.type) && typeof data(row).step !== 'string' ? openPlain(w, row) : undefined);
  if (!k) { w.pieces.push({ type: 'bead', row }); return; }
  k.beads.push(row);
  const e = data(row);
  if (row.type === 'engine' && e.type === 'tool_call') {
    k.tools.count += 1;
    if (k.tools.count === 1) k.tools.one = String(e.tool ?? 'a tool'); else delete k.tools.one;
  }
}

/** One walk in seq order (never by ts) over the merged rows. */
export function feed(rows: LogRow[], view: RunView, openQuestions: ReadonlySet<string>, busy = false): Feed {
  const w: Walk = { pieces: [], strands: new Map(), plains: 0, cards: new Map(), queued: [], evidence: new Map(), answers: new Map(), asked: new Map() };
  for (const row of rows) if (row.type === 'answer') { const x = data(row); w.answers.set(String(x.questionId), { answer: String(x.answer), ...(typeof x.by === 'string' ? { by: x.by } : {}), ts: row.ts }); }
  // what the served views say of an event type, looked up once per type and walk: a long chat has thousands of rows of a few types
  const roles = new Map<string, Fold | undefined>(), hides = new Map<string, boolean>();
  const roleOf = (type: string) => { if (!roles.has(type)) roles.set(type, kindRole(type)); return roles.get(type); };
  const isHidden = (type: string) => { if (!hides.has(type)) hides.set(type, hidden.has(type)); return hides.get(type)!; };
  const draws = (row: LogRow) => drawable(row, isHidden);
  for (const row of rows) {
    const x = data(row);
    const key = row.type === 'engine' ? `engine:${x.type}` : row.type;
    const s = row.runId !== undefined ? strandOf(w, row) : undefined;
    const role: Fold | undefined = Object.hasOwn(ROLE, key) ? ROLE[key] : roleOf(row.type);   // own entries only: a type like `__proto__` is no role
    // a later row of the same run id (a resume's note, the next step) clears the strand's end; the receipt hangs after it.
    // A run that finished (its end state is not an open one) is final: the draft and memory rows it leaves behind carry its id but are not the run going on.
    if (s?.ended && KNOT[ENDED[s.ended.state]].open && row.type !== 'receipt' && (role !== undefined || draws(row))) s.ended = undefined;
    if (role?.(w, row, x, s)) continue;
    if (!draws(row)) continue;
    place(w, row, s);
  }

  let now: Knot | undefined;
  for (const s of w.strands.values()) {
    const live = s.piece.runId === view.runId && view.live;
    const current = live ? view.current.at(-1) : undefined;
    const last = new Map(s.knots.map((k) => [k.step, k]));
    s.knots.forEach((k, i) => {
      const next = s.knots[i + 1];
      const viewed = live && last.get(k.step) === k ? view.steps[k.step!] : undefined;
      const ev = w.evidence.get(k);
      k.asking = k.beads.some((r) => r.type === 'question' && openQuestions.has(String(data(r).id)));
      if (next) k.end = next.start; else if (s.ended) k.end = s.ended.ts;
      if (viewed?.state) {
        k.state = viewed.state === 'active' ? 'running' : viewed.state;
        if (viewed.why) k.why = viewed.why;
      } else if (ev) { k.state = ev.state; if (ev.why) k.why = ev.why; }
      else if (!next && s.ended) { k.state = ENDED[s.ended.state]; if (s.ended.why) k.why = s.ended.why; }
      else k.state = next ? 'done' : live ? 'running' : 'stopped';
      if (current !== undefined && last.get(current) === k) { now = k; k.running = k.state === 'running'; }
    });
    s.piece.newest = s.piece.runId === view.runId;
    s.piece.state = live ? 'live' : s.ended ? ENDED[s.ended.state] : 'stopped';
  }
  const open = w.plain;
  if (open) {
    open.asking = open.beads.some((r) => r.type === 'question' && openQuestions.has(String(data(r).id)));
    open.running = true;
    now ??= open;
  }
  // sent, not yet answered: busy, no run on screen, no open turn, and the newest user message has only loose rows after it
  const pending = busy && !view.live && !open && sentMessage(w.pieces) !== undefined;
  return { pieces: w.pieces, ...(now ? { now } : {}), ...(pending ? { pending } : {}), cards: w.cards, asked: w.asked };
}
