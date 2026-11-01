import { describe, expect, it } from 'vitest';
import { applyTheme, readTheme, THEME_KEY } from '../src/theme.js';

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
});
