// W4 A5: the tidy rule. Pure: no store, no clock (the caller passes `at`). memory.tidy confirms each candidate with `get` later.
import type { UsageRow } from './growth-types.js';

const DAY = 86_400_000;
const MAX_PROPOSED = 25;

/** Whole days since the row was last seen, used or kept: the most recent of the three counts. */
const ageDays = (r: UsageRow, at: number): number => Math.floor((at - Math.max(r.firstSeen, r.lastUsed ?? 0, r.keptAt ?? 0)) / DAY);

export function tidyPass(rows: UsageRow[], at: number, s: { staleDays: number; hideDays: number; notUseful: number }):
  { stale: UsageRow[]; propose: Array<{ row: UsageRow; why: string }> } {
  const stale: UsageRow[] = [];
  const found: Array<{ row: UsageRow; why: string; age: number }> = [];
  for (const r of rows) {
    const age = ageDays(r, at);
    if (age >= s.staleDays) stale.push(r);
    if (age >= Math.max(s.hideDays, s.staleDays)) found.push({ row: r, why: `Not used for ${age} days`, age });
    else if (s.notUseful > 0 && r.notUseful >= s.notUseful && r.useful === 0) found.push({ row: r, why: `Marked not useful ${r.notUseful} times`, age });
  }
  found.sort((a, b) => b.age - a.age);
  return { stale, propose: found.slice(0, MAX_PROPOSED).map(({ row, why }) => ({ row, why })) };
}
