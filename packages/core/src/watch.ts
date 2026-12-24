// W49 T9: nothing fails silently. The one place for the words, the row and the silence timer of every "something died" and "nothing is happening" line.
// The server logs a `watch` row from here; the app draws it and its own "Reins is not answering" bar from the same words. No other file writes these sentences.

/** `died`: it stopped or failed. `silent`: no output for a while (live). `resumed`: output came again, or the call ended. `stopped`: Reins stopped it for silence. */
export type WatchKind = 'died' | 'silent' | 'resumed' | 'stopped';
export interface WatchRow {
  kind: WatchKind;
  /** Which thing: the row of a silence and the row that ends it share it. */
  key: string;
  /** The thing, in words ("MCP server Fake", "The model call"). */
  what: string;
  /** The whole sentence, ready to show and to hand to the agent. */
  words: string;
  /** The last line of its output or error. */
  last?: string;
  at: number;
  /** `silent`: when its output stopped. The app counts up from here. */
  since?: number;
}

/** "40 s", from milliseconds; never "0 s". */
export const secsOf = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))} s`;

export const WATCH = {
  /** What died, and the last line it wrote. */
  died: (what: string, last?: string): string => `${what} stopped.${last ? ` Its last line was: ${last}` : ' It wrote nothing before it stopped.'}`,
  /** What failed (it ran and reported an error). */
  failed: (what: string, last?: string): string => `${what} failed.${last ? ` ${last}` : ''}`,
  /** The live line. */
  quiet: (ms: number): string => `No output for ${secsOf(ms)}`,
  /** Reins stopped a call that gave no output for a long time; the agent reads this as the result. */
  stopped: (what: string, ms: number): string => `${what} was stopped by Reins: it gave no output for ${secsOf(ms)}. The work may be unfinished. Try again, or do it another way. (The limit is the setting silence.stopSecs; 0 turns it off.)`,
  back: (what: string): string => `${what} is writing again.`,
  /** The app's bar: the server is there but says nothing. */
  gone: (ms: number): string => `Reins is not answering (${ms < 120_000 ? secsOf(ms) : `${Math.floor(ms / 60_000)} min`})`,
  /** The app's bar: nothing listens at the server's address any more. */
  down: 'Reins has stopped. Open Reins again. What you typed is kept.',
  /** A click or a send that did not reach the server. */
  unreached: 'Reins is not running, so this was not done. Open Reins again, then retry.',
  unsent: 'Not sent: Reins is not running. Your text stays here. Send it again when Reins is back.',
  returned: 'Reins is back',
  over: (what: string): string => `${what} is over.`,
} as const;

/** The server's stream sends a `beat` event this often; the app says "not answering" when nothing at all came for `GONE_AFTER_MS`. */
export const BEAT_MS = 2_000;
export const GONE_AFTER_MS = 5_000;
/** The app's view of the server from the time of its last word: `gone` after the limit, with how long it has been quiet. Pure, so the bar is tested without a browser. */
export const beatState = (at: number, lastWord: number, limitMs = GONE_AFTER_MS): { gone: boolean; quietMs: number } => ({ gone: at - lastWord >= limitMs, quietMs: Math.max(0, at - lastWord) });

/** The last non-empty line of a text, cut short. */
export const lastLine = (text: string | undefined): string => (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1)?.slice(0, 200) ?? '';

export function watchRow(kind: WatchKind, key: string, what: string, words: string, o: { last?: string; since?: number; at?: number } = {}): WatchRow {
  return { kind, key, what, words, ...(o.last ? { last: o.last } : {}), at: o.at ?? Date.now(), ...(o.since !== undefined ? { since: o.since } : {}) };
}

export interface SilenceOptions {
  key: string;
  what: string;
  /** Show the live line after this long with no `touch`. */
  showMs: number;
  /** Stop the call after this long with no `touch`; 0 or none: never. */
  stopMs?: number;
  /** Gets every row (the live line, its end, the stop). */
  row(w: WatchRow): void;
  /** Called once when the bound is passed, after its row: end the call and tell the agent. */
  onStop?(w: WatchRow): void;
}
/**
 * A watch on one call. `touch` on every byte of output; `end` when the call is over. After `showMs` of quiet it gives the live row once; a `touch`
 * after that gives a `resumed` row and starts again. After `stopMs` it gives the `stopped` row and calls `stop`. One timer at a time: no polling.
 */
export function silenceWatch(o: SilenceOptions): { touch(): void; end(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = Date.now();
  let shown = false;
  let over = false;
  const arm = () => {
    clearTimeout(timer);
    if (over) return;
    const stop = o.stopMs && o.stopMs > 0 ? o.stopMs : undefined;
    const wait = shown ? (stop ?? Infinity) - (Date.now() - last) : o.showMs - (Date.now() - last);
    if (!Number.isFinite(wait)) return;
    timer = setTimeout(fire, Math.max(0, wait));
    timer.unref?.();
  };
  const fire = () => {
    if (over) return;
    const quiet = Date.now() - last;
    if (o.stopMs && o.stopMs > 0 && quiet >= o.stopMs - 5) {
      over = true;
      const w = watchRow('stopped', o.key, o.what, WATCH.stopped(o.what, quiet), { since: last });
      o.row(w);
      o.onStop?.(w);
      return;
    }
    if (!shown && quiet >= o.showMs - 5) {
      shown = true;
      o.row(watchRow('silent', o.key, o.what, WATCH.quiet(quiet), { since: last }));
    }
    arm();
  };
  arm();
  return {
    touch() {
      if (over) return;
      last = Date.now();
      if (shown) { shown = false; o.row(watchRow('resumed', o.key, o.what, WATCH.back(o.what))); }
      arm();
    },
    end() {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (shown) o.row(watchRow('resumed', o.key, o.what, WATCH.over(o.what)));
    },
  };
}
