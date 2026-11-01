import type { LogRow } from '@reins/server/store.js';
import { showText } from '../../core/src/display.js';

export interface LogLine { seq: number; text: string; kind: 'tool' | 'out' | 'think' | 'text' }

type Data = Record<string, unknown>;
const data = (r: LogRow) => (r.data ?? {}) as Data;
const first = (s: unknown) => (typeof s === 'string' ? s.split('\n').find((l) => l.trim()) ?? '' : '');

function lineOf(r: LogRow): Omit<LogLine, 'seq'> | undefined {
  const x = data(r);
  if (r.type === 'command_output') {
    const last = first(String(x.chunk ?? '').split('\n').reverse().join('\n'));
    return last ? { kind: 'out', text: showText(last) } : undefined;
  }
  if (r.type === 'say') { const t = first(x.text); return t ? { kind: 'text', text: showText(t) } : undefined; }
  if (r.type !== 'engine') return undefined;
  if (x.type === 'thinking') return { kind: 'think', text: 'thinking…' };
  if (x.type === 'text') { const t = first(x.text); return t ? { kind: 'text', text: showText(t) } : undefined; }
  if (x.type !== 'tool_call') return undefined;
  const arg = Object.values((x.input ?? {}) as Data).find((v): v is string => typeof v === 'string');
  return { kind: 'tool', text: showText(`› ${String(x.tool ?? 'a tool')}${arg ? ` ${first(arg)}` : ''}`) };
}

/** The newest `n` lines the step drew, from real rows. A burst of thinking rows is one line. */
export function liveLines(rows: LogRow[], stepOf: Map<number, string>, step: string, n = 3): LogLine[] {
  const out: LogLine[] = [];
  for (const r of rows) {
    if (stepOf.get(r.seq) !== step) continue;
    const l = lineOf(r);
    if (!l) continue;
    if (l.kind === 'think' && out.at(-1)?.kind === 'think') out.pop();
    out.push({ seq: r.seq, ...l });
  }
  return out.slice(-n);
}

/** ts of the newest step_started row of this step. */
export function stepSince(rows: LogRow[], step: string): number | undefined {
  return rows.filter((r) => r.type === 'step_started' && data(r).step === step).at(-1)?.ts;
}

export const stepTurns = (rows: LogRow[], stepOf: Map<number, string>, step: string): number =>
  rows.filter((r) => r.type === 'turn_ended' && stepOf.get(r.seq) === step).length;

/** The step the run is asking about: the newest current one, while a question of the run's own line is open (an `owner` names a subagent's question: no card on the canvas). */
export const asked = (open: LogRow[], current: string[]): string | undefined =>
  open.some((q) => !(data(q) as { owner?: unknown }).owner) ? current.at(-1) : undefined;

/** m:ss, for the badge. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
