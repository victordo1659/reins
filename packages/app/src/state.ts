import type { Media } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import type { SessionStatus } from '@reins/server/session.js';

import { doneOf, tasksOf, type Tasks } from './tasks.js';
export interface Call { failed?: true; stopped?: true; result?: unknown; media?: Media[]; show?: true; refused?: string; ms?: number }
/** One `cards_unsent` row. `old`: it was written before the page opened. */
export interface Unsent { seq: number; text: string; media: Media[]; old?: true }
export interface Sess {
  id: string; cwd: string; status: SessionStatus; rows: LogRow[]; lastSeq: number; lastTs: number; cost: number;
  /** A reply cost something nobody knows (no cost on its row, or marked unknown): `cost` is at least this much, never the exact figure. */
  costUnknown?: true;
  explicitTitle?: string; firstMessage?: string; engine?: string; model?: string; effort?: string;
  /** The server's words when the session's provider is not installed or is disabled (spec 9.4). */
  missing?: string;
  /** The providers the session may be offered models of (installed and enabled), from the last /api/state. */
  installed?: string[];
  replaySeq?: number;
  open: string[]; answers: Record<string, string>; closed: Record<string, string>;
  detached: string[]; calls: Record<number, Call>; queue: Array<{ seq: number; tool: string; ts: number; id?: string }>;
  /** The words of a refusal whose call is not known yet: the `tool_result` right after it names the call. */
  refusal?: string;
  /** Unsent text that waits for an empty box, and the rows it came from. */
  refill?: string; refillFrom?: Unsent[];
  /** Unsent before the page opened: it becomes the refill when the replay is done and nothing was sent after it. */
  unsent?: Unsent[];
  /** The AI's own task list (tasks.ts). */
  tasks?: Tasks;
  /** Background items alive now (W33 D7), by id, from `bg_started` until `bg_ended`. */
  bg?: Record<string, { name: string; command?: string; startedAt: number; helpers?: true }>;
  /** The person archived it (Close in More): it sits under Archived in Chats until a message or Unarchive. From /api/state. */
  archived?: true;
  /** When the person pinned the chat. From /api/state. */
  pinned?: number;
}
/** `autoApprove`: the one switch for all of Reins, from /api/state and then from live `settings` rows (never from replayed ones: their order across chats is not the user's last choice). */
export interface State { sessions: Record<string, Sess>; replayed?: boolean; autoApprove?: boolean }
export interface SessionView { id: string; cwd: string; title?: string; status: SessionStatus; createdAt?: number; updatedAt?: number; engine?: string; model?: string; effort?: string; archived?: boolean;
  provider?: { status: 'ok' } | { status: 'missing' | 'gone'; words: string }; switchTo?: Array<{ provider: string }>;
  pinned?: number }

export const initial = (): State => ({ sessions: {} });

// What /api/state says about a session's provider; it changes when a provider is installed, disabled or removed, so it is read again for a session already known.
const providerFacts = (v: SessionView): Pick<Sess, 'missing' | 'installed'> => ({
  ...(v.provider && v.provider.status !== 'ok' ? { missing: v.provider.words } : {}), ...(v.switchTo ? { installed: v.switchTo.map((t) => t.provider) } : {}),
});

const blank = (id: string): Sess => ({
  id, cwd: '', status: 'idle', rows: [], lastSeq: 0, lastTs: 0, cost: 0,
  open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [],
});
const d = (r: LogRow) => (r.data ?? {}) as Record<string, any>;

export function loadSessions(state: State, views: SessionView[], autoApprove?: boolean): State {
  const sessions = { ...state.sessions };
  for (const v of views) {
    const known = sessions[v.id];
    if (known) {
      const { missing: _m, installed: _i, archived: _a, pinned: _p, ...rest } = known;
      const kept = { ...rest, ...(v.archived ? { archived: true as const } : {}), ...(v.pinned ? { pinned: v.pinned } : {}) };
      if (v.provider || v.switchTo) sessions[v.id] = { ...kept, ...providerFacts(v) };
      else if (!!v.archived !== !!known.archived || v.pinned !== known.pinned) sessions[v.id] = { ...kept, ...(known.missing ? { missing: known.missing } : {}), ...(known.installed ? { installed: known.installed } : {}) };
      continue;
    }
    sessions[v.id] = { ...blank(v.id), ...(state.replayed ? { replaySeq: 0 } : {}), cwd: v.cwd, status: v.status, ...(v.title ? { explicitTitle: v.title } : {}),
      ...(v.engine ? { engine: v.engine } : {}), ...(v.model ? { model: v.model } : {}), ...(v.effort ? { effort: v.effort } : {}), ...providerFacts(v) };
    if (v.archived) sessions[v.id] = { ...sessions[v.id]!, archived: true };
    if (v.pinned) sessions[v.id] = { ...sessions[v.id]!, pinned: v.pinned };
  }
  return { ...state, sessions, ...(autoApprove !== undefined ? { autoApprove } : {}) };
}

