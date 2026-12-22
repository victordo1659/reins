// W57: which log rows an edit of an earlier message replaced. The new `message` row carries `replaces: from`; with its own seq `to`, the rows
// from <= seq < to are no longer part of the chat. Nothing is deleted. Pure: the app uses it too.
export interface Cut { from: number; to: number }
type Row = { seq?: number; type: string; data?: unknown };

export function cutsOf(rows: readonly Row[]): Cut[] {
  return rows.flatMap((r) => {
    const from = r.type === 'message' ? (r.data as { replaces?: unknown } | null | undefined)?.replaces : undefined;
    return typeof from === 'number' && r.seq !== undefined ? [{ from, to: r.seq }] : [];
  });
}

export const inCut = (cuts: readonly Cut[], seq: number | undefined): boolean => seq !== undefined && cuts.some((c) => seq >= c.from && seq < c.to);

// The app asks several times per draw of a long chat. A rows array is only ever appended to (and not after it is handed out), so the length
// is enough to tell a changed one.
const kept = new WeakMap<readonly Row[], { n: number; live: Row[] }>();

/** The rows that are still part of the chat. */
export function liveRows<T extends Row>(rows: T[]): T[] {
  const had = kept.get(rows);
  if (had?.n === rows.length) return had.live as T[];
  const cuts = cutsOf(rows);
  const live = cuts.length ? rows.filter((r) => !inCut(cuts, r.seq)) : rows;
  kept.set(rows, { n: rows.length, live });
  return live;
}
