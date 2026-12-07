// The pure parts of the chat's "Saved skill" line: its words, whether it was undone, the lines of a review that it covers, and a small line diff.
import type { LogRow } from '@reins/server/store.js';

export interface SkillNote { skill: string; action?: string; file?: string; backup?: string; sha?: string; by?: string }

/** The data of a `reins_skill` note row, or undefined for any other row. */
export const skillNote = (row: LogRow): SkillNote | undefined => {
  const d = row.type === 'note' ? row.data as Partial<SkillNote> | null : null;
  return d && typeof d.skill === 'string' ? d as SkillNote : undefined;
};

/** "Saved skill X" for a new skill; "Fixed skill X (file)" for a change of one. */
export const skillWords = (d: SkillNote) => (d.action === 'patch' || d.action === 'file' ? `Fixed skill ${d.skill} (${d.file ?? 'SKILL.md'})` : `Saved skill ${d.skill}`);

/** The row seqs an Undo has logged (`undid`). */
export const undoneSeqs = (rows: LogRow[]): Set<number> => new Set(rows.flatMap((r) => { const u = r.type === 'note' ? (r.data as { undid?: unknown } | null)?.undid : undefined; return typeof u === 'number' ? [u] : []; }));

/** A review's own saves: the skill rows it made (`by: 'review'`) after the review before it and before this one. */
export function coveredBy(rows: LogRow[], review: LogRow): LogRow[] {
  const isReview = (r: LogRow) => r.type === 'note' && (r.data as { review?: unknown } | null)?.review === true;
  const from = rows.filter((r) => isReview(r) && r.seq < review.seq).at(-1)?.seq ?? 0;
  return rows.filter((r) => r.seq > from && r.seq < review.seq && skillNote(r)?.by === 'review');
}

const CONTEXT = 3;
const CELLS = 4_000_000;

/** A unified diff of two texts by lines (`null` is no file: all added or all removed), with 3 lines of context and `@@` between far apart changes. */
export function unifiedDiff(before: string | null, after: string | null): string {
  const lines = (t: string | null) => (t === null ? [] : t.replace(/\n$/, '').split('\n'));
  const a = lines(before);
  const b = lines(after);
  const ops: Array<[' ' | '+' | '-', string]> = [];
  if (a.length * b.length > CELLS) { // ponytail: a pair too big for the table shows as all removed and all added; a real diff library if skill files grow
    for (const l of a) ops.push(['-', l]);
    for (const l of b) ops.push(['+', l]);
  } else {
    const w = b.length + 1;
    const t = new Uint32Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { ops.push([' ', a[i]!]); i++; j++; }
      else if (i < a.length && (j === b.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) ops.push(['-', a[i++]!]);
      else ops.push(['+', b[j++]!]);
    }
  }
  const near = ops.map((_, n) => ops.slice(Math.max(0, n - CONTEXT), n + CONTEXT + 1).some(([c]) => c !== ' '));
  const out: string[] = [];
  let gap = true;
  ops.forEach(([c, l], n) => {
    if (!near[n]) { gap = true; return; }
    if (gap) out.push('@@');
    gap = false;
    out.push(c + l);
  });
  return out.length ? `${out.join('\n')}\n` : '';
}
