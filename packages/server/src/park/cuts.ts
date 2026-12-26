import fs from 'node:fs';
import path from 'node:path';

/** The text park's stop card carries, so recover can tell a park pause from a Stop the owner pressed. */
export const PARK_STOP_TEXT = 'Reins is parking: stop at the next safe point.';

export interface Cut {
  key: string;
  sessionId: string;
  what: 'turn' | 'run' | 'parallel' | 'background' | 'scheduled';
  runId?: string;
  parallelId?: string;
  bg?: { command: string; cwd: string; name: string };
  calls?: string[];
  /** W66: the agent knew and ended its own turn, so nothing was cut: its last message says where it was. */
  wrapped?: true;
  /** Set once the owner clicked Resume or Dismiss: a later merge keeps it. */
  state?: 'resumed' | 'dismissed';
  /** How and when this item was cut (an item kept from an older park keeps its own). */
  how?: 'parked' | 'sudden';
  at?: number;
}

export interface Park { how: 'parked' | 'sudden'; at: number; items: Cut[] }

/**
 * The keys park and recover both give a cut, so the same cut found twice (a park, then the start after it) is one item.
 * Each holds the seq of the row that began the cut work (the turn's status row, the run's last step, the bg item's start), so work
 * that was resumed and is cut again gets a new key and comes back as a new item (review non-blocking 3).
 */
export const cutKey = {
  turn: (chat: string, rows: Array<{ type: string; seq: number }>) => `turn:${chat}:${rows.filter((r) => r.type === 'status').at(-1)?.seq ?? 0}`,
  run: (chat: string, rid: string, rows: Array<{ type: string; seq: number; runId?: string }>) =>
    `run:${chat}:${rid}:${rows.filter((r) => r.runId === rid && r.type === 'step_started').at(-1)?.seq ?? 0}`,
  bg: (chat: string, bg: unknown, startSeq: number) => `bg:${chat}:${String(bg)}:${startSeq}`,
  /** `round`: how many items of this run were already resumed or dismissed (`parallelRound`), so a re-cut is a new item (final review B3). */
  parallel: (pid: string, round: number) => `parallel:${pid}:${round}`,
};

/**
 * The round of a parallel run's next cut, read from the park items. It lives in park.json, not on the parallel record:
 * a run made without a job has no `job`, and a `job` there would make it look like a job run.
 */
export const parallelRound = (items: Cut[], pid: string) => items.filter((c) => c.what === 'parallel' && c.parallelId === pid && c.state).length;

/** W66: a chat goes on with a queued message without a new status row, so a second park there has the key of an item that is done: it gets a round too. */
export function turnKey(items: Cut[], key: string): string {
  const same = items.filter((c) => c.key === key || c.key.startsWith(`${key}#`));
  return same.find((c) => !c.state)?.key ?? (same.length ? `${key}#${same.length}` : key);
}

/** Recover cannot see park.json: its parallel cuts are keyed again with the round the park state gives. */
export const rekeyParallel = (items: Cut[], add: Cut[]): Cut[] =>
  add.map((c) => (c.what === 'parallel' && c.parallelId ? { ...c, key: cutKey.parallel(c.parallelId, parallelRound(items, c.parallelId)) } : c));

/** Old items win (they may carry a state); an added item with a new key is appended. */
export function mergeCuts(old: Cut[], add: Cut[]): Cut[] {
  const seen = new Set(old.map((c) => c.key));
  return [...old, ...add.filter((c) => !seen.has(c.key) && seen.add(c.key))];
}

export function readPark(dir: string): Park | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'park.json'), 'utf8'));
    return v && (v.how === 'parked' || v.how === 'sudden') && Array.isArray(v.items) ? v : undefined;
  } catch { return undefined; }
}

export function writePark(dir: string, p: Park): void {
  const file = path.join(dir, 'park.json');
  fs.writeFileSync(file, JSON.stringify(p), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* an existing file on a system without modes */ }
}