/** Freeze history only after the SSE replay marker, not its first 16ms batch. */
export function finishReplay(state: State): State {
  if (state.replayed) return state;
  return { ...state, replayed: true, sessions: Object.fromEntries(Object.entries(state.sessions).map(([id, { unsent, ...s }]) => [id, {
    ...s, replaySeq: s.lastSeq, ...(unsent ? refillOf([...unsent, ...(s.refillFrom ?? [])]) : {}),
  }])) };
}
export const isFresh = (sess: Sess, seq: number, seenSeq = 0): boolean => seq > Math.max(sess.replaySeq ?? Infinity, seenSeq);

/** What a person sent: a message, or a card typed while the agent works. */
const sent = (row: LogRow, x: Record<string, any>): boolean => !x.by && (row.type === 'message' ? (x.role ?? 'user') === 'user'
  : row.type === 'card_queued' && (x.kind === 'steer' || x.kind === 'now') && x.source !== 'auto');
const joined = (texts: string[]): string => texts.filter(Boolean).join('\n\n');
const refillOf = (from: Unsent[]) => ({ refill: joined(from.map((u) => u.text)), refillFrom: from });

/** `map` with one more entry. `own` holds the maps this batch made itself: only the first change of a batch copies (a long chat has thousands of calls). */
function add<T extends object>(map: T, key: string | number, value: unknown, own: Set<object>): T {
  const to = own.has(map) ? map : { ...map };
  own.add(to);
  (to as Record<string | number, unknown>)[key] = value;
  return to;
}

