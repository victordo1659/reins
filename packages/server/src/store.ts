import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RunEventRecord, RunSnapshot } from '@reins/core';
import type { AutoCall, Draft, DraftBody, DraftBy, DraftState, LedgerBy, LedgerRow, Preference, StoreKey, UsageRow } from './growth-types.js';
import type { TextHit } from './mods/types.js';
import type { Redactor } from './secrets.js';
import type { CallRow, Sums, Who } from './usage-types.js';

export const defaultStorePath = () => path.join(os.homedir(), '.reins', 'reins.db');

/** Whether a text holds `q`, in any case of any alphabet (the search page finds its snippet the same way). */
const anyCase = (q: string): RegExp => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
/** How many chat lines one step of a search reads. */
const FIND_PAGE = 1000;

export type Store = ReturnType<typeof openStore>;

export interface SessionRow {
  id: string; cwd: string; engine: string; model?: string; effort?: string; title?: string;
  engineSessionId?: string; createdAt: number; updatedAt: number;
  /** When the person archived the chat (the Close action); a new message or Unarchive clears it. */
  archivedAt?: number;
  /** When the person pinned the chat; Unpin clears it. */
  pinnedAt?: number;
  /** The Windows shell this chat opened with first; it keeps it. None: the chat has not opened yet, or is older than this. */
  shell?: 'powershell' | 'bash';
}
export interface LogRow { sessionId: string; seq: number; ts: number; runId?: string; type: string; data: unknown }
export interface ParallelTask { name: string; sessionId: string }
export type ParallelPhase = 'setup' | 'running' | 'merging' | 'gating' | 'done' | 'failed' | 'interrupted';
export interface ParallelJobTask { name: string; branch: string; dir: string; playbook: string; prompt?: string; model?: string; effort?: string; needs?: string[]; files?: string[]; basedOn?: string[] }
/** `null` in `limit` is no limit. `seen`: the last `jobs.stall` normalized failures, newest last. */
export interface ParallelFix { tries: number; redirects: number; limit: { tries: number | null; redirects: number | null }; state?: 'fixing' | 'planning' | 'asking'; planner?: string; direction?: string; reason?: string; seen?: string[] }
export interface ParallelJob {
  repo: string; branch: string; head: string; folder: string;
  install?: string; gate?: string; gateRetry?: string; gateWeight?: number; reports?: string;
  runBranch?: ParallelJobTask; tip?: string; checking?: { task: string; before: string }; failures?: Record<string, string>;
  plannerModel?: string; plannerEffort?: string; runner?: string; expectFail?: Array<{ file?: string; test?: string; reason: string }>;
  fix?: Record<string, ParallelFix>; flaky?: Record<string, string[]>; accepted?: Record<string, string>; halted?: boolean;
  installed?: Record<string, string>;
  /** The chat that started the run (none from the CLI or the app form), and the note of each copy the fix loop gave up on. */
  owner?: string; capped?: Record<string, string>;
  tasks: ParallelJobTask[];
  words: string; merged: string[]; notMerged: Array<{ name: string; why: string }>;
  conflict?: { task: string; files: string[]; why: string }; gateResult: 'pass' | 'fail' | 'not run';
}
export type ParallelPatch = { phase?: ParallelPhase; tasks?: ParallelTask[]; job?: Partial<ParallelJob> };
/** W55: the calls of one local day, model, who, chat and folder, added up. */
export type UsageSum = Sums & { day: string; model: string; who: Who; chat: string | null };
const localDay = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export interface ParallelRow { id: string; title: string; capUsd?: number; approve?: 'fence'; createdAt: number; tasks: ParallelTask[]; phase?: ParallelPhase; job?: ParallelJob }

const toParallel = (r: any): ParallelRow => {
  let tasks: ParallelTask[] = [];
  try { const v = JSON.parse(r.tasks); if (Array.isArray(v)) tasks = v; } catch { /* a value that does not parse reads as no tasks */ }
  let job: ParallelJob | undefined;
  try { if (r.job != null) job = JSON.parse(r.job); } catch { /* a value that does not parse reads as no job */ }
  return {
    id: r.id, title: r.title, ...(r.cap_usd != null ? { capUsd: r.cap_usd } : {}), ...(r.approve === 'fence' ? { approve: 'fence' as const } : {}), createdAt: r.created_at, tasks,
    ...(r.phase != null ? { phase: r.phase } : {}), ...(job ? { job } : {}),
  };
};

const toSession = (r: any): SessionRow => ({
  id: r.id, cwd: r.cwd, engine: r.engine,
  ...(r.model != null ? { model: r.model } : {}),
  ...(r.effort != null ? { effort: r.effort } : {}),
  ...(r.title != null ? { title: r.title } : {}),
  ...(r.engine_session_id != null ? { engineSessionId: r.engine_session_id } : {}),
  createdAt: r.created_at, updatedAt: r.updated_at,
  ...(r.archived_at != null ? { archivedAt: r.archived_at } : {}),
  ...(r.pinned_at != null ? { pinnedAt: r.pinned_at } : {}),
  ...(r.shell != null ? { shell: r.shell } : {}),
});

const toLog = (r: any): LogRow => ({
  sessionId: r.session_id, seq: r.seq, ts: r.ts,
  ...(r.run_id != null ? { runId: r.run_id } : {}),
  type: r.type, data: JSON.parse(r.data),
});

const DRAFT_UNREADABLE = 'This draft could not be read.';
const toDraft = (r: any): Draft => {
  const head = {
    id: r.id, store: r.store, cwd: r.cwd, by: r.by as DraftBy, title: r.title, createdAt: r.created_at,
    ...(r.decided_at != null ? { decidedAt: r.decided_at } : {}),
    ...(r.session_id != null ? { sessionId: r.session_id } : {}),
    ...(r.run_id != null ? { runId: r.run_id } : {}),
  };
  let body: DraftBody | undefined;
  try {
    const v = JSON.parse(r.body);
    if (v && (v.what === 'workflow' || v.what === 'note' || v.what === 'hide')) body = v;
  } catch { /* a body that does not parse reads as a discarded note */ }
  if (!body) return { ...head, state: 'discarded', words: DRAFT_UNREADABLE, body: { what: 'note', title: r.title, text: '' } };
  return { ...head, state: r.state as DraftState, ...(r.words != null ? { words: r.words } : {}), body };
};

const toPref = (r: any): Preference => ({
  id: r.id, store: r.store, text: r.text, createdAt: r.created_at, updatedAt: r.updated_at, hidden: r.hidden === 1,
  ...(r.from_session != null && r.from_seq != null ? { from: { sessionId: r.from_session, seq: r.from_seq } } : {}),
  ...(r.by === 'auto' ? { by: 'auto' as const } : {}),
});

