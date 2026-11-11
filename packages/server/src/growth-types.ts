import fs from 'node:fs';
import type { Diagnostic, Receipt } from '@reins/core';
import type { MemoryWrite } from './mods/types.js';
import type { CheckResult } from './safety-types.js';

/** The store key a backend serves (`MemoryHealth.store`), else `folderKey(cwd)`. */
export type StoreKey = string;
/** The fallback store key: the folder's real path, case-folded on win32. */
export function folderKey(cwd: string): StoreKey {
  let r = cwd;
  try { r = fs.realpathSync.native(cwd); } catch { /* a folder that is gone is keyed as written */ }
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

export type DraftState = 'open' | 'applying' | 'approved' | 'discarded';
export type DraftBy = 'user' | 'auto' | 'agent' | 'curator';

/** Where a workflow draft came from: a stored run (W4), or a plain chat (W5, G13). */
export interface RunFrom { sessionId: string; runId: string; status: Receipt['status']; workflow: string }
export interface ChatFrom {
  sessionId: string;
  chat: true;
  /** The seq of each user message, in order. `keep` holds the ones that stay, as strings. */
  seqs: number[];
  /** The point row's seq the draft was made at: messages after it are not in. */
  upTo: number;
  files: string[];
  checks: CheckResult[];
}
export interface WorkflowDraft {
  what: 'workflow';
  from: RunFrom | ChatFrom;
  /** The file name without `.reins.md`; `/^[a-z0-9][a-z0-9-]{0,63}$/`. */
  name: string;
  scope: 'project' | 'user';
  task: string;
  /** Run drafts hold top-level step ids that stay, in file order; chat drafts hold message seqs as strings. */
  keep: string[];
  /** Set once the user edited the text by hand: from then on `keep` is not read; `name` and `task` are written into this text by parse and print. */
  text?: string;
}
export interface NoteDraft { what: 'note'; title: string; text: string; agent?: string }
export interface HideItem { id: string; kind: string; title: string; why: string; pick: boolean }
export interface HideDraft { what: 'hide'; items: HideItem[]; report: TidyReport }
export type DraftBody = WorkflowDraft | NoteDraft | HideDraft;

export interface Draft {
  id: string;            // 'd_' + 8 hex
  store: StoreKey;
  /** The folder it was made in (shown); Approve writes to the request's cwd (G17). */
  cwd: string;
  by: DraftBy;
  state: DraftState;
  title: string;
  createdAt: number;
  decidedAt?: number;
  sessionId?: string;
  runId?: string;
  /** The words of the last approve that failed, or of the approve that worked. */
  words?: string;
  body: DraftBody;
}
export interface DraftPatch { name?: string; scope?: 'project' | 'user'; task?: string; keep?: string[]; text?: string; title?: string; picks?: string[] }

/** What GET /api/drafts/<id> adds for a workflow draft. */
export interface WorkflowPreview {
  text: string;
  lines: Array<{ op: '=' | '+' | '-'; line: string }>;
  diagnostics: Diagnostic[];
  steps: Array<{ id: string; kind: string; title?: string; depth: number; ran: boolean; passed: number; failed: number; kept: boolean }>;
  /** The run as the receipt counted it; null when the run is no longer stored. */
  source: { status: Receipt['status']; turns: number; ms: number; usd: number; unpriced: boolean } | null;
  /** The file Approve would write for the request's cwd and the draft's scope. */
  target: string;
  /** Chat drafts only: what the chat did. */
  chat?: { messages: number; files: string[]; checks: CheckResult[] };
}

/** The data of a session row of type 'draft'. */
export interface DraftRow { id: string; what: 'workflow' | 'note'; title: string; by: 'auto' | 'agent'; agent?: string }

export interface Preference {
  id: string;            // 'p_' + 8 hex
  store: StoreKey;
  text: string;          // one line, 1..300 chars
  createdAt: number;
  updatedAt: number;
  hidden: boolean;
  from?: { sessionId: string; seq: number };
  by?: 'auto';
}

export interface UsageRow {
  store: StoreKey; id: string; title: string;
  firstSeen: number; lastUsed?: number;
  recalls: number; useful: number; notUseful: number;
  keptAt?: number;
}

export type LedgerOp = 'write' | 'edit' | 'hide' | 'show';
export type LedgerBy = 'user' | 'reins' | 'draft' | 'curator' | 'auto';
/** What an automatic write kept: a preference the user typed, a fact the user told, or the note of a finished job. */
export type AutoWhat = 'rule' | 'told' | 'job';
export interface LedgerRow {
  seq: number; at: number; store: StoreKey;
  op: LedgerOp; id: string; title: string;
  before?: { title: string; text: string; kind: string };
  by: LedgerBy;
  draftId?: string;
  undone?: number;
  /** W6: the row the write came from (a user message, or a job's point row). */
  from?: { sessionId: string; seq: number };
  /** W6: the preference or note this write hid; Undo shows it again. */
  replaced?: string;
  /** W6: set on rows `by: 'auto'`. */
  what?: AutoWhat;
}

/** Session row 'auto' (drawn): a kept rule or told fact, or one calm line. */
export interface AutoRow {
  at: number;
  /** The ledger row of what was kept; Undo posts to /api/memory/ledger/<seq>/undo. */
  seq?: number;
  what?: 'rule' | 'told';
  title?: string;
  /** The text of the preference or note it replaced. */
  replacedTitle?: string;
  /** Why something was not kept, or why no check ran. */
  words?: string;
}
/** Session row 'auto_job' (not drawn; the job card shows a mark): a job note written, or hidden after a restore. */
export interface AutoJobRow { at: number; point: string; seq?: number; hid?: true }
/** Session row 'auto_spent' (not drawn; "Spent today" adds it): one model call. */
export interface AutoSpentRow { at: number; usd?: number; ms: number; kept: number; dropped: number }
export interface AutoCall { at: number; store: StoreKey; usd?: number; ms: number; ok: boolean }
export interface AutoToday { calls: number; usd: number; usdCap: number; pausedUntil?: number }
export type AutoRowType = 'auto' | 'auto_job' | 'auto_spent';
export interface AutoIdle {
  sessionId: string; cwd: string; provider: string; fenced: boolean;
  log: (type: AutoRowType, data: AutoRow | AutoJobRow | AutoSpentRow) => void;
}
/** One automatic lane (job notes, or rules and facts). `idle` returns at once and never throws. */
export interface AutoLane { idle(o: AutoIdle): void; settle(): Promise<void> }

export interface TidyReport { at: number; ms: number; checked: number; stale: number; proposed: number; skipped?: string }
export interface MemoryCost { tokens: number; usd?: number; sessions: number; unpriced: number }

export type Refused = { error: string };

/** The memory side of W4, implemented by `memory.ts` (B1a, B1b), used by `drafts.ts` (B2a, B2b) and `server.ts` (C2). */
export interface GrowthMemory {
  /** `memory.on`, read on each call. */
  on(): boolean;
  /** G8: `health({ cwd }).store` (never starts a child), cached per cwd once served; else `folderKey(cwd)`, not cached. */
  storeOf(cwd: string): Promise<StoreKey>;
  /** G2, the ONE write path: memory on, the backend's `can` has the purpose (`write` for outcome, `note` for note), `backend.write`, usage `seen`, one ledger `write` unless `duplicate`. */
  remember(cwd: string, w: MemoryWrite, o: { by: LedgerBy; draftId?: string; from?: { sessionId: string; seq: number }; what?: AutoWhat }): Promise<{ id: string; kind: string; duplicate?: true; replaced?: string; seq?: number } | { skipped: string } | Refused>;
  /** W3's hide plus a ledger row (`o` defaults to `{ by: 'user' }`). Undefined, or the words that refused. */
  hide(cwd: string, id: string, hidden: boolean, o?: { by: LedgerBy; draftId?: string; from?: { sessionId: string; seq: number }; what?: AutoWhat }): Promise<string | undefined>;
  /** B8: `kept_at = now` and `not_useful = 0` for these ids of the cwd's store. */
  keepUsage(cwd: string, ids: string[]): Promise<void>;
  /** 8.2: the rule over the store's usage rows, each candidate confirmed with `get`. `auto`: a backend not `ready` gives `report.skipped`, nothing is started. Writes no draft. */
  tidy(cwd: string, o: { auto: boolean }): Promise<{ report: TidyReport; items: HideItem[] } | Refused>;
  prefs(cwd: string, hidden: boolean): Promise<Preference[] | Refused>;
  addPref(cwd: string, text: string, from?: Preference['from'], o?: { by: 'auto'; replaces?: string }): Promise<{ preference: Preference; seq?: number } | Refused>;
  editPref(cwd: string, id: string, text: string): Promise<{ preference: Preference } | Refused>;
  hidePref(cwd: string, id: string, hidden: boolean): Promise<string | undefined>;
  ledger(cwd: string, limit: number, by?: LedgerBy): Promise<LedgerRow[] | Refused>;
  undo(cwd: string, seq: number): Promise<string | undefined>;
}

export type DraftFail = { error: string; code: 400 | 404 | 409 };
/** `drafts.ts` (B2a, B2b). The only module that creates or changes a draft, and the only owner of the draft caps. */
export interface Drafts {
  /** `by: 'auto'` answers undefined unless G6 holds. Logs one 'draft' row through `log` when it made one. */
  fromRun(o: { sessionId: string; cwd: string; runId: string; by: 'user' | 'auto'; log?: (type: 'draft', data: DraftRow) => void }): Promise<{ draft: Draft } | DraftFail | undefined>;
  /** True when a memory service exists and is on: the Remember tool is offered (G12). */
  noteOn(): boolean;
  /** The Remember tool (10). Never throws. Logs one 'draft' row through `log` when it made one. */
  proposeNote(o: { sessionId: string; cwd: string; agent?: string; title: string; text: string; log: (type: 'draft', data: DraftRow) => void }): Promise<{ words: string; isError?: true }>;
  list(cwd: string): Promise<{ drafts: Draft[]; tidy?: TidyReport } | DraftFail>;
  get(id: string, cwd: string): Promise<{ draft: Draft; preview?: WorkflowPreview } | DraftFail>;
  change(id: string, cwd: string, patch: DraftPatch): Promise<{ draft: Draft; preview?: WorkflowPreview } | DraftFail>;
  decide(id: string, cwd: string, to: 'approved' | 'discarded'): Promise<{ draft: Draft } | DraftFail>;
  /** `auto` (G18): undefined when not due, in flight, off, or nothing was seen. */
  tidy(cwd: string, o: { auto: boolean }): Promise<{ tidy: TidyReport; draft?: Draft } | DraftFail | undefined>;
  /** At server start: every `applying` back to `open` (5.5); decided drafts older than 30 days deleted. */
  boot(): void;
}
