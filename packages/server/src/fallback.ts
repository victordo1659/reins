// The fallback model (spec D2): which model a chat moves to when its own one hits a limit or is overloaded, and when it goes back.
// The session calls this; the body is filled in by F1. Until then no chat ever falls back.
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

export function createFallback(_o: { now?: () => number }): Fallback {
  return { pick: () => undefined, due: () => false, cooling: () => false, backWords: (p) => `Back on ${p.model} (${p.provider}).` };
}

/** One per server process: cooldowns are shared by every chat. */
export const sharedFallback: Fallback = createFallback({});
