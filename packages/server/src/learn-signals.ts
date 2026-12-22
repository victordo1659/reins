// W40 T3 (spec 2.2): which of the owner's rows the learn pass reads, and the free signals that need no model. Pure.
import { liveRows } from './live-rows.js';
import type { LogRow } from './store.js';

export interface Collected { n: number; owner: string; tail: string }
export interface Signal { n: number; signal: 'stop' | 'rule' }

const OWNER_CHARS = 500;
const TAIL_CHARS = 200;
const RULE_CHARS = 400;   // at most OWNER_CHARS, so a cut text still counts as too long
const RULE = /\b(from now on|remember (that|to)|always|never|i prefer)\b/i;

const data = (r: LogRow) => (r.data && typeof r.data === 'object' ? r.data as Record<string, unknown> : {});

/** The owner's own words in a row (a message, or a steer or now card), else undefined. */
function ownerText(r: LogRow): string | undefined {
  const d = data(r);
  if (r.type === 'message') return d.role === 'user' && !d.by && !d.fromCards && !d.template && !d.command && typeof d.text === 'string' ? d.text : undefined;
  // A steer with picked skills starts with Reins' own "Load skill:..." lines (session.ts route): drop them, they are not the owner's words.
  if (r.type === 'card_queued') return (d.kind === 'steer' || d.kind === 'now') && !d.by && !d.command && typeof d.card === 'string' ? d.card.replace(/^(Load skill:\S+ with reins_load now and follow it\.\n\n)+/, '') : undefined;
  return undefined;
}

/** The first owner row after each reply; rows: the chat's whole log, of which those after `fromSeq` are returned. */
export function collect(rows: LogRow[], fromSeq: number): Collected[] {
  const out: Collected[] = [];
  let tail: string | undefined;
  for (const r of liveRows(rows)) {
    const d = data(r);
    // A cost row (empty text) is not a reply and does not hide the one before it.
    if (r.type === 'turn_ended') { if (typeof d.text === 'string' && d.text) tail = d.text.slice(-TAIL_CHARS); continue; }
    // A Stop ends the reply even when it wrote nothing, so the words after it are still read.
    if (r.type === 'card_queued' && d.kind === 'stop') { tail ??= '(stopped)'; continue; }
    const owner = ownerText(r);
    if (owner === undefined || tail === undefined) continue;
    if (r.seq > fromSeq) out.push({ n: r.seq, owner: owner.slice(0, OWNER_CHARS), tail });
    tail = undefined;
  }
  return out;
}

/** F1 (words after a Stop) and F2 (a rule phrase), one per row, oldest first. */
export function freeSignals(all: LogRow[], fromSeq: number): Signal[] {
  const rows = liveRows(all);
  const found = new Map<number, Signal['signal']>();
  const collected = collect(rows, 0);
  const rule = (n: number, text: string) => { if (n > fromSeq && text.length <= RULE_CHARS && RULE.test(text)) found.set(n, 'rule'); };
  const first = rows.find((r) => r.type === 'message' && ownerText(r) !== undefined);
  if (first) rule(first.seq, ownerText(first)!);
  for (const c of collected) rule(c.n, c.owner);
  for (const r of rows) {
    if (r.type !== 'card_queued' || data(r).kind !== 'stop' || data(r).by) continue;   // `by`: a tool stopped it, not the owner
    const next = collected.find((c) => c.n > r.seq);
    if (next && next.n > fromSeq) found.set(next.n, 'stop');
  }
  return [...found].sort((a, b) => a[0] - b[0]).map(([n, signal]) => ({ n, signal }));
}

/** The skills and playbooks used in this chat, as `skill:name` and `playbook:name` ids, in order of first use. */
export function inUse(rows: LogRow[]): string[] {
  const ids = new Set<string>();
  for (const r of rows) {
    const d = data(r);
    if (r.type === 'engine' && d.step === undefined && d.type === 'tool_call' && (d.tool === 'reins_load' || d.tool === 'reins_call')) {
      const id = (d.input as { id?: unknown } | null)?.id;
      if (typeof id === 'string' && /^(skill|playbook):/.test(id.trim())) ids.add(id.trim());
    } else if (r.type === 'note' && typeof d.text === 'string') {
      const skill = /^Skill (.+) is attached to this message\.$/.exec(d.text);
      const book = /^Saved playbook (.+) fits this message: its steps were sent with it\.$/.exec(d.text);
      if (skill) ids.add(`skill:${skill[1]}`);
      if (book) ids.add(`playbook:${book[1]}`);
    }
  }
  return [...ids];
}
