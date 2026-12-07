import { useEffect, useState } from 'react';
import { get } from './api.js';

export interface Vibe { phrases: Record<string, string[]>; everyMs?: number }

/** The phrase for `state` at `tick` (the first one at 0, then in turn); undefined when the pack has none for it. */
export function phraseFor(vibe: Vibe | undefined, state: string, tick: number): string | undefined {
  const list = vibe?.phrases[state];
  return list?.length ? list[tick % list.length] : undefined;
}

let loading: Promise<Vibe | undefined> | undefined;
/** The active pack, asked of `/api/kinds` once (a failed ask is made again the next time). */
export const loadVibe = (): Promise<Vibe | undefined> => (loading ??= get<{ vibe?: Vibe }>('/api/kinds').then((r) => r.vibe, () => { loading = undefined; return undefined; }));

export function useVibe(): Vibe | undefined {
  const [vibe, setVibe] = useState<Vibe>();
  useEffect(() => { let live = true; void loadVibe().then((v) => { if (live) setVibe(v); }); return () => { live = false; }; }, []);
  return vibe;
}
