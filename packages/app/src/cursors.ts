import type { LogRow } from '@reins/server/store.js';

export interface Cursor { agent: string; name: string; colour?: string; shape?: string; label?: string; line?: number; solid: boolean }

type Data = Record<string, any>;
const data = (r: LogRow) => (r.data ?? {}) as Data;

/** The outcome of each tool call that has a result: by call id. */
export function editResults(rows: LogRow[]): Map<string, 'ok' | 'failed'> {
  const out = new Map<string, 'ok' | 'failed'>();
  for (const r of rows) {
    const d = data(r);
    if (r.type === 'engine' && d.type === 'tool_result' && typeof d.id === 'string') out.set(d.id, d.error === true ? 'failed' : 'ok');
  }
  return out;
}

/**
 * One cursor per agent that edited `file`, in the order the agents first edited it.
 * Hollow while the edit is only asked (or has no call id); solid once its result came back without error, at the last line of the new text;
 * after an error back at its last solid line (hollow with no line when there was none). A finished run leaves none.
 */
export function cursorsOf(rows: LogRow[], file: string): Cursor[] {
  const results = editResults(rows);
  const over = new Set(rows.filter((r) => r.type === 'run_finished' || r.type === 'run_stopped').map((r) => r.runId));
  const who = new Map<string, Data>();
  const solidAt = new Map<string, number | undefined>();
  const out = new Map<string, Cursor>();
  for (const r of rows) {
    const d = data(r);
    if (r.type === 'agent_started' && typeof d.agent === 'string') who.set(d.agent, d);
    if (r.type !== 'agent_edit' || d.file !== file || typeof d.agent !== 'string') continue;
    if (over.has(r.runId)) { out.delete(d.agent); continue; }
    const from: number | undefined = typeof d.from === 'number' ? d.from : undefined;
    const got = typeof d.call === 'string' ? results.get(d.call) : undefined;
    let line = from, solid = false;
    if (got === 'ok') {
      line = from === undefined ? undefined : from + Math.max(0, (typeof d.added === 'number' ? d.added : 1) - 1);
      solid = true;
      solidAt.set(d.agent, line);
    } else if (got === 'failed') {
      line = solidAt.get(d.agent);
      solid = line !== undefined;
    }
    const a = who.get(d.agent);
    const look = a?.cursor && typeof a.cursor === 'object' ? a.cursor as Data : {};   // the server has put the agent's name into the label
    out.set(d.agent, {
      agent: d.agent, name: typeof a?.name === 'string' ? a.name : d.agent,
      ...(typeof a?.colour === 'string' ? { colour: a.colour } : {}),
      ...(typeof look.shape === 'string' ? { shape: look.shape } : {}), ...(typeof look.label === 'string' ? { label: look.label } : {}),
      ...(line === undefined ? {} : { line }), solid,
    });
  }
  return [...out.values()];
}
