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
  /** Set once the owner clicked Resume or Dismiss: a later merge keeps it. */
  state?: 'resumed' | 'dismissed';
  /** How and when this item was cut (an item kept from an older park keeps its own). */
  how?: 'parked' | 'sudden';
  at?: number;
}

export interface Park { how: 'parked' | 'sudden'; at: number; items: Cut[] }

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
