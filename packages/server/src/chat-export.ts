import type { LogRow } from './store.js';

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const when = (ts: number) => new Date(ts).toISOString().replace('T', ' ').slice(0, 19);
const usd = (n: unknown) => (typeof n === 'number' ? ` · $${n}` : '');

/** The chat as Markdown, read by each row's type word and data; the rows are already redacted. */
export function chatMarkdown(o: { title: string; cwd: string; aiName?: string; rows: LogRow[] }): string {
  const out = [`# ${o.title}`, '', `Folder: ${o.cwd}`, ...(o.aiName ? [`Model: ${o.aiName}`] : [])];
  let cost = 0;
  for (const r of o.rows) {
    const d = obj(r.data);
    if (r.type === 'message' && d.role === 'user' && typeof d.text === 'string') {
      out.push('', `## You · ${when(r.ts)}`, '', d.text);
    } else if (r.type === 'turn_ended') {
      if (typeof d.cost === 'number') cost += d.cost;
      if (typeof d.text === 'string' && d.text.trim()) out.push('', `## Reply · ${when(r.ts)}${usd(d.cost)}${d.unknown ? ' (cost unknown)' : ''}`, '', d.text);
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
  if (first !== undefined && last !== undefined) out.push('', '---', `${when(first)} to ${when(last)} · total $${Math.round(cost * 1e6) / 1e6}`);
  return out.join('\n') + '\n';
}