const toUsage = (r: any): UsageRow => ({
  store: r.store, id: r.id, title: r.title, firstSeen: r.first_seen,
  ...(r.last_used != null ? { lastUsed: r.last_used } : {}),
  recalls: r.recalls, useful: r.useful, notUseful: r.not_useful,
  ...(r.kept_at != null ? { keptAt: r.kept_at } : {}),
});

const toLedger = (r: any): LedgerRow => {
  let before: LedgerRow['before'];
  try { if (r.before != null) before = JSON.parse(r.before); } catch { /* a value that does not parse reads as no before */ }
  return {
    seq: r.seq, at: r.at, store: r.store, op: r.op, id: r.id, title: r.title, by: r.by,
    ...(before ? { before } : {}),
    ...(r.draft_id != null ? { draftId: r.draft_id } : {}),
    ...(r.undone != null ? { undone: r.undone } : {}),
    ...(r.from_session != null && r.from_seq != null ? { from: { sessionId: r.from_session, seq: r.from_seq } } : {}),
    ...(r.replaced != null ? { replaced: r.replaced } : {}),
    ...(r.what != null ? { what: r.what } : {}),
  };
};

const toAutoCall = (r: any): AutoCall => ({ at: r.at, store: r.store, ...(r.usd != null ? { usd: r.usd } : {}), ms: r.ms, ok: r.ok === 1 });

const LEDGER_CAP = 2000;
const USAGE_CAP = 5000;

const sessionColumns = { title: 'title', engine: 'engine', engineSessionId: 'engine_session_id', model: 'model', effort: 'effort' } as const;

export const KEY_IN_IDENTITY = 'That value contains a saved key, so it was not saved.';
/** A write whose identity field (an id, a folder, a path) holds a known key. A route answers it with a plain 400, never a 500. */
export class KeyInIdentity extends Error {
  constructor() {
    super(KEY_IN_IDENTITY);
    this.name = 'KeyInIdentity';
  }
}

/** How much log text `keptLogs` holds, in characters over all chats. The chat in use is held even when it alone is larger. */
const LOG_KEEP = 128_000_000;
const sizeOf = (v: unknown): number => (typeof v === 'string' ? v.length : v !== null && typeof v === 'object' ? Object.values(v).reduce((n: number, x) => n + 8 + sizeOf(x), 16) : 8);

/**
 * The logs of the chats in use, parsed and redacted once. A turn asks for its chat's whole log many times; reading, parsing and redacting all of it each
 * time froze the server for seconds in a long chat. Log rows are only ever added, so a read asks the database for the rows after the last one held.
 * Rows redacted with other secrets than the ones known now are dropped (`version`), so a new key is out of old rows at once.
 * The array is the caller's own; the rows are shared, so no caller may change one. The chat not used for longest goes first,
 * the one just read never: a long chat over the limit would be read whole again at each step.
 */
function keptLogs(store: Pick<Store, 'readLog'>, redact: <T>(v: T) => T, version: () => number, keep: number): (id: string, after?: number, limit?: number) => LogRow[] {
  const held = new Map<string, { version: number; size: number; rows: LogRow[] }>();
  return (id, after = 0, limit = -1) => {
    const now = version();
    let e = held.get(id);
    if (e && e.version !== now) { held.delete(id); e = undefined; }
    if (!e && (after > 0 || limit >= 0)) return redact(store.readLog(id, after, limit));   // a short piece of a chat that is not held: no need to hold it
    const last = e?.rows.at(-1)?.seq ?? 0;
    let fresh = store.readLog(id, last);
    if (e && !fresh.length && store.readLog(id, last - 1).length === 0) { held.delete(id); return []; }   // the chat was deleted
    fresh = redact(fresh);
    e ??= { version: now, size: 0, rows: [] };
    for (const row of fresh) { e.rows.push(row); e.size += sizeOf(row); }
    held.delete(id);
    if (e.rows.length) held.set(id, e);
    let total = 0;
    for (const x of held.values()) total += x.size;
    for (const [k, x] of held) { if (total <= keep || k === id) break; held.delete(k); total -= x.size; }
    let from = e.rows.length;
    while (from > 0 && e.rows[from - 1]!.seq > after) from--;
    return e.rows.slice(from, limit < 0 ? undefined : from + limit);
  };
}

/**
 * The same store with a known secret kept out of everything it writes and everything it returns (spec 8.3).
 * Two kinds of field:
 * - Content (log text, event payloads, snapshots, titles, model and effort, setting values, editor text, the log and event `type`):
 *   redacted on the way in and on the way out.
 * - Identity (ids, run ids, engine session ids, cwd, workflow paths, trust paths and hashes, setting names, editor-state cwd, the
 *   keys of the per-model totals): never rewritten, because two different values would become the same placeholder and the store
 *   looks rows up by them. A write whose identity field holds a known secret is REFUSED (throws); a lookup argument is passed
 *   through unchanged, so it finds exactly what it names (nothing, for a secret-bearing value). A row that was written before
 *   the key was known and has a secret in an identity field is hidden from reads, not returned with a placeholder.
 * `appendLog` returns the row built from the redacted data, so the live stream carries what the database holds. Reads are
 * redacted with the secrets known NOW, so a key registered after a row was written does not leave through the REST log or the
 * SSE replay.
 * Known limit: the bytes already on disk (the database, its write-ahead log, free pages) from before a key was registered are not
 * scrubbed; only what is read back and what is written from now on is clean.
 */
