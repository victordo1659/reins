import { describe, expect, it } from 'vitest';
import { closeIn, dropSide, join, LAYOUT_KEY, move, one, openIn, order, paneOf, prune, readLayout, rects, resize, split, windowStore, writeLayout, type Layout } from '../src/layout.js';

const mem = (init: Record<string, string> = {}) => {
  const m = { ...init };
  return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v; } };
};
const four = (): Layout => {
  let l = one(['a', 'b', 'c', 'd'], 'a');
  l = split(l, 'p1', 'right', 'b'); // p1 [a c d] | p2 [b]
  l = split(l, 'p1', 'bottom', 'c'); // p1 over p3
  return split(l, 'p1', 'left', 'd'); // a fourth pane
};

describe('layout', () => {
  it('splits twice to four corners', () => {
    let l = one(['a', 'b', 'c', 'd'], 'a');
    l = split(l, 'p1', 'right', 'b');
    expect(l.root).toMatchObject({ dir: 'row', at: 50 });
    expect(order(l)).toEqual(['p1', 'p2']);
    expect(l.focus).toBe('p2');
    l = split(l, 'p1', 'bottom', 'c');
    l = openIn(l, 'd', 'b'); // into the focused pane p3? focus is p3
    expect(order(l).length).toBe(3);
    l = split(l, 'p2', 'top', 'd');
    expect(order(l).length).toBe(4);
    expect(Object.values(l.panes).flatMap((p) => p.tabs).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
  it('refuses a fifth pane and a pane\'s only tab', () => {
    const l = four(); // p4 [d], p1 [a] over p3 [c], p2 [b]
    expect(order(l).length).toBe(4);
    expect(split(l, 'p2', 'bottom', 'b')).toBe(l); // a pane's only tab
    const l5 = openIn(l, 'f');
    expect(split(l5, 'p1', 'left', 'f')).toBe(l5); // four panes
    // a pair that must change: the same split with room works
    const three = split(split(one(['a', 'b', 'c', 'f'], 'a'), 'p1', 'right', 'b'), 'p1', 'bottom', 'c');
    expect(order(three).length).toBe(3);
    expect(split(openIn(three, 'f'), 'p1', 'left', 'f')).not.toBe(three);
  });
  it('closing a pane\'s last tab removes the pane and moves the focus', () => {
    let l = split(one(['a', 'b'], 'a'), 'p1', 'right', 'b'); // focus p2
    const r = closeIn(l, 'p2', 'b');
    expect(order(r.layout)).toEqual(['p1']);
    expect(r.layout.focus).toBe('p1');
    expect(r.show).toBe('a');
    // pair: closing one of two tabs keeps the pane
    l = openIn(l, 'c');
    const s = closeIn(l, 'p2', 'c');
    expect(order(s.layout)).toEqual(['p1', 'p2']);
    expect(s.show).toBe('b');
    // closing in an unfocused pane keeps the focus
    const t = closeIn(split(one(['a', 'b'], 'a'), 'p1', 'right', 'b'), 'p1', 'a');
    expect(t.layout.focus).toBe('p2');
    // the only pane stays, empty
    expect(closeIn(one(['a'], 'a'), 'p1', 'a').layout.panes.p1).toEqual({ tabs: [], active: null });
  });
  it('openIn focuses the pane that has the chat and adds no copy', () => {
    const l = split(one(['a', 'b'], 'a'), 'p1', 'right', 'b'); // focus p2
    const o = openIn(l, 'a');
    expect(o.focus).toBe('p1');
    expect(o.panes.p1!.active).toBe('a');
    expect(Object.values(o.panes).flatMap((p) => p.tabs)).toEqual(['a', 'b']);
    expect(openIn(o, 'a')).toBe(o);
    // pair: a new chat goes after `after` in the focused pane
    expect(openIn(openIn(l, 'x'), 'y', 'b').panes.p2!.tabs).toEqual(['b', 'y', 'x']);
  });
  it('move puts the chat at the end of the other pane and removes an emptied pane', () => {
    const l = split(one(['a', 'b', 'c'], 'a'), 'p1', 'right', 'b'); // p1 [a c], p2 [b]
    const m = move(l, 'a', 'p2');
    expect(m.panes.p2!.tabs).toEqual(['b', 'a']);
    expect(m.panes.p1!.active).toBe('c');
    expect(m.focus).toBe('p2');
    const e = move(m, 'c', 'p2');
    expect(order(e)).toEqual(['p2']);
  });
  it('a chat in no pane (from the side list) splits into a new pane or moves in, and is in one pane only', () => {
    const l = split(one(['a', 'b'], 'a'), 'p1', 'right', 'b'); // p1 [a], p2 [b]
    const s = split(l, 'p1', 'bottom', 'z');
    expect(order(s)).toHaveLength(3);
    expect(s.panes.p3!.tabs).toEqual(['z']);
    expect(s.focus).toBe('p3');
    expect(Object.values(s.panes).flatMap((p) => p.tabs).filter((t) => t === 'z')).toHaveLength(1);
    const m = move(l, 'z', 'p2');
    expect(m.panes.p2!.tabs).toEqual(['b', 'z']);
    expect(m.panes.p2!.active).toBe('z');
    expect(m.focus).toBe('p2');
    expect(order(m)).toEqual(order(l));
    expect(split(l, 'nope', 'right', 'z')).toBe(l);
    expect(move(l, 'z', 'nope')).toBe(l);
  });
  it('move of a chat open in pane A to pane B leaves it only in B', () => {
    const l = split(one(['a', 'b', 'c'], 'a'), 'p1', 'right', 'b'); // p1 [a c], p2 [b]
    const m = move(l, 'c', 'p2');
    expect(paneOf(m, 'c')).toBe('p2');
    expect(m.panes.p1!.tabs).toEqual(['a']);
  });
  it('split uses tabs.close for the source pane\'s next tab', () => {
    const l = split(one(['a', 'b', 'c'], 'b'), 'p1', 'left', 'b');
    expect(l.panes.p1!.tabs).toEqual(['a', 'c']);
    expect(l.panes.p1!.active).toBe('c');
    expect(order(l)).toEqual(['p2', 'p1']);
  });
  it('prune handles a gone chat in an unfocused and in the focused pane', () => {
    const l = split(one(['a', 'b', 'c'], 'a'), 'p1', 'right', 'c'); // p1 [a b], p2 [c] focus
    const u = prune(l, ['b', 'c']); // a gone from the unfocused pane
    expect(u.panes.p1).toEqual({ tabs: ['b'], active: 'b' });
    expect(u.focus).toBe('p2');
    const f = prune(l, ['a', 'b']); // c gone: the focused pane goes
    expect(order(f)).toEqual(['p1']);
    expect(f.focus).toBe('p1');
    expect(prune(l, ['a', 'b', 'c'])).toEqual(l);
    expect(order(prune(l, [])).length).toBe(1);
  });
  it('resize clamps to 15..85 and ignores a bad path', () => {
    const l = split(one(['a', 'b'], 'a'), 'p1', 'right', 'b');
    expect((resize(l, '', 5).root as { at: number }).at).toBe(15);
    expect((resize(l, '', 99).root as { at: number }).at).toBe(85);
    expect((resize(l, '', 40).root as { at: number }).at).toBe(40);
    expect(resize(l, 'a', 40)).toBe(l);
    expect(resize(l, '', 50)).toBe(l);
  });
  it('join puts every chat in one pane in reading order', () => {
    const l = split(one(['a', 'b'], 'a'), 'p1', 'left', 'b'); // p2 [b] | p1 [a]
    const j = join(l);
    expect(order(j)).toEqual([l.focus]);
    expect(j.panes[l.focus]!.tabs).toEqual(['b', 'a']);
    const o = one(['a'], 'a');
    expect(join(o)).toBe(o);
  });
  it('dropSide finds each edge, the centre, no room and four panes', () => {
    const r = { x: 0, y: 0, w: 1000, h: 500 };
    const room = { x: true, y: true };
    expect(dropSide(r, { x: 100, y: 250 }, room, false)).toBe('left');
    expect(dropSide(r, { x: 900, y: 250 }, room, false)).toBe('right');
    expect(dropSide(r, { x: 500, y: 50 }, room, false)).toBe('top');
    expect(dropSide(r, { x: 500, y: 450 }, room, false)).toBe('bottom');
    expect(dropSide(r, { x: 500, y: 250 }, room, false)).toBe('center');
    expect(dropSide(r, { x: 100, y: 250 }, { x: false, y: true }, false)).toBe('center');
    expect(dropSide(r, { x: 500, y: 50 }, { x: true, y: false }, false)).toBe('center');
    expect(dropSide(r, { x: 100, y: 250 }, room, true)).toBe('center');
    // a corner: the nearer edge wins
    expect(dropSide(r, { x: 20, y: 200 }, room, false)).toBe('left');
    expect(dropSide(r, { x: 250, y: 10 }, room, false)).toBe('top');
  });
  it('rects gives every pane and bar a place in percent', () => {
    let l = split(one(['a', 'b', 'c'], 'a'), 'p1', 'right', 'b');
    l = split(l, 'p1', 'bottom', 'c');
    const r = rects(l);
    expect(r.panes.p2).toEqual({ x: 50, y: 0, w: 50, h: 100 });
    expect(r.panes.p1).toEqual({ x: 0, y: 0, w: 50, h: 50 });
    expect(r.panes.p3).toEqual({ x: 0, y: 50, w: 50, h: 50 });
    expect(r.bars.map((b) => b.path)).toEqual(['', 'a']);
    expect(r.bars[1]).toMatchObject({ dir: 'col', x: 0, y: 50, w: 50, h: 0 });
    // a pane that does not move keeps its rect when a sibling splits
    expect(rects(one(['a'], 'a')).panes.p1).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });
  describe('storage', () => {
    it('round trips', () => {
      const s = mem();
      const l = split(one(['a', 'b'], 'a'), 'p1', 'right', 'b');
      expect(writeLayout(s, l)).toBeUndefined();
      expect(readLayout(s)).toEqual(l);
    });
    it('a missing key gives the W42 tabs in one pane', () => {
      const l = readLayout(mem({ 'reins-tabs': JSON.stringify(['a', 7, 'b']) }));
      expect(l.panes.p1).toEqual({ tabs: ['a', 'b'], active: null });
    });
    it('broken JSON, an unknown pane and a five-pane tree fall back to the old tabs', () => {
      const tabs = JSON.stringify(['t']);
      const fall = (v: string) => readLayout(mem({ 'reins-tabs': tabs, [LAYOUT_KEY]: v })).panes.p1;
      expect(fall('{nope')).toEqual({ tabs: ['t'], active: null });
      expect(fall(JSON.stringify({ v: 1, root: { pane: 'zz' }, panes: { p1: { tabs: [], active: null } }, focus: 'p1' }))).toEqual({ tabs: ['t'], active: null });
      expect(fall(JSON.stringify({ v: 1, root: { pane: 'p1' }, panes: { p1: { tabs: [], active: null } }, focus: 'nope' }))).toEqual({ tabs: ['t'], active: null });
      const chain = (n: number): unknown => (n === 1 ? { pane: 'p1' } : { dir: 'row', at: 50, a: { pane: `p${n}` }, b: chain(n - 1) });
      const panes = Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`p${i}`, { tabs: [`x${i}`], active: `x${i}` }]));
      expect(fall(JSON.stringify({ v: 1, root: chain(5), panes, focus: 'p1' }))).toEqual({ tabs: ['t'], active: null });
      // pair: the same tree at four panes is read
      const p4 = Object.fromEntries([1, 2, 3, 4].map((i) => [`p${i}`, { tabs: [`x${i}`], active: `x${i}` }]));
      expect(order(readLayout(mem({ [LAYOUT_KEY]: JSON.stringify({ v: 1, root: chain(4), panes: p4, focus: 'p1' }) }))).length).toBe(4);
    });
    it('drops ids that are not strings and a chat that sits in a second pane, and clamps at', () => {
      const raw = { v: 1, root: { dir: 'row', at: 99, a: { pane: 'p1' }, b: { pane: 'p2' } }, panes: { p1: { tabs: ['a', 3, 'b'], active: 'zz' }, p2: { tabs: ['b', 'c'], active: 'c' } }, focus: 'p2' };
      const l = readLayout(mem({ [LAYOUT_KEY]: JSON.stringify(raw) }));
      expect(l.panes.p1).toEqual({ tabs: ['a', 'b'], active: 'a' });
      expect(l.panes.p2).toEqual({ tabs: ['c'], active: 'c' });
      expect((l.root as { at: number }).at).toBe(85);
      expect(paneOf(l, 'b')).toBe('p1');
    });
    it('a failed write comes back as an error', () => {
      const bad = { getItem: () => null, setItem: () => { throw new Error('full'); } };
      expect(writeLayout(bad, one([], null))?.message).toBe('full');
    });
  });
});

