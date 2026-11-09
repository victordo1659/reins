import type { LogRow } from '@reins/server/store.js';
import type { Sess } from './state.js';
import { runView } from './runState.js';

export interface NodeLive { agent?: { key: string; name: string; colour?: string }; files: Array<{ file: string; added: number; removed: number; call?: string }>; cost: number; memory?: { recalls: number; tokens: number } }

type Data = Record<string, unknown>;
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** What the newest run's rows say about one node: its agent, the files its agent changed (newest first), its cost, its memory recalls. Rows only, no fetch. */
export function nodeLive(s: Sess, step: string): NodeLive {
  const v = runView(s);
  const mine = s.rows.filter((r) => v.runId !== undefined && r.runId === v.runId);
  const started = mine.filter((r) => r.type === 'agent_started').map((r) => r.data as Data);
  const pick = started.find((d) => d.step === step) ?? started.find((d) => d.step === undefined);
  const key = text(pick?.agent);
  const colour = text(pick?.colour);
  // a row is this node's by its track, else its step, else the step it was logged in (the rule of agent_edit)
  const onNode = (r: LogRow, d: Data): boolean => {
    const track = text(d.track), owner = text(d.step);
    return track !== undefined ? track === step : owner !== undefined ? owner === step : v.stepOf.get(r.seq) === step;
  };
  const files = new Map<string, NodeLive['files'][number]>();
  let recalls = 0, tokens = 0;
  for (const r of mine) {
    if (r.type === 'memory') {
      const d = r.data as Data;
      if (d.op !== 'recall' || d.skipped !== undefined || !Array.isArray(d.items) || d.items.length === 0 || !onNode(r, d)) continue;
      recalls++;
      tokens += Number(d.tokens) || 0;
      continue;
    }
    if (r.type !== 'agent_edit') continue;
    const d = r.data as Data;
    if (!onNode(r, d)) continue;
    const file = text(d.file);
    if (file === undefined) continue;
    const had = files.get(file);
    files.delete(file);   // re-inserted last: the map's order is oldest touch first
    const call = text(d.call) ?? had?.call;
    files.set(file, { file, added: (had?.added ?? 0) + (Number(d.added) || 0), removed: (had?.removed ?? 0) + (Number(d.removed) || 0), ...(call === undefined ? {} : { call }) });
  }
  return {
    ...(key === undefined ? {} : { agent: { key, name: text(pick?.name) ?? key, ...(colour === undefined ? {} : { colour }) } }),
    files: [...files.values()].reverse(),
    cost: v.steps[step]?.cost ?? 0,
    ...(recalls === 0 ? {} : { memory: { recalls, tokens } }),
  };
}