export function redactingStore(store: Store, redactor: Pick<Redactor, 'redactJson' | 'has'> & Partial<Pick<Redactor, 'version'>>, keep = LOG_KEEP): Store {
  const { redactJson: r, has } = redactor;
  const readLog = redactor.version ? keptLogs(store, r, redactor.version, keep) : undefined;
  const holds = (...v: unknown[]) => v.some((x) => typeof x === 'string' && has(x));
  const refuse = (...v: unknown[]) => { if (holds(...v)) throw new KeyInIdentity(); };
  const session = (row: SessionRow | undefined) => (row && !holds(row.id, row.cwd, row.engine, row.engineSessionId) ? r(row) : undefined);
  const parallel = (row: ParallelRow) => (!holds(row.id, ...row.tasks.map((t) => t.sessionId)) ? r(row) : undefined);
  const draft = (d: Draft | undefined) => (d && !holds(d.id, d.store, d.cwd, d.sessionId, d.runId) ? r(d) : undefined);
  return {
    ...store,
    createRun: (run) => { refuse(run.id, run.workflowPath, run.cwd); store.createRun(run); },
    appendEvent: (runId, ev) => { refuse(runId, ev.id); store.appendEvent(runId, { ...ev, type: r(ev.type), data: r(ev.data) }); },
    saveSnapshot: (runId, snap) => { refuse(runId); store.saveSnapshot(runId, r({ ...snap, events: [] })); },
    loadRun: (runId) => {
      const run = store.loadRun(runId);
      return run && !holds(run.workflowPath, run.cwd) ? r(run) : undefined;
    },
    createSession: (s) => {
      refuse(s.id, s.cwd, s.engine);
      return r(store.createSession({
        ...s,
        ...(s.model !== undefined ? { model: r(s.model) } : {}),
        ...(s.effort !== undefined ? { effort: r(s.effort) } : {}),
        ...(s.title !== undefined ? { title: r(s.title) } : {}),
      }));
    },
    getSession: (id) => session(store.getSession(id)),
    listSessions: () => store.listSessions().flatMap((row) => { const s = session(row); return s ? [s] : []; }),
    updateSession: (id, patch) => {
      refuse(patch.engine, patch.engineSessionId);
      store.updateSession(id, {
        ...patch,
        ...(patch.title !== undefined ? { title: r(patch.title) } : {}),
        ...(typeof patch.model === 'string' ? { model: r(patch.model) } : {}),
        ...(typeof patch.effort === 'string' ? { effort: r(patch.effort) } : {}),
      });
    },
    appendLog: (sessionId, row) => { refuse(sessionId, row.runId); return store.appendLog(sessionId, { ...row, type: r(row.type), ...(row.data !== undefined ? { data: r(row.data) } : {}) }); },
    readLog: (sessionId, after, limit) => (readLog ? readLog(sessionId, after, limit) : r(store.readLog(sessionId, after, limit))),
    // A hit whose redacted text no longer holds `q` matched a key's own letters: it goes.
    findText: (q, limit) => { const re = anyCase(q); return store.findText(q, limit).map((h) => ({ ...h, text: r(h.text) })).filter((h) => re.test(h.text)); },
    sessionOfRun: (runId) => r(store.sessionOfRun(runId)),
    isTrusted: (cwd, p, hash) => store.isTrusted(cwd, p, hash),
    trust: (cwd, p, hash) => { refuse(cwd, p, hash); store.trust(cwd, p, hash); },
    hasConsent: (id, origin) => store.hasConsent(id, origin),
    grantConsent: (id, origin) => { refuse(id, origin); store.grantConsent(id, origin); },
    revokeConsent: (id) => store.revokeConsent(id),
    getEditorState: (cwd) => r(store.getEditorState(cwd)),
    putEditorState: (cwd, json) => { refuse(cwd); store.putEditorState(cwd, r(json)); },
    getSetting: (key) => r(store.getSetting(key)),
    putSetting: (key, value) => { refuse(key); store.putSetting(key, r(value)); },
    getEngineTotal: (id) => store.getEngineTotal(id),
    putEngineTotal: (id, total, byModel) => { refuse(id, ...Object.keys(byModel ?? {})); store.putEngineTotal(id, total, byModel); },
    getEngineModels: (id) => r(store.getEngineModels(id)),
    createParallel: (p) => {
      refuse(p.id, ...p.tasks.map((t) => t.sessionId));
      return parallel(store.createParallel({ ...p, title: r(p.title), tasks: p.tasks.map((t) => ({ ...t, name: r(t.name) })), ...(p.job ? { job: r(p.job) } : {}) }))!;
    },
    patchParallel: (id, p) => { refuse(id, ...(p.tasks ?? []).map((t) => t.sessionId)); store.patchParallel(id, r(p)); },
    listParallel: () => store.listParallel().flatMap((row) => { const p = parallel(row); return p ? [p] : []; }),
    setParallelCap: (id, usd) => store.setParallelCap(id, usd),
    deleteParallel: (id) => store.deleteParallel(id),
    putDraft: (d) => { refuse(d.id, d.store, d.cwd, d.sessionId, d.runId); store.putDraft(r(d)); },
    getDraft: (id) => draft(store.getDraft(id)),
    listDrafts: (key, states) => store.listDrafts(key, states).flatMap((d) => { const x = draft(d); return x ? [x] : []; }),
    countDrafts: (key, by) => store.countDrafts(key, by),
    setDraftState: (id, from, to, patch) => store.setDraftState(id, from, to, patch ? r(patch) : undefined),
    resetApplying: (words) => store.resetApplying(r(words)),
    pruneDrafts: (before) => store.pruneDrafts(before),
    listPrefs: (key, hidden) => store.listPrefs(key, hidden).flatMap((p) => (holds(p.id, p.from?.sessionId) ? [] : [r(p)])),
    touchUsage: (key, rows, at, how) => { refuse(key, ...rows.map((x) => x.id)); store.touchUsage(key, r(rows), at, how); },
    markUsage: (key, id, useful) => store.markUsage(key, id, useful),
    keepUsage: (key, ids, at) => { refuse(key, ...ids); store.keepUsage(key, ids, at); },
    dropUsage: (key, id) => store.dropUsage(key, id),
    listUsage: (key) => store.listUsage(key).flatMap((u) => (holds(u.id) ? [] : [r(u)])),
    addLedger: (row) => { refuse(row.store, row.id, row.draftId); return store.addLedger(r(row)); },
    getLedger: (seq) => { const l = store.getLedger(seq); return l && !holds(l.store, l.id, l.draftId) ? r(l) : undefined; },
    autoSeen: (id, lane) => store.autoSeen(id, lane),
    putAutoSeen: (id, lane, seq) => { refuse(id); store.putAutoSeen(id, lane, seq); },
    addAutoCall: (c) => { refuse(c.store); store.addAutoCall(c); },
    autoCalls: (since) => store.autoCalls(since).flatMap((c) => (holds(c.store) ? [] : [c])),
    listLedger: (key, limit, by) => store.listLedger(key, limit, by).flatMap((l) => (holds(l.id, l.draftId) ? [] : [r(l)])),
    undoLedger: (seq, at) => store.undoLedger(seq, at),
    // A row with a key in its id or chat is left out on purpose, so it does not make the answer false.
    addCalls: (rows) => store.addCalls(rows.flatMap((c) => (holds(c.id, c.chat) ? [] : [{ ...c, provider: r(c.provider), model: r(c.model) }]))),
    usageSums: (from, to) => r(store.usageSums(from, to)),
    usageFile: (conv) => store.usageFile(conv),
    putUsageFile: (conv, size) => { refuse(conv); store.putUsageFile(conv, size); },
  };
}

