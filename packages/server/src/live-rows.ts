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

/** The rows that are still part of the chat. */
export function liveRows<T extends Row>(rows: T[]): T[] {
  const cuts = cutsOf(rows);
  return cuts.length ? rows.filter((r) => !inCut(cuts, r.seq)) : rows;
}
