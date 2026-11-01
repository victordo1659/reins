export type Theme = 'dark' | 'light';
export const THEME_KEY = 'reins-theme';

export function readTheme(storage: Pick<Storage, 'getItem'>): Theme {
  try { return storage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}

export function applyTheme(t: Theme, root: { dataset: Record<string, string | undefined> } = document.documentElement, storage: Pick<Storage, 'setItem'> = localStorage) {
  root.dataset.theme = t;
  try { storage.setItem(THEME_KEY, t); } catch { /* the choice just is not remembered */ }
}
