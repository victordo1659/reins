// The live size and cost of each chat (W55): the server's `call` events, held until a saved row replaces them.
import type { LogRow } from '@reins/server/store.js';
import type { LiveCall } from '@reins/server/usage-types.js';

const held = new Map<string, LiveCall>();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
let gen = 0;

export const liveStore = {
  get: (chat: string): LiveCall | undefined => held.get(chat),
  subscribe: (f: () => void) => { subs.add(f); return () => void subs.delete(f); },
  clear: () => { gen++; held.clear(); tell(); },
};

const said = new Map<string, string>();
/** W66: the reply a chat is writing now. Its saved row takes its place. */
export const saidStore = { get: (chat: string): string | undefined => said.get(chat), subscribe: liveStore.subscribe };

/** Empties the maps (a new stream sends every held figure and text again) and listens for `call` and `said` on this one. */
export function listenLive(es: EventSource): EventSource {
  said.clear();
  liveStore.clear();
  const mine = gen;
  es.addEventListener('said', (m) => {
    const { chat, text }: { chat: string; text?: string } = JSON.parse((m as MessageEvent).data);
    // the same wait: the text goes when its row is on screen, not before
    setTimeout(() => {
      if (mine !== gen) return;
      if (text === undefined) said.delete(chat); else said.set(chat, (said.get(chat) ?? '') + text);
      tell();
    }, 16);
  });
  es.addEventListener('call', (m) => {
    const c: LiveCall = JSON.parse((m as MessageEvent).data);
    // App holds saved rows for 16 ms. The same wait keeps this figure behind the rows sent before it, so the total never dips.
    setTimeout(() => { if (mine === gen) { held.set(c.chat, c); tell(); } }, 16);
  });
  return es;
}

export interface Live { model: string; cost?: number; noCost?: true; used?: number; window?: number }

/** What of a held figure is still news: a saved row newer than `seq` has replaced the cost, the size, or both. */
export function liveOf(rows: LogRow[], live: LiveCall | undefined): Live | undefined {
  if (!live) return undefined;
  let costDone = false;
  let sizeDone = false;
  for (let i = rows.length - 1; i >= 0 && rows[i]!.seq > live.seq; i--) {
    const r = rows[i]!;
    const d = (r.data ?? {}) as { type?: string; by?: string; step?: unknown };
    if (r.type === 'turn_failed' || (r.type === 'turn_ended' && d.by !== 'review' && d.by !== 'learn')) costDone = true;
    else if (r.type === 'engine' && (d.type === 'usage' || d.type === 'compacted') && typeof d.step !== 'string') sizeDone = true;
  }
  return {
    model: live.model,
    ...(costDone ? {} : { cost: live.cost, ...(live.noCost ? { noCost: true as const } : {}) }),
    ...(sizeDone || live.used === undefined ? {} : { used: live.used, ...(live.window !== undefined ? { window: live.window } : {}) }),
  };
}