function apply(s: Sess, row: LogRow, loadedAt: number, own: Set<object>): Sess {
  const n: Sess = { ...s, lastSeq: row.seq, lastTs: row.ts };
  n.rows.push(row);
  const x = d(row);
  if (sent(row, x)) {
    delete n.unsent;
    // another window sent it
    if (s.refill && s.refill === (x.text ?? x.card)) { delete n.refill; delete n.refillFrom; }
    else if (s.refillFrom) {
      // it was given to another window, which may have changed the words before it sent them
      const back = backSeq(s.id);
      const left = s.refillFrom.filter((u) => u.seq > back);
      if (!left.length) { delete n.refill; delete n.refillFrom; } else if (left.length < s.refillFrom.length) Object.assign(n, refillOf(left));
    }
  }
  if (row.runId) {
    if (row.type === 'run_detached') n.detached = [...s.detached.filter((r) => r !== row.runId), row.runId];
    else if (s.detached.includes(row.runId)) n.detached = s.detached.filter((r) => r !== row.runId);
  }
  switch (row.type) {
    case 'session_created':
      n.cwd = x.cwd ?? n.cwd;
      if (x.title) n.explicitTitle = x.title;
      if (typeof x.engine === 'string') n.engine = x.engine;
      if (typeof x.model === 'string' && x.model) n.model = x.model;
      if (typeof x.effort === 'string' && x.effort) n.effort = x.effort;
      break;
    case 'status':
      n.status = x.status;
      if (x.status !== 'closed' && row.ts >= loadedAt) delete n.archived; // a message woke it (replayed history does not)
      break;
    case 'settings':
      if (typeof x.title === 'string') n.explicitTitle = x.title;
      if (typeof x.model === 'string') { if (x.model) n.model = x.model; else delete n.model; } // '' is the default
      if (typeof x.engine === 'string' && x.engine) n.engine = x.engine; // a switch to another provider
      if (typeof x.effort === 'string') { if (x.effort) n.effort = x.effort; else delete n.effort; } // '' drops a level the new provider lacks
      break;
    case 'message':
      // all done and the person goes on: a new job. An earlier message written anew: the turns that made the list are gone.
      if (s.tasks && (x.replaces !== undefined || (x.by === undefined && doneOf(s.tasks.items) === s.tasks.items.length))) delete n.tasks;
      if (n.firstMessage === undefined && typeof x.text === 'string') n.firstMessage = x.text.length > 60 ? `${x.text.slice(0, 60).trimEnd()}…` : x.text;
      break;
    case 'question': n.open = [...s.open, x.id]; break;
    case 'answer':
      n.open = s.open.filter((q) => q !== x.questionId);
      n.answers = add(s.answers, x.questionId, x.by === 'fence' ? `${x.answer} (auto: fence)` : x.by === 'auto' ? `${x.answer} (auto)` : x.answer, own);
      break;
    case 'question_closed':
      n.open = s.open.filter((q) => q !== x.questionId);
      n.closed = { ...s.closed, [x.questionId]: x.why ?? '' };
      break;
    case 'turn_ended':
      if (typeof x.cost === 'number') n.cost = s.cost + x.cost;
      if (x.unknown === true || typeof x.cost !== 'number') n.costUnknown = true;
      if (x.by === undefined && x.stopped !== true && x.compact !== true) { if (s.tasks?.used) n.tasks = { ...s.tasks, used: false }; else delete n.tasks; }   // a stopped or a compressing turn had no chance to touch the list
      if (x.by === undefined) { n.queue = []; delete n.refusal; }   // a review's or learn pass's cost row is not this turn's end
      break;
    case 'bg_started':
      if (typeof x.bg === 'string') n.bg = { ...s.bg, [x.bg]: { name: String(x.name ?? x.bg), ...(typeof x.command === 'string' ? { command: x.command } : {}), startedAt: row.ts, ...(x.kind === 'helpers' ? { helpers: true as const } : {}) } };
      break;
    case 'bg_ended':   // a background helper set's own spend: no turn_ended carries it (server `spentOf` counts it too)
      if (s.bg && typeof x.bg === 'string') { const { [x.bg]: _gone, ...rest } = s.bg; n.bg = rest; }
      if (typeof x.cost === 'number') n.cost = s.cost + x.cost;
      // helpers cut by a crash end with no cost on the row: that is not free
      if (x.unknown === true || (typeof x.cost !== 'number' && s.bg?.[x.bg]?.helpers)) n.costUnknown = true;
      break;
    case 'media_spent':   // Read aloud or voice input: no turn carries it (server `spentOf` counts it too)
      if (typeof x.cost === 'number') n.cost = s.cost + x.cost;
      if (x.unknown === true) n.costUnknown = true;
      break;
    case 'engine_cost': if (x.unknown === true) n.costUnknown = true; break;   // a call that failed with a spend nobody knows
    case 'turn_failed': n.queue = []; delete n.refusal; break;
    case 'cards_unsent': {
      if (!Array.isArray(x.cards)) break;
      const byReins = new Set(n.rows.flatMap((r) => (r.type === 'card_queued' && d(r).by ? [d(r).card] : [])));   // not the person's words: they stay in the feed only
      const one: Unsent = { seq: row.seq, text: joined(x.cards.filter((c: unknown) => !byReins.has(c))), media: Array.isArray(x.media) ? x.media : [] };
      if (!one.text && !one.media.length) break;
      if (row.ts < loadedAt) n.unsent = [...(s.unsent ?? []), { ...one, old: true }];
      else Object.assign(n, refillOf([...(s.refillFrom ?? []), one]));
      break;
    }
    case 'engine':
      if (x.type === 'tool_call') n.tasks = tasksOf(x) ?? s.tasks;
      if (x.type === 'tool_call') n.queue = [...s.queue, { seq: row.seq, tool: x.tool, ts: row.ts, ...(typeof x.id === 'string' ? { id: x.id } : {}) }];
      // The loop logs a refusal without an id, right before the result of the same call, which has one. Older logs have no ids: the oldest open call.
      else if (x.type === 'refusal' && x.id === undefined && s.queue.some((c) => c.id !== undefined)) n.refusal = x.reason;
      else if (x.type === 'tool_result' || x.type === 'refusal') {
        const at = x.type === 'refusal' ? (x.id === undefined ? 0 : s.queue.findIndex((c) => c.id === x.id)) : s.queue.findIndex((c) => (x.id !== undefined && c.id !== undefined ? c.id === x.id : c.tool === x.tool));
        const call = s.queue[at];
        const refused = x.type === 'refusal' ? x.reason : s.refusal !== undefined && x.error === true && x.output === s.refusal ? s.refusal : undefined;
        delete n.refusal;
        if (call) {
          n.queue = s.queue.filter((_, i) => i !== at);
          n.calls = add(s.calls, call.seq, { ...(refused !== undefined ? { refused } : { result: x.output, ...(x.stopped === true ? { stopped: true as const } : x.error === true ? { failed: true as const } : {}), ...(Array.isArray(x.media) && x.media.length ? { media: x.media } : {}), ...(x.show === true ? { show: true } : {}) }), ms: row.ts - call.ts }, own);
        }
      }
      break;
  }
  return n;
}

export const reduce = (state: State, row: LogRow, loadedAt: number): State => reduceAll(state, [row], loadedAt);

