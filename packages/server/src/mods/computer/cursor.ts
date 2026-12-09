// The agent cursor's glide (W33 C4): the points the helper's cursor visits between two screen spots, eased, in physical pixels like coords.ts.
export interface Pt { x: number; y: number }

export const FRAME_MS = 16;

/** Slow in, slow out: 0 to 1. */
export const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** 150 ms for a short hop, up to 250 ms across a big screen. */
export const glideMs = (a: Pt, b: Pt): number => Math.min(250, 150 + Math.hypot(b.x - a.x, b.y - a.y) / 20);

/** The frames after `from`, the last one exactly `to`. Nothing to glide gives just `to`. */
export function glidePath(from: Pt, to: Pt): Pt[] {
  const n = Math.max(1, Math.ceil(glideMs(from, to) / FRAME_MS));
  if (from.x === to.x && from.y === to.y) return [to];
  const out: Pt[] = [];
  for (let i = 1; i < n; i++) {
    const e = ease(i / n);
    out.push({ x: Math.round(from.x + (to.x - from.x) * e), y: Math.round(from.y + (to.y - from.y) * e) });
  }
  out.push({ x: to.x, y: to.y });
  return out;
}
