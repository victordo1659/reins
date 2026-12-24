import { liveRows } from './live-rows.js';
import { spentOf } from './parallel.js';
import type { LogRow } from './store.js';

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const when = (ts: number) => new Date(ts).toISOString().replace('T', ' ').slice(0, 19);
const sizeOf = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** A row's attachments, one line each: `[image shot.png, 240 KB]`. */
const mediaLines = (media: unknown): string[] =>
  (Array.isArray(media) ? media : []).map((m) => `[${obj(m).kind} ${obj(m).name}, ${sizeOf(Number(obj(m).size) || 0)}]`);
const usd = (n: unknown) => (typeof n === 'number' ? ` · $${n}` : '');

/** Text a person sent while the agent worked. */
const typed = (r: LogRow): boolean => { const d = obj(r.data); return r.type === 'card_queued' && (d.kind === 'steer' || d.kind === 'now') && !d.by && d.source !== 'auto'; };

/** The seqs of the typed texts that a later message row holds again: the reply did not take them, so they became the next message. */
function repeated(rows: LogRow[]): Set<number> {
  const out = new Set<number>();
  let waiting: Array<{ seq: number; text: string }> = [];
  for (const r of rows) {
    const d = obj(r.data);
    const e = r.type === 'engine' ? d.type : r.type;
    if (typed(r)) waiting.push({ seq: r.seq, text: String(d.card ?? '') });
    // an interrupting text of a plain chat is logged as delivered and then sent as the next message
    else if (e === 'card_delivered' && (d.channel !== 'interrupt' || r.runId !== undefined)) {
      const i = waiting.findIndex((w) => w.text === d.card);
      if (i >= 0) waiting.splice(i, 1);
    } else if (r.type === 'message' && d.fromCards === true) {
      for (const w of waiting) if (String(d.text ?? '').includes(w.text)) out.add(w.seq);
      waiting = [];
    } else if (r.type === 'cards_unsent') waiting = [];
  }
  return out;
}

/** The chat as Markdown, read by each row's type word and data; the rows are already redacted. */
export function chatMarkdown(o: { title: string; cwd: string; aiName?: string; rows: LogRow[] }): string {
  const out = [`# ${o.title}`, '', `Folder: ${o.cwd}`, ...(o.aiName ? [`Model: ${o.aiName}`] : [])];
  // The app's own sum. It is over every row: the money of a replaced part was spent too.
  const cost = spentOf(o.rows);
  const rows = liveRows(o.rows);
  const again = repeated(rows);
  let said: string[] = [];   // what the agent wrote since its last reply ended: a reply that Stop or a failure cut has its text only here
  for (const r of rows) {
    const d = obj(r.data);
    if (r.type === 'message' && d.role === 'user' && typeof d.text === 'string') {
      out.push('', `## You · ${when(r.ts)}`, '', d.text, ...mediaLines(d.media).flatMap((l) => ['', l]));
    } else if (typed(r) && !again.has(r.seq)) {
      const lines = [...(typeof d.card === 'string' && d.card ? [d.card] : []), ...mediaLines(d.media)];
      if (lines.length) out.push('', `## You, while the agent worked · ${when(r.ts)}`, ...lines.flatMap((l) => ['', l]));
    } else if (r.type === 'engine' && d.type === 'text' && d.step === undefined && typeof d.text === 'string') {
      if (d.text.trim()) said.push(d.text);
    } else if (r.type === 'turn_ended') {
      const text = typeof d.text === 'string' && d.text.trim() ? d.text : d.by === undefined ? said.join('\n\n') : '';
      if (text) out.push('', `## Reply${d.stopped === true ? ', stopped' : ''} · ${when(r.ts)}${usd(d.cost)}${d.unknown ? ' (cost unknown)' : ''}`, '', text);
      if (d.by === undefined) said = [];   // a cost row of a review or a learn pass is not the reply's end
    } else if (r.type === 'turn_failed') {
      if (said.length) out.push('', `## Reply, not finished · ${when(r.ts)}`, '', said.join('\n\n'));
      said = [];
    } else if (r.type === 'point' && Array.isArray(d.files)) {
      out.push('', `### Job · ${when(r.ts)}`, '');
      for (const f of d.files) out.push(`- ${obj(f).was ?? 'changed'} ${obj(f).path}`);
      const c = obj(d.check);
      if (typeof c.command === 'string') {
        out.push('', c.skipped ? `Check \`${c.command}\`: skipped (${c.skipped})` : `Check \`${c.command}\`: ${c.passed ? 'passed' : 'failed'} (exit ${c.exitCode}, ${((Number(c.ms) || 0) / 1000).toFixed(1)} s)`);
      }
    } else if (r.type === 'note' && typeof d.text === 'string') {
      out.push('', `_${d.text}_`);
    }
  }
  const first = o.rows[0]?.ts, last = o.rows.at(-1)?.ts;
  if (first !== undefined && last !== undefined) out.push('', '---', `${when(first)} to ${when(last)} · ${cost.unknown && cost.usd === 0 ? 'cost not reported' : `total ${cost.unknown ? 'at least ' : ''}$${Math.round(cost.usd * 1e6) / 1e6}`}`);
  return out.join('\n') + '\n';
}