/**
 * Runs and their event log, chat sessions and their timeline, and folder trust (plan 6.7, 15b 2.5, 15d 3b.3).
 * The snapshot is kept without its events, which live once, in the events table; loadRun puts them back.
 */
export function openStore(file: string) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file);
    return storeOn(db);
  } catch (e) {
    try { db?.close(); } catch { /* it never opened */ }
    throw openError(file, e);
  }
}

/** SQLite's bare words ("file is not a database") name no file and no next step. Reins never deletes or replaces the file itself. */
function openError(file: string, e: unknown): Error {
  const why = e instanceof Error ? e.message : String(e);
  const code = ((e as { errcode?: number }).errcode ?? 0) & 0xff;
  const words = code === 11 || code === 26 // SQLITE_CORRUPT, SQLITE_NOTADB
    ? `The database ${file} is damaged (${why}). Reins did not delete or change it. To go on, close Reins, then put back a copy of the file, or rename it (with its -wal and -shm files, if there) and start again with an empty one.`
    : `Reins could not open the database ${file}: ${why}`;
  return new Error(words, { cause: e });
}

function storeOn(db: DatabaseSync) {
  db.exec('pragma journal_mode=WAL; pragma busy_timeout=5000');
  db.exec(`
    create table if not exists runs (
      id text primary key, workflow_path text not null, cwd text not null,
      created_at integer not null, snapshot text
    );
    create table if not exists events (
      run_id text not null, id text not null, ts integer not null, type text not null, data text,
      primary key (run_id, id)
    );
    create table if not exists sessions (
      id text primary key, cwd text not null, engine text not null, model text, effort text,
      title text, auto_approve integer not null default 0,   -- ponytail: a dead column (auto-approve is one setting now); dropped at the next table rebuild
      engine_session_id text,
      created_at integer not null, updated_at integer not null
    );
    create table if not exists session_log (
      session_id text not null, seq integer not null, ts integer not null,
      run_id text, type text not null, data text,
      primary key (session_id, seq)
    );
    create table if not exists trust (
      cwd text not null, path text not null, hash text not null, ts integer not null,
      primary key (cwd, path)
    );
    create table if not exists consent (
      id text not null, origin text not null, ts integer not null,
      primary key (id, origin)
    );
    create table if not exists editor_state (cwd text primary key, json text not null, ts integer not null);
    create table if not exists settings (key text primary key, json text not null);
    create table if not exists engine_costs (engine_session_id text primary key, total real not null, ts integer not null);
    create index if not exists session_log_run on session_log(run_id);
    create table if not exists parallel_runs (id text primary key, title text not null, cap_usd real, tasks text not null, created_at integer not null);
    create table if not exists drafts (
      id text primary key, store text not null, cwd text not null, by text not null, state text not null,
      title text not null, created_at integer not null, decided_at integer, session_id text, run_id text,
      words text, body text not null
    );
    create index if not exists drafts_store on drafts(store, state);
    create table if not exists preferences (
      id text primary key, store text not null, text text not null, created_at integer not null,
      updated_at integer not null, hidden integer not null default 0, from_session text, from_seq integer
    );
    create table if not exists memory_usage (
      store text not null, id text not null, title text not null, first_seen integer not null, last_used integer,
      recalls integer not null default 0, useful integer not null default 0, not_useful integer not null default 0,
      kept_at integer, primary key (store, id)
    );
    create table if not exists memory_ledger (
      seq integer primary key autoincrement, at integer not null, store text not null, op text not null,
      id text not null, title text not null, before text, by text not null, draft_id text, undone integer
    );
    create table if not exists auto_seen (session_id text not null, lane text not null, seq integer not null, primary key (session_id, lane));
    create table if not exists auto_calls (at integer not null, store text not null, usd real, ms integer not null, ok integer not null);
    create index if not exists auto_calls_at on auto_calls(at);
    create table if not exists usage_calls (
      id text primary key, at integer not null, day text not null, chat text, who text not null,
      provider text not null, model text not null, input integer, output integer, cache_read integer, cache_write integer,
      cost real, sure integer not null
    );
    create index if not exists usage_calls_read on usage_calls(day, model, who, chat, input, output, cache_read, cache_write, cost);
    create index if not exists usage_calls_unsure on usage_calls(day) where sure = 0;
    create table if not exists usage_files (conv text primary key, size integer not null);
  `);
  // C: the per-model running totals beside the total (a database made before C has no column).
  if (!(db.prepare('pragma table_info(engine_costs)').all() as Array<{ name: string }>).some((c) => c.name === 'by_model')) {
    db.exec('alter table engine_costs add column by_model text');
  }
  // M7: the run's auto-approve mode (a database made before M7 has no column).
  if (!(db.prepare('pragma table_info(parallel_runs)').all() as Array<{ name: string }>).some((c) => c.name === 'approve')) {
    db.exec('alter table parallel_runs add column approve text');
  }
  // M8: the phase and the job of a run started by Reins (a database made before M8 has neither column).
  for (const col of ['phase', 'job']) {
    if (!(db.prepare('pragma table_info(parallel_runs)').all() as Array<{ name: string }>).some((c) => c.name === col)) {
      db.exec(`alter table parallel_runs add column ${col} text`);
    }
  }
  // W6: the automatic-memory columns (a database made before W6 has none).
  const hasCol = (table: string, col: string) => (db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === col);
  for (const [table, col, type] of [['memory_ledger', 'from_session', 'text'], ['memory_ledger', 'from_seq', 'integer'], ['memory_ledger', 'replaced', 'text'], ['memory_ledger', 'what', 'text'], ['preferences', 'by', 'text'], ['sessions', 'archived_at', 'integer'], ['sessions', 'pinned_at', 'integer'], ['sessions', 'shell', 'text']]) {
    if (!hasCol(table, col)) db.exec(`alter table ${table} add column "${col}" ${type}`);
  }
  const insRun = db.prepare('insert into runs (id, workflow_path, cwd, created_at) values (?, ?, ?, ?)');
  const insEvent = db.prepare('insert into events (run_id, id, ts, type, data) values (?, ?, ?, ?, ?)');
  const setSnap = db.prepare('update runs set snapshot = ? where id = ?');
  const getRun = db.prepare('select workflow_path, cwd, snapshot from runs where id = ?');
  const getEvents = db.prepare('select id, ts, type, data from events where run_id = ? order by rowid');
  const insSession = db.prepare('insert into sessions (id, cwd, engine, model, effort, title, auto_approve, created_at, updated_at) values (?, ?, ?, ?, ?, ?, 0, ?, ?)');
  const getSession = db.prepare('select * from sessions where id = ?');
  const listSessions = db.prepare('select * from sessions order by created_at, rowid');
  const maxSeq = db.prepare('select max(seq) as m from session_log where session_id = ?');
  const insLog = db.prepare('insert into session_log (session_id, seq, ts, run_id, type, data) values (?, ?, ?, ?, ?, ?)');
  const getLog = db.prepare('select * from session_log where session_id = ? and seq > ? order by seq limit ?');
  // One page of chat lines, newest first (rows are only added, so rowid is the order they were written in). SQLite's lower() knows English letters
  // only: `ascii` drops what cannot match, findText does the real test.
  const findRows = db.prepare(`select id, session_id, seq, ts, type, text, cards from (
      select rowid as id, session_id, seq, ts, type, json_extract(data, iif(type = 'card_queued', '$.card', '$.text')) as text,
        iif(type = 'message', json_extract(data, '$.fromCards'), 0) as cards
      from session_log where rowid < :before and (type = 'message' or (type = 'engine' and json_extract(data, '$.type') = 'text')
        or (type = 'card_queued' and json_extract(data, '$.kind') in ('steer', 'now') and json_extract(data, '$.by') is null and json_extract(data, '$.source') is not 'auto')))
    where :ascii = '' or instr(lower(text), :ascii) > 0
    order by id desc limit ${FIND_PAGE}`);
  const runOwner = db.prepare('select session_id from session_log where run_id = ? limit 1');
  const getTrust = db.prepare('select 1 as ok from trust where cwd = ? and path = ? and hash = ?');
  const putTrust = db.prepare('insert or replace into trust (cwd, path, hash, ts) values (?, ?, ?, ?)');
  const getConsent = db.prepare('select 1 as ok from consent where id = ? and origin = ?');
  const putConsent = db.prepare('insert or replace into consent (id, origin, ts) values (?, ?, ?)');
  const delConsent = db.prepare('delete from consent where id = ?');
  const getEditor = db.prepare('select json from editor_state where cwd = ?');
  const putEditor = db.prepare('insert or replace into editor_state (cwd, json, ts) values (?, ?, ?)');
  const getSettingRow = db.prepare('select json from settings where key = ?');
  const putSettingRow = db.prepare('insert or replace into settings (key, json) values (?, ?)');
  const getTotal = db.prepare('select total from engine_costs where engine_session_id = ?');
  const putTotal = db.prepare('insert or replace into engine_costs (engine_session_id, total, ts, by_model) values (?, ?, ?, ?)');
  const getModels = db.prepare('select by_model from engine_costs where engine_session_id = ?');
  const insParallel = db.prepare('insert into parallel_runs (id, title, cap_usd, tasks, created_at, approve, phase, job) values (?, ?, ?, ?, ?, ?, ?, ?)');
  const patchRow = db.prepare('update parallel_runs set phase = ?, tasks = ?, job = ? where id = ?');
  const getParallel = db.prepare('select * from parallel_runs where id = ?');
  const listParallel = db.prepare('select * from parallel_runs order by created_at desc, rowid desc');
  const setCap = db.prepare('update parallel_runs set cap_usd = ? where id = ?');
  const delParallel = db.prepare('delete from parallel_runs where id = ?');
  const putDraftRow = db.prepare('insert or replace into drafts (id, store, cwd, "by", state, title, created_at, decided_at, session_id, run_id, words, body) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const getDraftRow = db.prepare('select * from drafts where id = ?');
  const listDraftRows = db.prepare('select * from drafts where store = ? order by created_at desc, rowid desc');
  const countOpen = db.prepare("select count(*) as n from drafts where store = ? and state = 'open'");
  const countOpenBy = db.prepare("select count(*) as n from drafts where store = ? and state = 'open' and \"by\" = ?");
  const resetRows = db.prepare("update drafts set state = 'open', words = ? where state = 'applying'");
  const pruneRows = db.prepare("delete from drafts where state in ('approved', 'discarded') and decided_at < ?");
  const listPrefRows = db.prepare('select * from preferences where store = ? and hidden = 0 order by created_at, rowid');
  const listAllPrefRows = db.prepare('select * from preferences where store = ? order by created_at, rowid');
  const seenRow = db.prepare('insert into memory_usage (store, id, title, first_seen) values (?, ?, ?, ?) on conflict (store, id) do update set title = excluded.title');
  const usedRow = db.prepare('insert into memory_usage (store, id, title, first_seen, last_used, recalls) values (?, ?, ?, ?, ?, 1) on conflict (store, id) do update set title = excluded.title, last_used = excluded.last_used, recalls = recalls + 1');
  const capUsage = db.prepare('delete from memory_usage where store = ? and rowid in (select rowid from memory_usage where store = ? order by coalesce(last_used, first_seen), rowid limit max(0, (select count(*) from memory_usage where store = ?) - ?))');
  const markUseful = db.prepare('update memory_usage set useful = useful + 1 where store = ? and id = ?');
  const markNotUseful = db.prepare('update memory_usage set not_useful = not_useful + 1 where store = ? and id = ?');
  const keepRow = db.prepare('update memory_usage set kept_at = ?, not_useful = 0 where store = ? and id = ?');
  const dropRow = db.prepare('delete from memory_usage where store = ? and id = ?');
  const listUsageRows = db.prepare('select * from memory_usage where store = ? order by coalesce(last_used, first_seen) desc, rowid desc');
  const insLedger = db.prepare('insert into memory_ledger (at, store, op, id, title, "before", "by", draft_id, from_session, from_seq, replaced, what) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const capLedger = db.prepare('delete from memory_ledger where store = ? and seq <= (select seq from memory_ledger where store = ? order by seq desc limit 1 offset ?)');
  const getLedgerRow = db.prepare('select * from memory_ledger where seq = ?');
  const listLedgerRows = db.prepare('select * from memory_ledger where store = ? order by seq desc limit ?');
  const listLedgerByRows = db.prepare('select * from memory_ledger where store = ? and "by" = ? order by seq desc limit ?');
  const getAutoSeenRow = db.prepare('select seq from auto_seen where session_id = ? and lane = ?');
  const putAutoSeenRow = db.prepare('insert or replace into auto_seen (session_id, lane, seq) values (?, ?, ?)');
  const insAutoCall = db.prepare('insert into auto_calls (at, store, usd, ms, ok) values (?, ?, ?, ?, ?)');
  const listAutoCallRows = db.prepare('select * from auto_calls where at >= ? order by at, rowid');
  const undoRow = db.prepare('update memory_ledger set undone = ? where seq = ? and undone is null');
  const insCall = db.prepare('insert or ignore into usage_calls (id, at, day, chat, who, provider, model, input, output, cache_read, cache_write, cost, sure) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // Grouped in the covering index's order, so no temporary sort.
  const sumCalls = db.prepare(`select day, model, who, chat, count(*) as calls,
      coalesce(sum(input), 0) as input, coalesce(sum(output), 0) as output,
      coalesce(sum(cache_read), 0) as cacheRead, coalesce(sum(cache_write), 0) as cacheWrite, coalesce(sum(cost), 0) as cost,
      sum(input is null or output is null) as noTokens, sum(cost is null) as noCost
    from usage_calls where day between ? and ? group by day, model, who, chat`);
  // From the small index of guessed days only: without the name SQLite walks every row of the range.
  const countUnsure = db.prepare('select count(*) as n from usage_calls indexed by usage_calls_unsure where day between ? and ? and sure = 0');
  const getUsageFile = db.prepare('select size from usage_files where conv = ?');
  const putUsageFileRow = db.prepare('insert or replace into usage_files (conv, size) values (?, ?)');
  let callsWarned = false;
  const seqs = new Map<string, number>();
  let dropped = 0;
  const warned = new Set<string>();

  return {
    createRun(r: { id: string; workflowPath: string; cwd: string }) {
      insRun.run(r.id, r.workflowPath, r.cwd, Date.now());
    },
    appendEvent(runId: string, ev: RunEventRecord) {
      insEvent.run(runId, ev.id, ev.timestamp, ev.type, JSON.stringify(ev.data ?? null));
    },
    saveSnapshot(runId: string, snap: RunSnapshot) {
      setSnap.run(JSON.stringify({ ...snap, events: [] }), runId);
    },
    loadRun(runId: string): { workflowPath: string; cwd: string; snapshot: RunSnapshot } | undefined {
      const row = getRun.get(runId) as { workflow_path: string; cwd: string; snapshot: string | null } | undefined;
      if (!row?.snapshot) return undefined;
      const events = (getEvents.all(runId) as Array<{ id: string; ts: number; type: string; data: string }>).map(
        (e): RunEventRecord => ({ id: e.id, timestamp: e.ts, type: e.type as RunEventRecord['type'], data: JSON.parse(e.data) })
      );
      return { workflowPath: row.workflow_path, cwd: row.cwd, snapshot: { ...JSON.parse(row.snapshot), events } };
    },
    createSession(s: { id: string; cwd: string; engine: string; model?: string; effort?: string; title?: string }): SessionRow {
      const now = Date.now();
      insSession.run(s.id, s.cwd, s.engine, s.model ?? null, s.effort ?? null, s.title ?? null, now, now);
      return toSession(getSession.get(s.id));
    },
    getSession(id: string): SessionRow | undefined {
      const r = getSession.get(id);
      return r ? toSession(r) : undefined;
    },
    listSessions(): SessionRow[] {
      return listSessions.all().map(toSession);
    },
    /** W42: `at` archives the chat, `null` brings it back. Does not touch `updated_at`. */
    setArchived(id: string, at: number | null) {
      db.prepare('update sessions set archived_at = ? where id = ?').run(at, id);
    },
    /** W57: `at` pins the chat, `null` unpins it. Does not touch `updated_at`. */
    setPinned(id: string, at: number | null) {
      db.prepare('update sessions set pinned_at = ? where id = ?').run(at, id);
    },
    /** The chat's Windows shell. Does not touch `updated_at`. */
    setShell(id: string, shell: 'powershell' | 'bash' | null) {
      db.prepare('update sessions set shell = ? where id = ?').run(shell, id);
    },
    /**
     * The conversation files that are this chat's alone: its own, and those of its helpers, steps, reviews and learning passes, by the calls they
     * made. A file whose chat was only guessed (`sure` 0), or that another chat uses too, is left out.
     */
    conversationsOf(id: string): string[] {
      const own = (db.prepare('select engine_session_id as conv from sessions where id = ?').get(id) as { conv: string | null } | undefined)?.conv;
      const convs = new Set((db.prepare("select distinct substr(id, 1, instr(id, ':') - 1) as conv from usage_calls where chat = ?").all(id) as Array<{ conv: string }>).map((r) => r.conv));
      const foreign = db.prepare("select 1 from usage_calls where id >= ? || ':' and id < ? || ';' and (sure = 0 or chat is not ?) limit 1");
      const inUse = db.prepare('select 1 from sessions where engine_session_id = ? and id <> ?');
      const mine = [...convs].filter((c) => c && c !== own && !foreign.get(c, c, id));
      return [...(own ? [own] : []), ...mine].filter((c) => !inUse.get(c, id));
    },
    /**
     * W42: remove a chat for good, in one transaction: its `sessions` row, its `session_log` rows and its `auto_seen` marks.
     * A draft that named it keeps its place and loses the id. Runs, costs and the notes that came from it are not the chat's own and stay.
     */
    deleteSession(id: string) {
      db.exec('begin');
      try {
        db.prepare('update drafts set session_id = null where session_id = ?').run(id);
        db.prepare('delete from session_log where session_id = ?').run(id);
        db.prepare('delete from auto_seen where session_id = ?').run(id);
        db.prepare('delete from sessions where id = ?').run(id);
        db.exec('commit');
      } catch (e) {
        db.exec('rollback');
        throw e;
      }
      seqs.delete(id);
      warned.delete(id);
    },
    /** `model: null` clears the model (the provider's default). */
    updateSession(id: string, patch: { title?: string; engine?: string; engineSessionId?: string; model?: string | null; effort?: string | null }) {
      const sets: string[] = ['updated_at = ?'];
      const vals: Array<string | number | null> = [Date.now()];
      for (const k of Object.keys(sessionColumns) as Array<keyof typeof sessionColumns>) {
        const v = patch[k];
        if (v === undefined) continue;
        sets.push(`${sessionColumns[k]} = ?`);
        vals.push(typeof v === 'boolean' ? (v ? 1 : 0) : v);
      }
      db.prepare(`update sessions set ${sets.join(', ')} where id = ?`).run(...vals, id);
    },
    appendLog(sessionId: string, row: { type: string; runId?: string; data?: unknown }): LogRow {
      const seq = (seqs.get(sessionId) ?? ((maxSeq.get(sessionId) as any).m ?? 0)) + 1;
      const ts = Date.now();
      const json = JSON.stringify(row.data ?? null);
      try {
        insLog.run(sessionId, seq, ts, row.runId ?? null, row.type, json);
      } catch (e) {
        // A full disk (or any failed insert) must not end the agent's work: the row is dropped from the database but still returned, so the live
        // stream (and the terminal waiting for the turn to end) gets it. Warned once per session. A row lost here is lost to a reopen (history, a run's cost in `spentOf`), never to the turn in flight.
        if ((e as { code?: string }).code !== 'ERR_SQLITE_ERROR') throw e;
        dropped++;
        if (!warned.has(sessionId)) {
          warned.add(sessionId);
          process.stderr.write(`reins: the chat log cannot be written (${(e as Error).message}). The work goes on, but this chat's history will have gaps.\n`);
        }
      }
      seqs.set(sessionId, seq);
      return { sessionId, seq, ts, ...(row.runId ? { runId: row.runId } : {}), type: row.type, data: row.data ?? null };
    },
    /** Writes rows into a new chat as they are, `seq` and time included (a branch): the conversation file names rows by `seq`. All or none. */
    copyLog(sessionId: string, rows: LogRow[]): void {
      db.exec('begin');
      try {
        for (const r of rows) insLog.run(sessionId, r.seq, r.ts, r.runId ?? null, r.type, JSON.stringify(r.data ?? null));
        db.exec('commit');
      } catch (e) {
        db.exec('rollback');
        throw e;
      }
      seqs.delete(sessionId);
    },
    /** How many log rows a failed write dropped since this store opened. */
    droppedLogs: () => dropped,
    /** The rows after `after`, oldest first; at most `limit` of them (a negative limit: all). */
    readLog(sessionId: string, after = 0, limit = -1): LogRow[] {
      return getLog.all(sessionId, after, limit).map(toLog);
    },
    /**
     * Chat lines (what a person wrote, what the AI answered) that hold `q` in any case of any alphabet, newest first. It stops at `limit` hits.
     * ponytail: words that are nowhere scan the whole log; add an FTS5 table when that takes over 300 ms on a real home.
     */
    findText(q: string, limit: number): TextHit[] {
      const re = anyCase(q);
      const ascii = (q.match(/[ -~]+/g) ?? []).reduce((a, b) => (b.length > a.length ? b : a), '').toLowerCase();
      const hits: TextHit[] = [];
      const later = new Map<string, string[]>();   // per chat: the messages found that were made of cards
      for (let before = Number.MAX_SAFE_INTEGER; hits.length < limit;) {
        const page = findRows.all({ before, ascii }) as Array<{ id: number; session_id: string; seq: number; ts: number; type: string; text: unknown; cards: unknown }>;
        for (const x of page) {
          if (typeof x.text !== 'string' || !re.test(x.text)) continue;
          const text = x.text;
          const sent = later.get(x.session_id) ?? [];
          if (x.cards) later.set(x.session_id, [...sent, text]);
          // A card the reply did not take became the next message: one hit, not two.
          if (x.type === 'card_queued' && sent.some((m) => m.includes(text))) continue;
          hits.push({ sessionId: x.session_id, seq: x.seq, ts: x.ts, who: x.type === 'engine' ? 'ai' : 'you', text });
        }
        if (page.length < FIND_PAGE) break;
        before = page.at(-1)!.id;
      }
      return hits.sort((a, b) => b.ts - a.ts || b.seq - a.seq).slice(0, limit);
    },
    sessionOfRun(runId: string): string | undefined {
      return (runOwner.get(runId) as any)?.session_id;
    },
    isTrusted(cwd: string, p: string, hash: string): boolean {
      return getTrust.get(cwd, p, hash) !== undefined;
    },
    trust(cwd: string, p: string, hash: string) {
      putTrust.run(cwd, p, hash, Date.now());
    },
    /** Spec 7.8: the user said yes to sending prompts and the key to this ORIGIN for this provider id. Per (id, origin), never per id alone. */
    hasConsent(id: string, origin: string): boolean {
      return getConsent.get(id, origin) !== undefined;
    },
    grantConsent(id: string, origin: string) {
      putConsent.run(id, origin, Date.now());
    },
    /** Every origin of the id: a removed provider leaves nothing behind. */
    revokeConsent(id: string) {
      delConsent.run(id);
    },
    getEditorState(cwd: string): string | undefined {
      return (getEditor.get(cwd) as { json: string } | undefined)?.json;
    },
    putEditorState(cwd: string, json: string) {
      putEditor.run(cwd, json, Date.now());
    },
    getSetting(key: string): unknown {
      const r = getSettingRow.get(key) as { json: string } | undefined;
      if (!r) return undefined;
      try { return JSON.parse(r.json); } catch { return undefined; }
    },
    putSetting(key: string, value: unknown) {
      putSettingRow.run(key, JSON.stringify(value));
    },
    /** The provider's raw running cost total, as Reins last counted it, per provider session id. */
    getEngineTotal(engineSessionId: string): number | undefined {
      return (getTotal.get(engineSessionId) as { total: number } | undefined)?.total;
    },
    /** `byModel` absent clears the stored split, so the next process's split never counts that reply again. */
    putEngineTotal(engineSessionId: string, total: number, byModel?: Record<string, number>) {
      putTotal.run(engineSessionId, total, Date.now(), byModel ? JSON.stringify(byModel) : null);
    },
    /** The provider's per-model running totals as Reins last counted them; undefined = not known. */
    getEngineModels(engineSessionId: string): Record<string, number> | undefined {
      const j = (getModels.get(engineSessionId) as { by_model: string | null } | undefined)?.by_model;
      if (!j) return undefined;
      try {
        const v = JSON.parse(j);
        return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
      } catch { return undefined; }
    },
    /** M5: a parallel run (the tasks' sessions, an optional USD cap). A session is parallel while a row lists it. */
    createParallel(r: Omit<ParallelRow, 'createdAt'>): ParallelRow {
      insParallel.run(r.id, r.title, r.capUsd ?? null, JSON.stringify(r.tasks), Date.now(), r.approve ?? null, r.phase ?? null, r.job ? JSON.stringify(r.job) : null);
      return toParallel(getParallel.get(r.id));
    },
    /** M8: moves the phase, replaces the tasks, or merges `job` key by key over the stored job. No such row: nothing. */
    patchParallel(id: string, patch: ParallelPatch) {
      const found = getParallel.get(id);
      if (!found) return;
      const old = toParallel(found);
      const job = patch.job ? { ...old.job, ...patch.job } : old.job;
      patchRow.run(patch.phase ?? old.phase ?? null, JSON.stringify(patch.tasks ?? old.tasks), job ? JSON.stringify(job) : null, id);
    },
    listParallel(): ParallelRow[] {
      return listParallel.all().map(toParallel);
    },
    setParallelCap(id: string, usd: number | null) {
      setCap.run(usd, id);
    },
    deleteParallel(id: string) {
      delParallel.run(id);
    },
    /** W4: a draft (a playbook, a note or a hide list) waiting for a yes. Insert or replace. */
    putDraft(d: Draft) {
      putDraftRow.run(d.id, d.store, d.cwd, d.by, d.state, d.title, d.createdAt, d.decidedAt ?? null, d.sessionId ?? null, d.runId ?? null, d.words ?? null, JSON.stringify(d.body));
    },
    getDraft(id: string): Draft | undefined {
      const row = getDraftRow.get(id);
      return row ? toDraft(row) : undefined;
    },
    /** Newest first. A row whose body does not read counts as discarded. */
    listDrafts(key: StoreKey, states: DraftState[]): Draft[] {
      return listDraftRows.all(key).map(toDraft).filter((d) => states.includes(d.state));
    },
    /** Open drafts only. */
    countDrafts(key: StoreKey, by?: DraftBy): number {
      return ((by ? countOpenBy.get(key, by) : countOpen.get(key)) as { n: number }).n;
    },
    /** Compare and set: true only when the draft was in `from`. */
    setDraftState(id: string, from: DraftState, to: DraftState, patch: { words?: string; decidedAt?: number; body?: DraftBody; title?: string } = {}): boolean {
      const sets = ['state = ?'];
      const vals: Array<string | number> = [to];
      if (patch.words !== undefined) { sets.push('words = ?'); vals.push(patch.words); }
      if (patch.decidedAt !== undefined) { sets.push('decided_at = ?'); vals.push(patch.decidedAt); }
      if (patch.body !== undefined) { sets.push('body = ?'); vals.push(JSON.stringify(patch.body)); }
      if (patch.title !== undefined) { sets.push('title = ?'); vals.push(patch.title); }
      return Number(db.prepare(`update drafts set ${sets.join(', ')} where id = ? and state = ?`).run(...vals, id, from).changes) > 0;
    },
    resetApplying(words: string): number {
      return Number(resetRows.run(words).changes);
    },
    pruneDrafts(before: number): number {
      return Number(pruneRows.run(before).changes);
    },
    /** Oldest first; `hidden` true returns the hidden ones too. */
    listPrefs(key: StoreKey, hidden: boolean): Preference[] {
      return (hidden ? listAllPrefRows : listPrefRows).all(key).map(toPref);
    },
    /** `seen` sets first_seen once; `used` also counts a recall. Oldest rows beyond the cap go. */
    touchUsage(key: StoreKey, rows: Array<{ id: string; title: string }>, at: number, how: 'seen' | 'used') {
      for (const x of rows) {
        if (how === 'used') usedRow.run(key, x.id, x.title, at, at);
        else seenRow.run(key, x.id, x.title, at);
      }
      capUsage.run(key, key, key, USAGE_CAP);
    },
    markUsage(key: StoreKey, id: string, useful: boolean) {
      (useful ? markUseful : markNotUseful).run(key, id);
    },
    keepUsage(key: StoreKey, ids: string[], at: number) {
      for (const id of ids) keepRow.run(at, key, id);
    },
    dropUsage(key: StoreKey, id: string) {
      dropRow.run(key, id);
    },
    listUsage(key: StoreKey): UsageRow[] {
      return listUsageRows.all(key).map(toUsage);
    },
    addLedger(row: Omit<LedgerRow, 'seq'>): number {
      const seq = Number(insLedger.run(row.at, row.store, row.op, row.id, row.title, row.before ? JSON.stringify(row.before) : null, row.by, row.draftId ?? null, row.from?.sessionId ?? null, row.from?.seq ?? null, row.replaced ?? null, row.what ?? null).lastInsertRowid);
      capLedger.run(row.store, row.store, LEDGER_CAP);
      return seq;
    },
    getLedger(seq: number): LedgerRow | undefined {
      const row = getLedgerRow.get(seq);
      return row ? toLedger(row) : undefined;
    },
    /** Newest first. */
    listLedger(key: StoreKey, limit: number, by?: LedgerBy): LedgerRow[] {
      return (by ? listLedgerByRows.all(key, by, limit) : listLedgerRows.all(key, limit)).map(toLedger);
    },
    autoSeen(sessionId: string, lane: 'job' | 'said'): number | undefined {
      const row = getAutoSeenRow.get(sessionId, lane) as { seq: number } | undefined;
      return row?.seq;
    },
    putAutoSeen(sessionId: string, lane: 'job' | 'said', seq: number): void {
      putAutoSeenRow.run(sessionId, lane, seq);
    },
    addAutoCall(c: AutoCall): void {
      insAutoCall.run(c.at, c.store, c.usd ?? null, c.ms, c.ok ? 1 : 0);
    },
    /** Every call at or after `since`, all stores (the cap is per machine). */
    autoCalls(since: number): AutoCall[] {
      return listAutoCallRows.all(since).map(toAutoCall);
    },
    /** True only where `undone` was empty. */
    undoLedger(seq: number, at: number): boolean {
      return Number(undoRow.run(at, seq).changes) > 0;
    },
    /** W55: all the rows or none, and a known id is left as it is. False: the database could not take them (never a throw, so a full disk does not end a turn). */
    addCalls(rows: CallRow[]): boolean {
      try {
        db.exec('begin');
        for (const c of rows) {
          insCall.run(c.id, c.at, localDay(c.at), c.chat ?? null, c.who, c.provider, c.model,
            c.input ?? null, c.output ?? null, c.cacheRead ?? null, c.cacheWrite ?? null, c.cost ?? null, c.sure ? 1 : 0);
        }
        db.exec('commit');
        return true;
      } catch (e) {
        try { db.exec('rollback'); } catch { /* SQLite has already ended the transaction, or it never began */ }
        if ((e as { code?: string }).code !== 'ERR_SQLITE_ERROR') throw e;
        if (!callsWarned) {
          callsWarned = true;
          process.stderr.write(`reins: the usage table cannot be written (${(e as Error).message}). The work goes on.\n`);
        }
        return false;
      }
    },
    /**
     * The calls from local day `from` to `to`, both counted. `unsure`: how many of them have a guessed day.
     * ponytail: adds up every row in the range on each read; over 100,000 rows that takes more than 1 s, and the fix is one summary row per finished day.
     */
    usageSums(from: string, to: string): { sums: UsageSum[]; unsure: number } {
      const sums = sumCalls.all(from, to) as unknown as UsageSum[];
      return { sums, unsure: sums.length ? (countUnsure.get(from, to) as { n: number }).n : 0 };
    },
    /** The size of a conversation file when its calls were last read into the table. */
    usageFile(conv: string): number | undefined {
      return (getUsageFile.get(conv) as { size: number } | undefined)?.size;
    },
    putUsageFile(conv: string, size: number) {
      putUsageFileRow.run(conv, size);
    },
    close() {
      db.close();
    },
  };
}
