/** What shows. */
export type Theme = 'dark' | 'light';
/** What the person picked: `system` is "Same as Windows". */
export type ThemeChoice = Theme | 'system';
export const THEME_KEY = 'reins-theme';
/** The window event of every applied theme; its detail is what shows now. */
export const THEME_EVENT = 'reins-theme';
export const SIZES = { small: 0.9, normal: 1, big: 1.15 } as const;
export type TextSize = keyof typeof SIZES;
export const SIZE_KEY = 'reins-size';

type Read = Pick<Storage, 'getItem'>;
type Write = Pick<Storage, 'setItem'>;
type Root = { dataset: Record<string, string | undefined> };
type Media = { matches: boolean; addEventListener: (type: 'change', listener: () => void) => void };
const LIGHT = '(prefers-color-scheme: light)';
const systemLight = () => typeof matchMedia === 'function' && matchMedia(LIGHT).matches;

export function readTheme(storage: Read): ThemeChoice {
  try { const v = storage.getItem(THEME_KEY); return v === 'light' || v === 'system' ? v : 'dark'; } catch { return 'dark'; }
}

export const shownTheme = (c: ThemeChoice, light = systemLight()): Theme => (c !== 'system' ? c : light ? 'light' : 'dark');

export function applyTheme(c: ThemeChoice, root: Root = document.documentElement, storage: Write = localStorage, light = systemLight()) {
  const shown = shownTheme(c, light);
  root.dataset.theme = shown;
  try { storage.setItem(THEME_KEY, c); } catch { /* the choice just is not remembered */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: shown }));
}

/** Follows the system's change while the saved choice is `system`. */
export function followSystem(media: Media = matchMedia(LIGHT), storage: Read & Write = localStorage, root: Root = document.documentElement) {
  media.addEventListener('change', () => { if (readTheme(storage) === 'system') applyTheme('system', root, storage, media.matches); });
}

export function readSize(storage: Read): TextSize {
  try { const v = storage.getItem(SIZE_KEY); return v === 'small' || v === 'big' ? v : 'normal'; } catch { return 'normal'; }
}

/** The size is a zoom on the root (tokens.css); zoom.ts reads it back for places measured in window pixels. */
export function applySize(size: TextSize, style: Pick<CSSStyleDeclaration, 'setProperty'> = document.documentElement.style, storage: Write = localStorage) {
  style.setProperty('--zoom', String(SIZES[size]));
  try { storage.setItem(SIZE_KEY, size); } catch { /* the choice just is not remembered */ }
}
