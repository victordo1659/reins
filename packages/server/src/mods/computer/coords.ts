/** What a screenshot says about itself: where its top-left is on the screen and how much it was shrunk (1 = not at all). */
export interface ShotMap {
  origin: { x: number; y: number };
  scale: number;
}

/** A point in screenshot pixels as a screen pixel. The origin can be negative (a monitor left of or above the primary). */
export function toScreen(m: ShotMap, x: number, y: number): { x: number; y: number } {
  return { x: m.origin.x + Math.round(x / m.scale), y: m.origin.y + Math.round(y / m.scale) };
}
