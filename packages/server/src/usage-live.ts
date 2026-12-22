// W55: the live size and cost of each chat. A call that the turn's `turn_ended` will hold adds to the figure; that row takes it off again.
import type { LogRow } from './store.js';
import type { ChatCall, LiveCall } from './usage-types.js';

/** Under this, a sum of small costs taken from itself is nothing left. */
const NOTHING = 1e-9;

/** True when neither the provider's mod nor the catalog lists `model`: the price list may be old. */
export const unknownModel = (manifest: { models: Array<{ id: string }> }, model: string, catalog: Array<{ id: string }>): boolean =>
  !manifest.models.some((m) => m.id === model) && !catalog.some((m) => m.id === model);

export function createLiveCalls(redact: (text: string) => string) {
  const held = new Map<string, LiveCall>();
  const seqs = new Map<string, number>();   // each chat's newest saved row
  const subs = new Set<(c: LiveCall) => void>();
  const send = (c: LiveCall) => { held.set(c.chat, c); for (const f of subs) f(c); };
  const sizeOf = ({ used, window }: { used?: number; window?: number }) => (used === undefined ? {} : { used, ...(window !== undefined ? { window } : {}) });

  return {
    call(c: ChatCall): void {
      if (!c.joins || c.chat === undefined) return;
      const had = held.get(c.chat);
      // Only the chat's own reply carries a size (and names the model the figure is of); a side call adds its cost and nothing else.
      const own = c.used !== undefined;
      send({
        chat: c.chat, seq: seqs.get(c.chat) ?? 0, model: own || !had ? redact(c.model) : had.model,
        cost: (had?.cost ?? 0) + (c.cost ?? 0), ...(had?.noCost || c.cost === undefined ? { noCost: true as const } : {}),
        ...sizeOf(own ? c : had ?? {}),
      });
    },
    /** Each saved row, after the streams have it. */
    row(r: LogRow): void {
      seqs.set(r.sessionId, Math.max(r.seq, seqs.get(r.sessionId) ?? 0));
      const had = held.get(r.sessionId);
      if (!had) return;
      const d = (r.data ?? {}) as { type?: string; by?: string; step?: unknown; status?: string; cost?: unknown };
      if (r.type === 'turn_failed' || (r.type === 'status' && (d.status === 'idle' || d.status === 'closed'))) held.delete(r.sessionId);
      else if (r.type === 'turn_ended' && d.by !== 'review' && d.by !== 'learn') {
        const left = typeof d.cost === 'number' ? had.cost - d.cost : 0;
        // Nothing left: nothing is sent, the page drops its own by `seq`. Else another line of work of this chat still has cost open.
        if (left < NOTHING) held.delete(r.sessionId);
        else { const { noCost: _, ...rest } = had; send({ ...rest, seq: r.seq, cost: left }); }
      } else if (r.type === 'engine' && (d.type === 'usage' || d.type === 'compacted') && typeof d.step !== 'string') {
        const { used: _u, window: _w, ...rest } = had;
        held.set(r.sessionId, rest);
      }
    },
    drop(chat: string): void { held.delete(chat); seqs.delete(chat); },
    all: (): LiveCall[] => [...held.values()],
    subscribe(f: (c: LiveCall) => void): () => void { subs.add(f); return () => void subs.delete(f); },
  };
}