/** One batch of rows: each touched session's `rows` is copied once, then appended to, so a long replay is linear. */
export function reduceAll(state: State, rows: LogRow[], loadedAt: number): State {
  const sessions = { ...state.sessions };
  const copied = new Set<string>();
  const own = new Set<object>();
  let autoApprove = state.autoApprove;
  for (const row of rows) {
    let s = sessions[row.sessionId] ?? { ...blank(row.sessionId), ...(state.replayed ? { replaySeq: 0 } : {}) };
    if (row.seq <= s.lastSeq) continue;
    if (!copied.has(s.id)) { s = { ...s, rows: [...s.rows] }; copied.add(s.id); }
    sessions[s.id] = apply(s, row, loadedAt, own);
    if (state.replayed && row.type === 'settings' && typeof d(row).autoApprove === 'boolean') autoApprove = d(row).autoApprove;
  }
  return copied.size ? { ...state, sessions, ...(autoApprove !== undefined ? { autoApprove } : {}) } : state;
}

export const dropSessions = (st: State, ids: string[]): State => ({ ...st, sessions: Object.fromEntries(Object.entries(st.sessions).filter(([id]) => !ids.includes(id))) });

// The last unsent row whose text came back, per chat and for all windows: a load does not bring it back again.
const BACK = 'reins-refilled:';
const backSeq = (id: string): number => { try { return Number(localStorage.getItem(BACK + id)) || 0; } catch { return 0; } };
const markBack = (id: string, seq: number) => { try { localStorage.setItem(BACK + id, String(seq)); } catch { /* storage is off: nothing is kept */ } };

/** The unsent text for an empty box, with its attachments. The caller shows both: they are given once. */
export function takeRefill(state: State, id: string, input: string): { state: State; text: string; media?: Media[] } {
  const s = state.sessions[id];
  if (!s?.refillFrom || input !== '') return { state, text: input };
  const { refill: _text, refillFrom, ...rest } = s;
  const next = { ...state, sessions: { ...state.sessions, [id]: rest } };
  const back = backSeq(id);
  // An old one that came back already is dropped. A new one goes to every open window: a hidden window must not take it from the one in use.
  const from = refillFrom.filter((u) => !u.old || u.seq > back);
  if (!from.length) return { state: next, text: input };
  markBack(id, Math.max(back, from.at(-1)!.seq));
  const media = from.flatMap((u) => u.media);
  return { state: next, text: joined(from.map((u) => u.text)), ...(media.length ? { media } : {}) };
}

export const title = (s: Sess) => s.explicitTitle || s.firstMessage || 'New chat';
/** The chat's goal: the newest `goal` row's text ('' clears it). */
export function goalOf(s: Sess): string | undefined {
  for (let i = s.rows.length - 1; i >= 0; i--) if (s.rows[i]!.type === 'goal') return (s.rows[i]!.data as { text?: string } | null)?.text || undefined;
  return undefined;
}
export const openQuestions =(s: Sess) => s.rows.filter((r) => r.type === 'question' && s.open.includes(d(r).id));
export const afterOf = (st: State) => Object.values(st.sessions).filter((s) => s.lastSeq > 0).map((s) => `${s.id}:${s.lastSeq}`).join(',');

export function mergeOutput(rows: LogRow[]): LogRow[] {
  const out: LogRow[] = [];
  for (const r of rows) {
    const prev = out.at(-1);
    if (r.type === 'command_output' && prev?.type === 'command_output' && prev.runId === r.runId) {
      out[out.length - 1] = { ...prev, data: { chunk: String(d(prev).chunk ?? '') + String(d(r).chunk ?? '') } };
    } else out.push(r);
  }
  return out;
}

export const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;

// The browser tab's title: a hidden tab says that a session needs you.
export const pageTitle = (st: State) => {
  const n = railGroups(st).waiting.length;
  return n ? `(${n}) waiting · Reins` : 'Reins';
};

export function railGroups(st: State, grouped: ReadonlySet<string> = new Set()) {
  const all = Object.values(st.sessions);
  const byNew = (a: Sess, b: Sess) => b.lastTs - a.lastTs;
  const live = all.filter((s) => !s.archived);
  const waiting = live.filter((s) => s.status === 'waiting').sort(byNew);
  const archived = all.filter((s) => s.archived && !grouped.has(s.id)).sort(byNew);
  // pinned chats have their own group, oldest pin first, so that list does not jump
  const pinned = live.filter((s) => s.pinned).sort((a, b) => a.pinned! - b.pinned!);
  const map = new Map<string, Sess[]>();
  // a chat of a parallel run is listed by its run, except while it waits for you
  for (const s of live.filter((s) => !grouped.has(s.id) || s.status === 'waiting')) map.set(s.cwd, [...(map.get(s.cwd) ?? []), s]);
  // the folder sorts by its newest chat and keeps its head when every chat is pinned, or "New chat in this folder" would be lost
  const groups = [...map].map(([cwd, list]) => ({ cwd, list: list.sort(byNew) }))
    .sort((a, b) => b.list[0]!.lastTs - a.list[0]!.lastTs)
    .map(({ cwd, list }) => ({ cwd, name: folderName(cwd), sessions: list.filter((s) => !s.pinned) }));
  return { waiting, pinned, groups, archived };
}
