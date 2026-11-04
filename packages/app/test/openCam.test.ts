import { describe, expect, it } from 'vitest';
import { openCam } from '../src/CanvasView.js';
import { toScreen, type Rect } from '../src/surface.js';

const box = (x: number, y = 0, w = 252): Rect => ({ x, y, w, h: 80 });
const row = (n: number) => Array.from({ length: n }, (_, i) => box(i * 370, 0, i === 0 ? 168 : 252));
const all = (rs: Rect[]): Rect => {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
};
const left = (c: ReturnType<typeof openCam>, r: Rect) => toScreen(c, r).x;

describe('the camera a playbook opens with', () => {
  it('is 100 % on Start, which sits at the left, when the graph is wider than the view', () => {
    const rs = row(9), view = { w: 1028, h: 690 }, c = openCam(all(rs), rs.slice(0, 4), view);
    expect(c.zoom).toBe(1);
    expect(left(c, rs[0]!)).toBeGreaterThanOrEqual(0);
    expect(left(c, rs[0]!) + 168).toBeLessThan(view.w / 2);
    expect(left(c, rs[2]!) + 252).toBeLessThanOrEqual(view.w);   // the first three are whole in a 1028 px pane
  });

  it('shows the first four whole, with Start left of the centre, when they fit', () => {
    const rs = row(9), view = { w: 1600, h: 800 }, c = openCam(all(rs), rs.slice(0, 4), view);
    expect(c.zoom).toBe(1);
    expect(left(c, rs[0]!)).toBeGreaterThanOrEqual(0);
    expect(left(c, rs[3]!) + 252).toBeLessThanOrEqual(view.w);
    expect(left(c, rs[0]!)).toBeLessThan(view.w / 2);
  });

  it('puts the first row in the upper half, so what hangs under Start is in view', () => {
    const rs = row(9), c = openCam(all(rs), rs.slice(0, 4), { w: 1028, h: 690 });
    expect(toScreen(c, rs[0]!).y).toBeLessThan(690 / 2);
  });

  it('centres the whole graph, at 100 % or less, when it fits', () => {
    const rs = row(2), view = { w: 1028, h: 690 }, c = openCam(all(rs), rs, view), b = all(rs);
    expect(c.zoom).toBe(1);
    expect(toScreen(c, { x: b.x + b.w / 2, y: 0 }).x).toBeCloseTo(view.w / 2, 5);
  });

  it('stays at 100 % when the graph is a little too wide: no Fit, the left edge is Start', () => {
    const c = openCam(all(row(3)), row(3), { w: 900, h: 690 });
    expect(c.zoom).toBe(1);
    expect(left(c, row(3)[0]!)).toBeGreaterThanOrEqual(0);
  });
});
