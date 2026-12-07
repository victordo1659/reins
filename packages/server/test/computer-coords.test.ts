// W33 C1: screenshot pixels back to screen pixels (spec D5), pure.
import { describe, expect, it } from 'vitest';
import { toScreen } from '../src/mods/computer/coords.js';

describe('toScreen', () => {
  it('a monitor left of the primary: the origin is negative and counts', () => {
    // virtual screen 3840x1080 at (-1920, 0), shown at half size: 1920x540
    const m = { origin: { x: -1920, y: 0 }, scale: 0.5 };
    expect(toScreen(m, 0, 0)).toEqual({ x: -1920, y: 0 });
    expect(toScreen(m, 960, 270)).toEqual({ x: 0, y: 540 });
    expect(toScreen(m, 1920, 540)).toEqual({ x: 1920, y: 1080 });
  });

  it('a window at (300, 200), not shrunk', () => {
    expect(toScreen({ origin: { x: 300, y: 200 }, scale: 1 }, 10, 20)).toEqual({ x: 310, y: 220 });
  });

  it('a window above the primary, shrunk: rounds to a whole pixel', () => {
    expect(toScreen({ origin: { x: 0, y: -400 }, scale: 0.75 }, 100, 100)).toEqual({ x: 133, y: -267 });
  });
});
