// What the feed packs and folds (pure, no React, no DOM): a run of finished steps into one row, a finished turn's work behind one
// button, and the short words of a tool row.
import type { LogRow } from '@reins/server/store.js';
import { showText } from '../../core/src/display.js';
import { duration } from './elapsed.js';
import { STATE_OF, type Knot, type Piece } from './feed.js';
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

/** What a packed call counts as, by its state, in the order the words come; a tool with no entry is an "other step". */
const COUNTS: Record<string, string> = { reading: 'read', finding: 'search', listing: 'search', searching: 'search', running: 'command', editing: 'edit', fetching: 'page' };
const OTHER = 'other step';
const ORDER = [...new Set(Object.values(COUNTS)), OTHER];
const MANY: Record<string, string> = { search: 'searches' };

export interface Packed { rows: LogRow[]; counts: Record<string, number>; failed: number; ms: number }
const PACKS = new Set(['reading', 'finding', 'listing', 'searching']);

/** The rows without the silences that ended ("No output for 40 s", "is writing again"): they say nothing once over, and a slow command writes a pair every minute. */
function spoken(rows: LogRow[]): LogRow[] {
  const last = new Map<unknown, number>();
  for (const r of rows) if (r.type === 'watch') last.set(data(r).key, r.seq);
  return last.size === 0 ? rows : rows.filter((r) => r.type !== 'watch' || (data(r).kind !== 'resumed' && (data(r).kind !== 'silent' || last.get(data(r).key) === r.seq)));
}
/** Background work that started or ended well: a line that folds with the steps. */
const over = (r: LogRow): boolean => r.type === 'bg_started' || (r.type === 'bg_ended' && data(r).failed !== true && !data(r).exit);

/** Neighbouring reasoning, reads and searches become one item. `all` (a turn that is not done, so its work has no fold of its own): every finished call does,
 *  also a failed one, which the words count. A call still at work, one stopped or refused, one the person answered, one that shows media, and the live
 *  reasoning (`now`) stay rows of their own. */
export function packRows(rows: LogRow[], o: { calls: Sess['calls']; heads?: Set<number> | undefined; asked?: Map<number, string> | undefined; now?: number | undefined; all: boolean }): Array<LogRow | Packed> {
  const member = (r: LogRow) => {
    if (sub(r) === 'thinking') return r.seq !== o.now;
    if (sub(r) !== 'tool_call') return o.all && over(r);
    if ((!o.all && !PACKS.has(kindOf(data(r).tool) ?? '')) || o.asked?.has(r.seq)) return false;
    const c = o.calls[r.seq];
    return !!c && 'result' in c && c.refused === undefined && !c.stopped && (o.all || !c.failed) && splitMedia(c).out.length === 0;
  };
  const out: Array<LogRow | Packed> = [];
  let run: LogRow[] = [];
  const flush = () => {
    const calls = run.filter((r) => sub(r) === 'tool_call');
    // only a burst head of the reasoning draws: the other count rows are no rows of their own
    const drawn = run.filter((r) => sub(r) !== 'thinking' || (o.heads?.has(r.seq) ?? true)).length;
    if (calls.length === 0 || drawn < 2) out.push(...run);
    else {
      const counts: Record<string, number> = {};
      for (const r of calls) { const w = COUNTS[kindOf(data(r).tool) ?? ''] ?? OTHER; counts[w] = (counts[w] ?? 0) + 1; }
      const end = Math.max(...calls.map((r) => r.ts + (o.calls[r.seq]?.ms ?? 0)));
      out.push({ rows: run, counts, failed: calls.filter((r) => o.calls[r.seq]?.failed).length, ms: end - run[0]!.ts });
    }
    run = [];
  };
  for (const r of spoken(rows)) {
    if (member(r)) run.push(r);
    else { flush(); out.push(r); }
  }
  flush();
  return out;
}

export type Item = Piece | { type: 'pack'; p: Packed };
/** The pieces of the feed with the loose rows packed too: the steps of a helper that works on after the reply. A long job leaves thousands. */
export function packPieces(pieces: Piece[], o: Omit<Parameters<typeof packRows>[1], 'all'>): Item[] {
  const out: Item[] = [];
  let loose: LogRow[] = [];
  const flush = () => { for (const it of packRows(loose, { ...o, all: true })) out.push('rows' in it ? { type: 'pack', p: it } : { type: 'bead', row: it }); loose = []; };
  for (const p of pieces) { if (p.type === 'bead') loose.push(p.row); else { flush(); out.push(p); } }
  flush();
  return out;
}
/** The feed in parts of about `size` pieces. A cut depends only on what stands before it, so a new row never moves an older one to another part;
 *  a run of loose rows stays whole (it packs into one row), up to ten parts' worth. */
export function cutParts(pieces: Piece[], size: number): Piece[][] {
  const out: Piece[][] = [];
  pieces.forEach((p, i) => {
    const last = out.at(-1), loose = p.type === 'bead' && pieces[i - 1]?.type === 'bead';
    if (!last || last.length >= (loose ? size * 10 : size)) out.push([p]); else last.push(p);
  });
  return out;
}
/** Does this piece hold row `seq`? */
export const holdsRow = (p: Item, seq: number): boolean => {
  const has = (rows: LogRow[]) => rows.some((r) => r.seq === seq);
  if (p.type === 'note' || p.type === 'bead') return p.row.seq === seq;
  if (p.type === 'pack') return has(p.p.rows);
  return p.type === 'turn' ? has(p.knot.beads) : has(p.end) || p.items.some((i) => ('knot' in i ? has(i.knot.beads) : i.row.seq === seq));
};

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export function packWords(p: Pick<Packed, 'counts' | 'failed' | 'ms'>): string {
  return `Worked: ${[
    ...ORDER.filter((w) => p.counts[w]).map((w) => plural(p.counts[w]!, w, MANY[w])),
    ...(p.ms >= 1000 ? [duration(p.ms)] : []),
    ...(p.failed ? [`${p.failed} failed`] : []),
  ].join(', ')}`;
}

export interface TurnParts { work: LogRow[]; keep: LogRow[]; answer: LogRow[]; steps: number; failed: number }
const WORK = new Set(['tool_call', 'thinking', 'text']);

/** The work of a finished turn, what must stay visible, and the answer: every row after the last tool call or reasoning row. */
export function turnParts(k: Knot, calls: Sess['calls']): TurnParts {
  const beads = spoken(k.beads);
  let cut = beads.length;
  while (cut > 0 && sub(beads[cut - 1]!) !== 'tool_call' && sub(beads[cut - 1]!) !== 'thinking') cut--;
  const before = beads.slice(0, cut);
  const answer = beads.slice(cut);
  const work = before.filter((r) => over(r) || (WORK.has(sub(r) ?? '') && splitMedia(calls[r.seq]).out.length === 0));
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
