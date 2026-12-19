import { useEffect, useRef } from 'react';

/** One app-wide key. An id may have several rows (its desktop form and its browser form). An Alt row matches on `code`, because Mac Option and AltGr layouts change `key`; a Ctrl row matches on `key`, as keys.ts does. */
export interface Shortcut { id: string; ctrl?: true; alt?: true; shift?: true; key?: string; code?: string; words: string }

export const SHORTCUTS: ReadonlyArray<Shortcut> = [
  { id: 'new-other', ctrl: true, key: 'o', words: 'New chat in another folder' },
  { id: 'bar', ctrl: true, key: 'k', words: 'Command bar' },
  { id: 'side', ctrl: true, key: 'b', words: 'Hide or show the side panel' },
  { id: 'new', ctrl: true, key: 't', words: 'New chat in this folder' },
  { id: 'new', alt: true, code: 'KeyT', words: 'New chat in this folder' },
  { id: 'tab-next', ctrl: true, key: 'tab', words: 'Next tab' },
  { id: 'tab-next', alt: true, code: 'BracketRight', words: 'Next tab' },
  { id: 'tab-prev', ctrl: true, shift: true, key: 'tab', words: 'Previous tab' },
  { id: 'tab-prev', alt: true, code: 'BracketLeft', words: 'Previous tab' },
  { id: 'focus-box', ctrl: true, key: 'l', words: 'Focus the message box' },
  { id: 'focus-box', alt: true, code: 'KeyL', words: 'Focus the message box' },
  { id: 'pane-next', ctrl: true, key: '\\', words: 'Next pane' },
  { id: 'pane-next', alt: true, code: 'Backslash', words: 'Next pane' },
  { id: 'help', key: '?', words: 'Keyboard shortcuts' },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n): Shortcut[] => [
    { id: `tab-${n}`, ctrl: true, key: String(n), words: n === 9 ? 'Last tab' : `Tab ${n}` },
    { id: `tab-${n}`, alt: true, code: `Digit${n}`, words: n === 9 ? 'Last tab' : `Tab ${n}` },
  ]),
];

type Keys = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

const hit = (e: Keys, r: Shortcut) =>
  (r.ctrl ? e.ctrlKey || e.metaKey : !e.ctrlKey && !e.metaKey) && !!r.alt === e.altKey && (!!r.shift === e.shiftKey || r.key === '?') && // `?` needs Shift on some layouts and not on others
  (r.code ? e.code === r.code : e.key.toLowerCase() === r.key);

/** The id of the first row the key matches. Pure; not `matchKey`, which is the canvas's. */
export const matchShortcut = (e: Keys, rows: ReadonlyArray<Shortcut> = SHORTCUTS): string | undefined => rows.find((r) => hit(e, r))?.id;

const CODES: Record<string, string> = { BracketRight: ']', BracketLeft: '[', Backslash: '\\' };
const label = (r: Shortcut) => [r.ctrl ? 'Ctrl' : '', r.alt ? 'Alt' : '', r.shift ? 'Shift' : '', r.code ? (CODES[r.code] ?? r.code.replace(/^(Key|Digit)/, '')) : r.key!.length > 1 ? r.key![0]!.toUpperCase() + r.key!.slice(1) : r.key!.toUpperCase()].filter(Boolean).join(' ');

/** The key as a hint: the Ctrl form in the desktop app, the Alt form in a browser when the id has one. */
export function hintOf(id: string, desktop: boolean, rows: ReadonlyArray<Shortcut> = SHORTCUTS): string {
  const mine = rows.filter((r) => r.id === id);
  const row = (desktop ? mine.find((r) => r.ctrl) : mine.find((r) => r.alt)) ?? mine[0];
  return row ? label(row) : '';
}

const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Runs `fn` on the key of `id`, anywhere in the window. Skips an event something else already handled, and handles the ones it acts on. Typing does not block it: Ctrl+K works in the box. `typing: false` is for a plain key like `?`: it waits while focus is in a field. */
// ponytail: one listener per hook; a single dispatcher if the count passes about 20.
export function useShortcut(id: string, fn: () => void, on = true, typing = true): void {
  const last = useRef(fn);
  last.current = fn;
  useEffect(() => {
    if (!on) return;
    const rows = SHORTCUTS.filter((r) => r.id === id);
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || matchShortcut(e, rows) !== id || (!typing && inField(e.target))) return;
      e.preventDefault();
      last.current();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [id, on, typing]);
}