describe('windowStore (W59)', () => {
  it('two windows each read back their own layout', () => {
    const shared = mem();
    const a = windowStore(mem(), shared, null), b = windowStore(mem(), shared, null);
    writeLayout(a, one(['a'], 'a'));
    writeLayout(b, one(['b'], 'b'));
    expect(readLayout(a).panes.p1!.tabs).toEqual(['a']);
    expect(readLayout(b).panes.p1!.tabs).toEqual(['b']);
  });
  it('a window of one chat starts with that chat and never writes the shared copy', () => {
    const shared = mem();
    writeLayout(shared, one(['a', 'b'], 'a'));
    const w = windowStore(mem(), shared, 'c');
    expect(readLayout(w)).toEqual(one(['c'], 'c'));
    expect(w.getItem('reins-tabs')).toBeNull();
    writeLayout(w, one(['c', 'd'], 'd'));
    expect(readLayout(w).panes.p1!.tabs).toEqual(['c', 'd']);
    expect(readLayout(shared).panes.p1!.tabs).toEqual(['a', 'b']);
  });
  it('a new normal window starts from the shared copy', () => {
    const shared = mem();
    writeLayout(windowStore(mem(), shared, null), one(['a', 'b'], 'b'));
    expect(readLayout(windowStore(mem(), shared, null))).toEqual(one(['a', 'b'], 'b'));
  });
});
