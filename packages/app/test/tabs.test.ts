import { describe, expect, it } from 'vitest';
import { close, next, nth, open, prune, readTabs, writeTabs } from '../src/tabs.js';

describe('tabs', () => {
  it('open adds after the current tab, and keeps an open one where it is', () => {
    expect(open(['a', 'b'], 'c', 'a')).toEqual(['a', 'c', 'b']);
    expect(open(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(open(['a', 'b', 'c'], 'c', 'a')).toEqual(['a', 'b', 'c']);
  });
  it('close picks the right neighbour, else the left, else nothing', () => {
    expect(close(['a', 'b', 'c'], 'b')).toEqual({ list: ['a', 'c'], show: 'c' });
    expect(close(['a', 'b', 'c'], 'c')).toEqual({ list: ['a', 'b'], show: 'b' });
    expect(close(['a'], 'a')).toEqual({ list: [], show: null });
    expect(close(['a', 'b'], 'x')).toEqual({ list: ['a', 'b'], show: null });
  });
  it('next wraps around, both ways', () => {
    expect(next(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(next(['a', 'b', 'c'], 'a', -1)).toBe('c');
    expect(next(['a', 'b', 'c'], 'a', 1)).toBe('b');
    expect(next(['a', 'b'], null, 1)).toBe('a');
    expect(next([], 'a', 1)).toBeNull();
  });
  it('nth: 1 to 8 by place, 9 is the last', () => {
    const l = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    expect(nth(l, 1)).toBe('a');
    expect(nth(l, 8)).toBe('h');
    expect(nth(l, 9)).toBe('j');
    expect(nth(['a', 'b'], 5)).toBeNull();
    expect(nth(['a', 'b'], 9)).toBe('b');
    expect(nth([], 9)).toBeNull();
  });
  it('prune drops ids that are gone', () => {
    expect(prune(['a', 'b', 'c'], ['c', 'a'])).toEqual(['a', 'c']);
  });
  it('reads back what was written, and survives junk', () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readTabs(s)).toEqual([]);
    writeTabs(s, ['a', 'b']);
    expect(readTabs(s)).toEqual(['a', 'b']);
    m.set('reins-tabs', '{oops');
    expect(readTabs(s)).toEqual([]);
    m.set('reins-tabs', '[1,"x"]');
    expect(readTabs(s)).toEqual(['x']);
  });
});
