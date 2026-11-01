import type { StepKind } from '@reins/core';

/** One line of the command bar. `run` does it; the bar closes first. */
export interface Cmd { id: string; group: string; label: string; hint?: string; run: () => void }

/** The open Playbook's "add a step", set by the code view while it is mounted; the bar offers steps only while it is set. */
export const stepHook: { add?: (kind: StepKind) => void } = {};

const subseq = (q: string, s: string) => { let i = 0; for (const c of s) if (c === q[i]) i++; return i === q.length; };

// 0 the start of a word, 1 inside a word, 2 scattered letters, -1 no match
const rank = (q: string, label: string) => {
  const s = label.toLowerCase();
  if (s.startsWith(q) || s.includes(` ${q}`) || s.includes(`-${q}`)) return 0;
  return s.includes(q) ? 1 : subseq(q, s) ? 2 : -1;
};

/** The commands whose label holds the letters of the search in order, any case. Better matches first; equal ones keep their order. A blank search offers all. */
export function matchCommands(q: string, items: Cmd[]): Cmd[] {
  const n = q.trim().toLowerCase();
  if (!n) return items;
  return items.map((c, i) => ({ c, i, r: rank(n, c.label) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c);
}
