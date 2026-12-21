import type { LogRow } from '../store.js';

export interface ParkNote { doing: string; done: string; next: string; running: string }

const data = (r: LogRow) => (r.data ?? {}) as Record<string, any>;
const MAX = 300;
const SHELL = /^(bash|shell)$/i;
const ENDED = new Set(['run_finished', 'run_stopped']);

/** "Bash: npm test", "Write: a.ts": what one tool call was about. */
const callWords = (d: Record<string, any>) => {
  const i = d.input ?? {};
  const what = typeof i.command === 'string' ? i.command : typeof i.file_path === 'string' ? i.file_path : '';
  return what ? `${d.tool}: ${what}` : String(d.tool);
};

/** The tool calls that have no result yet, in order. */
export function openCalls(rows: LogRow[]): string[] {
  const open = new Map<unknown, string>();
  rows.forEach((r, i) => {
    const d = data(r);
    if (r.type !== 'engine') return;
    if (d.type === 'tool_call') open.set(d.id ?? `#${i}`, callWords(d));
    else if (d.type === 'tool_result') open.delete(d.id);
  });
  return [...open.values()];
}

/** Where a chat was, as plain strings with no model call. Every string goes through `redact` and is cut to 300 characters. */
export function noteOf(rows: LogRow[], _chat: { title: string; cwd: string }, redact: (s: string) => string): ParkNote {
  const cap = (s: string) => redact(s).slice(0, MAX);
  let m = -1;
  rows.forEach((r, i) => { if (r.type === 'message' && data(r).role === 'user' && !data(r).by) m = i; });
  const since = rows.slice(m + 1);
  const engine = since.filter((r) => r.type === 'engine').map(data);

  const wrote: string[] = [];
  const shell: string[] = [];
  for (const d of engine) {
    if (d.type !== 'tool_call') continue;
    const path = d.input?.file_path;
    if ((d.tool === 'Write' || d.tool === 'Edit') && typeof path === 'string') wrote.push(`${d.tool === 'Write' ? 'Wrote' : 'Edited'} ${path}.`);
    if (SHELL.test(String(d.tool)) && typeof d.input?.command === 'string') {
      const res = engine.find((e) => e.type === 'tool_result' && e.id !== undefined && e.id === d.id);
      if (!res) continue;
      const code = res.output?.exit ?? res.output?.exitCode;
      shell.push(`Ran "${d.input.command}"${typeof code === 'number' ? ` (exit ${code})` : ''}.`);
    }
  }
  const done = [...wrote, ...shell.slice(-3)].join(' ');

  const text = engine.filter((d) => d.type === 'text' && typeof d.text === 'string').at(-1)?.text as string | undefined;
  const lastLine = text?.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';

  let run = '';
  let stepNext = '';
  const ids = [...new Set(rows.filter((r) => r.type === 'run_started').map((r) => r.runId!))];
  for (const rid of ids) {
    const mine = rows.filter((r) => r.runId === rid);
    if (mine.some((r) => ENDED.has(r.type))) continue;
    const step = mine.filter((r) => r.type === 'step_started').at(-1);
    run = step ? `Run ${rid} at step ${data(step).step}.` : `Run ${rid}.`;
    if (step) stepNext = `Step ${data(step).step}.`;
  }

  const bg = new Map<unknown, string>();
  for (const r of rows) {
    const d = data(r);
    if (r.type === 'bg_started') bg.set(d.bg, `Background ${d.name}${d.command ? `: ${d.command}` : ''}.`);
    else if (r.type === 'bg_ended') bg.delete(d.bg);
  }
  const running = [openCalls(rows).map((c) => `${c}.`).join(' '), [...bg.values()].join(' '), run].filter(Boolean).join(' ');

  return { doing: cap(m >= 0 ? (data(rows[m]!).text as string ?? '').split('\n')[0]! : ''), done: cap(done), next: cap(lastLine || stepNext), running: cap(running) };
}
