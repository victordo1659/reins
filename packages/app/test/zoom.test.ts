import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { at, page, rect } from '../src/zoom.js';

// W57: with a zoom on the page root, rects and pointer events are in window pixels while styles take the page's own.
const zoomed = (z: string) => {
  vi.stubGlobal('document', { documentElement: { style: { getPropertyValue: (k: string) => (k === '--zoom' ? z : '') } } });
  vi.stubGlobal('window', { innerWidth: 920, innerHeight: 460 });
};
const el = { getBoundingClientRect: () => ({ x: 115, y: 230, left: 115, top: 230, right: 345, bottom: 276, width: 230, height: 46 }) } as Element;

describe('zoom', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives rects, pointer places and the window size in the page\'s own pixels', () => {
    zoomed('1.15');
    const near = (got: object, want: Record<string, number>) => { for (const [k, v] of Object.entries(want)) expect((got as Record<string, number>)[k], k).toBeCloseTo(v, 6); };
    near(rect(el), { x: 100, y: 200, left: 100, top: 200, right: 300, bottom: 240, width: 200, height: 40 });
    near(at({ clientX: 115, clientY: 230 }), { x: 100, y: 200 });
    near(page(), { w: 800, h: 400 });
  });

  it('changes nothing at size 1, or with no size set', () => {
    for (const z of ['1', '']) {
      zoomed(z);
      expect(rect(el).left).toBe(115);
      expect(at({ clientX: 7, clientY: 9 })).toEqual({ x: 7, y: 9 });
      expect(page()).toEqual({ w: 920, h: 460 });
    }
  });

  it('is the only source file that measures against the window', () => {
    const src = fileURLToPath(new URL('../src/', import.meta.url));
    const bad = (fs.readdirSync(src, { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && f !== 'zoom.ts')
      .filter((f) => /getBoundingClientRect|innerWidth|innerHeight/.test(fs.readFileSync(path.join(src, f), 'utf8')));
    expect(bad).toEqual([]);
  });
});
