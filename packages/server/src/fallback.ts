// The fallback model (spec D2): which model a chat moves to when its own one hits a limit or is overloaded, and when it goes back.
// The session calls this. Pure apart from the cooldown map; no timers.
export type Model = { provider: string; model: string };
export type FallbackReason = 'limit' | 'rate' | 'overloaded';

export interface Fallback {
  /** The next entry of `list` to move to (not `cur`, not cooling, `usable`), with the note words; undefined = none. Arms `cur`'s cooldown when `fromPrimary`. */
  pick(cur: Model, why: FallbackReason, resetMs: number | undefined, fromPrimary: boolean, list: string[], usable: (provider: string) => boolean): (Model & { words: string }) | undefined;
  /** The primary's cooldown has passed: the chat may go back to it. */
  due(primary: Model): boolean;
  /** Another call armed this model's cooldown and it is not over. */
  cooling(provider: string, model: string): boolean;
  /** The note when the chat goes back. */
  backWords(primary: Model): string;
}

const BASE_MS = 60_000;
const MAX_MS = 4 * 3_600_000;
const SAYS: Record<FallbackReason, string> = { limit: 'hit its usage limit', rate: 'is rate limiting', overloaded: 'is overloaded' };
const key = (m: Model) => `${m.provider}:${m.model}`;
const hhmm = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`;

export function createFallback(o: { now?: () => number }): Fallback {
  const now = o.now ?? Date.now;
  // ponytail: levels never reset and a restart forgets the map; the first call after a restart finds out again.
  const cool = new Map<string, { until: number; level: number }>();
  const cooling = (provider: string, model: string) => (cool.get(key({ provider, model }))?.until ?? 0) > now();
  return {
    pick(cur, why, resetMs, fromPrimary, list, usable) {
      let until: number | undefined;
      if (fromPrimary) {
        const level = cool.get(key(cur))?.level ?? 0;
        // A reset the server named wins (no cap); else 60 s doubling per level up to 4 h (Hermes fallback_cooldown.py:62-71).
        const ms = resetMs !== undefined && resetMs > 0 ? resetMs : Math.min(BASE_MS * 2 ** level, MAX_MS);
        until = now() + ms;
        cool.set(key(cur), { until, level: level + 1 });
      }
      for (const entry of list) {
        const cut = entry.indexOf(':');
        // ponytail: a prefix that looks like a provider id is one (an unusable provider must be skipped, not read as a model); a bare model with a colon needs its provider in front.
        const named = cut > 0 && /^[a-z0-9][a-z0-9-]*$/.test(entry.slice(0, cut).trim());
        const m: Model = named ? { provider: entry.slice(0, cut).trim(), model: entry.slice(cut + 1).trim() } : { provider: cur.provider, model: entry.trim() };
        if (!m.model || key(m) === key(cur) || cooling(m.provider, m.model) || !usable(m.provider)) continue;
        const reset = resetMs !== undefined && until !== undefined ? ` until about ${hhmm(until)}` : '';
        return { ...m, words: `${cur.model} (${cur.provider}) ${SAYS[why]}. This chat goes on with ${m.model} on ${m.provider}${reset}.` };
      }
      return undefined;
    },
    due: (p) => !cooling(p.provider, p.model),
    cooling,
    backWords: (p) => `Back on ${p.model} (${p.provider}).`,
  };
}

/** One per server process: cooldowns are shared by every chat. */
export const sharedFallback: Fallback = createFallback({});
