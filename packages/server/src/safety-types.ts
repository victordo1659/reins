import type { FileChange } from './git-changes.js';

/** A snapshot of a folder in its shadow repository. `at`: Date.now() when taking it began. `partial`: words when some files could not be read. `large`: words when some were too large to copy. */
export interface Snap { commit: string; tree: string; files: number; at: number; partial?: string; large?: string }

/** One file between two snapshots `a` and `b` (in that order). `was`: what happened to it going from `a` to `b`; `added` means it is in `b` only. */
export interface PointFile extends FileChange { was: 'changed' | 'added' | 'removed' }

/** The data of a session row of type 'point', logged when a job ends (G3, G7). */
export interface PointRow {
  id: string;                 // 'r_' + 8 hex
  at: number;                 // when taking the point began, just before the job (Snap.at)
  ms: number;                 // how long taking it took
  ended: number;              // when the job ended
  before?: string;            // shadow commit before the job; absent: no point, see `why`
  after?: string;             // shadow commit after the job
  files: PointFile[];         // a = before, b = after: this job's changes
  truncated?: true;
  why?: string;               // plain words: no point, or a partial one
  large?: true;               // `why` tells of files too large to copy: said once in a chat
  shared?: true;              // another chat worked in this folder during the job
  check?: CheckResult;
}

export type PointTo = 'kept' | 'revised' | 'restored';
/** The data of a session row of type 'point_choice'. Rows are append-only; the app folds them onto their point. */
export interface PointChoice {
  id: string;                 // the point's id
  to: PointTo;
  at: number;
  /** Set when `to` is 'restored': the shadow commit taken just before the files were put back (Undo restore goes there). */
  undo?: string;
  /** Set with `undo`: Snap.at of that snapshot. */
  undoAt?: number;
  /** Paths that could not be put back. */
  left?: string[];
  /** Paths new since the target that were kept because they existed before it (G5). */
  kept?: string[];
}

/** `moved`: skipped because a pin of the confirmed check moved (G8); the card offers [Run it]. */
export interface CheckResult { command: string; exitCode: number; passed: boolean; ms: number; tail: string; skipped?: string; moved?: true }
/** What a rule read when the user confirmed: the string at `json` (a dot path), or the sha256 hex of the whole file when `json` is absent. */
export interface CheckPin { file: string; json?: string; value: string }
/** What the user confirmed for a project; `command` absent: the user chose no check. */
export interface ProjectCheck { command?: string; at: number; pins?: CheckPin[] }
/** What a check mod found. `from` is the mod id. */
export interface FoundCheck { command: string; from: string; why: string; pin: CheckPin }
/** One rule of a check mod's `detect` list (7.1). */
export interface CheckRule { file: string; json?: string; has?: string; not?: string; command: string; why: string }

/** The exact preview of a Restore (G5). `current`: the tree id of the folder now; apply refuses when it moved. */
export interface RestorePreview {
  point: string;              // the point id
  to: 'before' | 'undo';
  at: number;                 // Snap.at of the target snapshot
  current: string;
  files: PointFile[];         // a = the target, b = now: `added` files are removed (unless in `kept`), `removed` files come back, `changed` files go back
  kept: string[];             // `added` paths that existed before the target: they stay; the `noCopy` paths too, and `removed` ones where something is there now that Reins has no copy of
  noCopy?: string[];          // paths left as they are because Reins has no copy of them (too large, or not readable)
  truncated?: true;
  /** Later jobs of this chat whose changes this also undoes. */
  later: number;
  /** Words when another chat of this folder is working, or this one is (apply refuses then). */
  busy?: string;
}

/** `needs`: offered only when the project has a confirmed check. `broken`: the first error; the routes refuse it. */
export interface TemplateInfo { id: string; label: string; description: string; order: number; bundled: boolean; needs?: 'check'; broken?: string }

export type FolderAnswer = 'yes' | 'no';
/** `creates`: the folder memory would create in this project; absent when it exists or memory makes none. */
export interface MemoryFolder { creates?: string; answer?: FolderAnswer }

/** `restore.ts` (A2). Never throws: a failure is `{ why }` in words. Every call for one folder runs in that folder's queue. */
export interface RestoreService {
  /** Counts, adds, writes a ROOT commit (no parent) and keeps it at `refs/reins/<name>` (5.1). */
  /** `restoring`: for a Restore or its preview: the words fit that, and the rest after a slow copy does not count. */
  take(cwd: string, name: string, signal?: AbortSignal, restoring?: boolean): Promise<Snap | { why: string }>;
  /** The files that differ from `a` to `b` (commit ids; a tree id knows nothing of the files left out as too large), with line counts. At most 2,000 files, then `truncated`. */
  changed(cwd: string, a: string, b: string): Promise<{ files: PointFile[]; truncated?: true } | { why: string }>;
  /** One file's patch from `a` to `b`, at most 2 MB (`git-changes.ts` MAX). */
  filePatch(cwd: string, a: string, b: string, file: string): Promise<{ patch: string; truncated?: true } | { why: string }>;
  /** The `added` paths of changed(to, current) split by birth time against `since` (5.4). Used by the preview and by `put`. */
  split(cwd: string, added: string[], since: number, had?: string[]): { remove: string[]; kept: string[] };
  /** The git-ignored paths that existed at point `commit` (a folder ends in /); split keeps them whatever the birth times say. Empty for older points; undefined when they could not be read. */
  had(cwd: string, commit: string): Promise<string[] | undefined>;
  /** Makes the folder match `to` for every file that differs from `to` to `current`: deletes first (only `split(...).remove`), then checks out changed and removed files. */
  put(cwd: string, to: string, current: string, since: number): Promise<{ left: string[]; kept: string[] } | { why: string }>;
  /** Marks a job of `sessionId` in this folder as begun; the function ends it and says whether another session's job overlapped. */
  begin(cwd: string, sessionId: string): () => { overlap: boolean };
  /** True while any session's job runs in this folder (by folder key). */
  busy(cwd: string): boolean;
  /** Commit time (ms) of a snapshot, or undefined when it is gone (pruned). */
  timeOf(cwd: string, id: string): Promise<number | undefined>;
  /** Ends the copies that go on in the background and waits for them. `closing`: no new one starts after this. */
  stop(closing?: boolean): Promise<void>;
  /** In each shadow's queue: deletes refs older than `restore.keepDays`, then `gc --prune=now`; a shadow with no ref left is removed. */
  prune(): Promise<void>;
}
