// What the feed packs and folds (pure, no React, no DOM): a run of reasoning, reads and searches into one row, a finished turn's work behind one
// button, and the short words of a tool row.
import type { LogRow } from '@reins/server/store.js';
import { showText } from '../../core/src/display.js';
import { duration } from './elapsed.js';
import { STATE_OF, type Knot } from './feed.js';
import type { Call, Sess } from './state.js';
import { brief } from './unknown.js';

type Data = Record<string, any>;
const data = (r: LogRow) => (r.data ?? {}) as Data;
const sub = (r: LogRow): string | undefined => (r.type === 'engine' ? data(r).type : undefined);

/** A shown call's media (and every sound) sit outside the closed row; the rest stays inside. */
export const splitMedia = (call?: Call) => {
  const all = call?.media ?? [];
  const shown = (m: (typeof all)[number]) => call?.show === true || m.kind === 'audio';
  return { out: all.filter(shown), inside: all.filter((m) => !shown(m)) };
};

// The working state (feed.ts STATE_OF) with the two searches of the folder told apart: a tool's own entry first, as the icons do.
const OWN: Record<string, string> = { Grep: 'finding', Glob: 'listing' };
const kindOf = (tool: unknown): string | undefined => (typeof tool === 'string' ? OWN[tool] ?? STATE_OF[tool] : undefined);

// Short words by state: the verb (none: the tool's own name, Edit or Write) and the input fields that hold the one thing it is on.
const SHORT: Record<string, { verb?: string; fields: string[]; path?: true }> = {
  reading: { verb: 'Read', fields: ['file_path', 'path'], path: true },
  editing: { fields: ['file_path', 'path'], path: true },
  finding: { verb: 'Search', fields: ['pattern'] },
  searching: { verb: 'Search', fields: ['query'] },
  listing: { verb: 'List', fields: ['pattern'] },
  running: { verb: 'Run', fields: ['command'] },
  fetching: { verb: 'Fetch', fields: ['url'] },
};

/** Inside the chat folder: relative to it. Another absolute path: its last part (the full one is in the title and in Details). */
function relative(p: string, cwd: string): string {
  const norm = (s: string) => { const n = s.replace(/\\/g, '/'); return /^[a-z]:/i.test(n) ? n.toLowerCase() : n; };
  const base = norm(cwd).replace(/\/+$/, '');
  if (cwd && norm(p).startsWith(`${base}/`)) return p.slice(base.length + 1);
  return /^([a-z]:)?[\\/]/i.test(p) ? p.split(/[\\/]/).filter(Boolean).at(-1) ?? p : p;
}

/** The feed row's words for a tool call; undefined: the tool has no short form, the caller keeps the server's words. */
export function shortWords(tool: string, input: unknown, cwd: string): string | undefined {
  const s = SHORT[kindOf(tool) ?? ''];
  if (!s) return undefined;
  const i = (input ?? {}) as Data;
  const one = s.fields.map((f) => i[f]).find((v): v is string => typeof v === 'string' && v !== '');
  return one === undefined ? undefined : `${s.verb ?? tool} ${showText(s.path ? relative(one, cwd) : one)}`;
}

export interface Packed { rows: LogRow[]; reads: number; searches: number; ms: number }
const PACKS = new Set(['reading', 'finding', 'listing', 'searching']);

/** Neighbouring reasoning, reads and searches become one item. A call that failed, was stopped or refused, one the person answered, and one that shows media break the run. */
export function packRows(rows: LogRow[], o: { calls: Sess['calls']; heads?: Set<number> | undefined; asked?: Map<number, string> | undefined; running: boolean }): Array<LogRow | Packed> {
  const member = (r: LogRow) => {
    if (sub(r) === 'thinking') return true;
    if (sub(r) !== 'tool_call' || !PACKS.has(kindOf(data(r).tool) ?? '') || o.asked?.has(r.seq)) return false;
    const c = o.calls[r.seq];
    if (!c || !('result' in c || c.refused !== undefined)) return o.running;   // still at work: only while the turn is
    return c.refused === undefined && !c.failed && !c.stopped && splitMedia(c).out.length === 0;
  };
  const out: Array<LogRow | Packed> = [];
  let run: LogRow[] = [];
  const flush = () => {
    const calls = run.filter((r) => sub(r) === 'tool_call');
    // only a burst head of the reasoning draws: the other count rows are no rows of their own
    const drawn = calls.length + run.filter((r) => sub(r) === 'thinking' && (o.heads?.has(r.seq) ?? true)).length;
    if (calls.length === 0 || drawn < 2) out.push(...run);
    else {
      const reads = calls.filter((r) => kindOf(data(r).tool) === 'reading').length;
      const end = Math.max(...calls.map((r) => r.ts + (o.calls[r.seq]?.ms ?? 0)));
      out.push({ rows: run, reads, searches: calls.length - reads, ms: end - run[0]!.ts });
    }
    run = [];
  };
  for (const r of rows) {
    if (member(r)) run.push(r);
    else { flush(); out.push(r); }
  }
  flush();
  return out;
}

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export function packWords(p: Pick<Packed, 'reads' | 'searches' | 'ms'>): string {
  return `Worked: ${[
    ...(p.reads ? [plural(p.reads, 'read', 'reads')] : []),
    ...(p.searches ? [plural(p.searches, 'search', 'searches')] : []),
    ...(p.ms >= 1000 ? [duration(p.ms)] : []),
  ].join(', ')}`;
}

export interface TurnParts { work: LogRow[]; keep: LogRow[]; answer: LogRow[]; steps: number; failed: number }
const WORK = new Set(['tool_call', 'thinking', 'text']);

/** The work of a finished turn, what must stay visible, and the answer: every row after the last tool call or reasoning row. */
export function turnParts(k: Knot, calls: Sess['calls']): TurnParts {
  let cut = k.beads.length;
  while (cut > 0 && sub(k.beads[cut - 1]!) !== 'tool_call' && sub(k.beads[cut - 1]!) !== 'thinking') cut--;
  const before = k.beads.slice(0, cut);
  const answer = k.beads.slice(cut);
  const work = before.filter((r) => WORK.has(sub(r) ?? '') && splitMedia(calls[r.seq]).out.length === 0);
  // a turn that ends on a tool call has no answer: its last words stay on screen
  const last = answer.some((r) => sub(r) === 'text') ? undefined : work.filter((r) => sub(r) === 'text').at(-1);
  const tools = k.beads.filter((r) => sub(r) === 'tool_call');
  return {
    work: work.filter((r) => r !== last),
    keep: before.filter((r) => r === last || !work.includes(r)),
    answer,
    steps: tools.length,
    failed: tools.filter((r) => calls[r.seq]?.failed || calls[r.seq]?.refused !== undefined).length,
  };
}

export function workedWords(k: Knot, p: TurnParts): string {
  return [
    `Worked for ${duration(Math.max(0, (k.end ?? k.start) - k.start))}`,
    plural(p.steps, 'step', 'steps'),
    ...(k.cost > 0 ? [brief(k.cost)] : []),
    ...(p.failed ? [`${p.failed} failed`] : []),
  ].join(', ');
}
