// W49 T9: a trace for a frozen server. `monitorEventLoopDelay` is cheap (a native timer); every half second the worst delay is read, and a delay over the limit is reported once.
import { monitorEventLoopDelay } from 'node:perf_hooks';

/** Starts the watch; the returned function stops it. `onStall(ms, endedAt)`: the event loop could not run anything for `ms`. */
export function watchLoop(o: { limitMs?: number; onStall(ms: number, endedAt: number): void }): () => void {
  const h = monitorEventLoopDelay({ resolution: 20 });
  h.enable();
  const t = setInterval(() => {
    const ms = Math.round(h.max / 1e6);
    h.reset();
    if (ms >= (o.limitMs ?? 1000)) o.onStall(ms, Date.now());
  }, 500);
  t.unref();
  return () => { clearInterval(t); h.disable(); };
}

/** The last requests, so a stall can name the ones that were running while it lasted. A long-lived stream is left out. */
export function requestTrail(keep = 12) {
  const trail: Array<{ at: number; what: string; ended?: number }> = [];
  return {
    start(what: string): () => void {
      const r: { at: number; what: string; ended?: number } = { at: Date.now(), what };
      trail.push(r);
      if (trail.length > keep) trail.shift();
      return () => { r.ended = Date.now(); };
    },
    /** The requests that were running at any time in the `ms` before `endedAt`. */
    during(ms: number, endedAt: number): string[] {
      return trail.filter((r) => r.ended === undefined ? r.at <= endedAt : r.ended >= endedAt - ms - 50).map((r) => r.what);
    },
  };
}
