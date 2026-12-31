import type { LogRow } from '@reins/server/store.js';

/** A message the person sent that no server row shows yet. `after`: the newest seq the app had when Send was pressed. `ok`: the post answered OK. */
export interface Pending { id: number; text: string; media: Array<{ sha: string; name: string }>; after: number; at: number; ok?: boolean }

/** A server row that stands for a sent message: a user message, the queued card a send during a reply becomes, or the skip a typed "skip" becomes. */
const stands = (r: LogRow): boolean => r.type === 'card_queued' || r.type === 'step_skipped' || (r.type === 'message' && ((r.data as { role?: string }).role ?? 'user') === 'user');

/**
 * Which pending messages are still waiting. In order, each takes the first unclaimed standing row after its `after`, whatever its text
 * (the server may change it, for example a saved key is hidden), so two sends of the same text never join. A pending whose post answered OK
 * also goes when the turn has ended and rows have come (`idle`), so a row that never matches cannot stay.
 */
export function settle(pending: Pending[], rows: LogRow[], lastSeq: number, idle: boolean): Pending[] {
  const taken = new Set<number>();
  return pending.filter((p) => {
    const row = rows.find((r) => r.seq > p.after && !taken.has(r.seq) && stands(r));
    if (row) { taken.add(row.seq); return false; }
    return !(p.ok && idle && lastSeq > p.after);
  });
}
