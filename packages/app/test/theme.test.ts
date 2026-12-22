import { describe, expect, it } from 'vitest';
import { applySize, applyTheme, followSystem, readSize, readTheme, SIZE_KEY, THEME_KEY } from '../src/theme.js';

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('theme', () => {
  it('reads the saved choice', () => {
    expect(readTheme(store({ [THEME_KEY]: 'light' }))).toBe('light');
    expect(readTheme(store({ [THEME_KEY]: 'dark' }))).toBe('dark');
  });
  it('is dark when nothing is saved, or the value is junk', () => {
    expect(THEME_KEY).toBe('reins-theme');
    expect(readTheme(store())).toBe('dark');
    expect(readTheme(store({ [THEME_KEY]: 'sepia' }))).toBe('dark');
  });
  it('is dark when storage throws', () => {
    expect(readTheme({ getItem: () => { throw new Error('denied'); } })).toBe('dark');
  });
  it('applies the theme to the root and remembers it', () => {
    const root = { dataset: {} as Record<string, string> }, s = store();
    applyTheme('light', root, s);
    expect(root.dataset.theme).toBe('light');
    expect(s.m.get(THEME_KEY)).toBe('light');
  });
  it('still applies when storage refuses the write', () => {
    const root = { dataset: {} as Record<string, string> };
    applyTheme('dark', root, { setItem: () => { throw new Error('full'); } });
    expect(root.dataset.theme).toBe('dark');
  });
  it('reads "same as Windows"', () => {
    expect(readTheme(store({ [THEME_KEY]: 'system' }))).toBe('system');
  });
  it('follows the system while the choice is "system", and a fixed choice leaves it', () => {
    const root = { dataset: {} as Record<string, string> }, s = store();
    let change = () => {};
    const media = { matches: false, addEventListener: (_: 'change', f: () => void) => { change = f; } };
    followSystem(media, s, root);
    applyTheme('system', root, s, true);
    expect([root.dataset.theme, s.m.get(THEME_KEY)]).toEqual(['light', 'system']);
    change();   // Windows went dark
    expect([root.dataset.theme, s.m.get(THEME_KEY)]).toEqual(['dark', 'system']);
    applyTheme('light', root, s, false);   // the sun and moon button
    change();
    expect([root.dataset.theme, s.m.get(THEME_KEY)]).toEqual(['light', 'light']);
  });
});

describe('text size', () => {
  it('is Normal when nothing is saved, the value is junk or storage throws', () => {
    expect(readSize(store())).toBe('normal');
    expect(readSize(store({ [SIZE_KEY]: 'huge' }))).toBe('normal');
    expect(readSize({ getItem: () => { throw new Error('denied'); } })).toBe('normal');
  });
  it('sets the zoom on the root and remembers the choice', () => {
    const s = store(), set: string[][] = [];
    const style = { setProperty: (k: string, v: string) => void set.push([k, v]) };
    for (const size of ['small', 'big', 'normal'] as const) applySize(size, style, s);
    expect(set).toEqual([['--zoom', '0.9'], ['--zoom', '1.15'], ['--zoom', '1']]);
    expect(readSize(s)).toBe('normal');
  });
});
