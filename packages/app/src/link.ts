// W49 T9: the bar for a server that is gone or stuck. The page notes the time of the last word it had from the server (a row, or the stream's beat);
// every second `linkNext` says what the bar shows. The words are core's `WATCH`: "Reins is not answering (12 s)", or "Reins has stopped" when nothing
// listens at its address (`down`, W63), then "Reins is back" for a few seconds.
import { useSyncExternalStore } from 'react';
import { beatState, WATCH } from '../../core/src/watch.js';

export interface Link { gone: boolean; text?: string; /** when "Reins is back" began, to hide it later */ backAt?: number }
/** How long "Reins is back" stays. */
export const BACK_MS = 3_000;

export const linkNext = (prev: Link, at: number, lastWord: number, down = false): Link => {
  const s = beatState(at, lastWord);
  if (s.gone) {
    const text = down ? WATCH.down : WATCH.gone(s.quietMs);
    return prev.text === text ? prev : { gone: true, text };
  }
  if (prev.gone) return { gone: false, text: WATCH.returned, backAt: at };
  if (prev.backAt !== undefined && at - prev.backAt >= BACK_MS) return { gone: false };
  return prev;
};

// While the server is gone the page does not know what a chat does, so no part of it may say "Working": each asks here.
let gone = false;
const subs = new Set<() => void>();
export function setGone(v: boolean): void { if (v !== gone) { gone = v; subs.forEach((f) => f()); } }
const read = () => gone;
export const useGone = (): boolean => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, read, read);
