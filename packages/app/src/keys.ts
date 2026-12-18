export type ActName = 'delete' | 'select' | 'moveUp' | 'moveDown' | 'undo' | 'redo' | 'escape' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'fit' | 'duplicate' | 'menu' | 'park' | 'editInText' | 'showInChat' | 'deleteLink' | 'focusPrev' | 'focusNext' | 'pan' | 'addCheck';
// 'positioned' is a free or loose block (it answers the block keys too); 'view' is the viewport itself
export type On = 'block' | 'positioned' | 'link' | 'view' | 'any';
type Row = { key: string; ctrl?: true; shift?: true; alt?: true; on: On; act: ActName };

export const isTyping = (tag: string) => tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

// ponytail: Fit is Shift+1, which reports key "!" on a US layout only
export const KEYS: ReadonlyArray<Row> = [
  { key: 'Delete', on: 'block', act: 'delete' },
  { key: 'Backspace', on: 'block', act: 'delete' },
  { key: 'Delete', on: 'view', act: 'delete' },
  { key: 'Backspace', on: 'view', act: 'delete' },
  { key: 'Delete', on: 'link', act: 'deleteLink' },
  { key: 'Backspace', on: 'link', act: 'deleteLink' },
  { key: 'Enter', on: 'link', act: 'select' },
  { key: ' ', on: 'link', act: 'select' },
  { key: 'Enter', on: 'block', act: 'select' },
  { key: ' ', on: 'block', act: 'select' },
  { key: 'ArrowUp', alt: true, on: 'block', act: 'moveUp' },
  { key: 'ArrowDown', alt: true, on: 'block', act: 'moveDown' },
  { key: 'c', alt: true, on: 'block', act: 'addCheck' },
  { key: 'ArrowUp', on: 'block', act: 'focusPrev' },
  { key: 'ArrowDown', on: 'block', act: 'focusNext' },
  ...['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((key): Row => ({ key, on: 'view', act: 'pan' })),
  { key: 'z', ctrl: true, on: 'any', act: 'undo' },
  { key: 'z', ctrl: true, shift: true, on: 'any', act: 'redo' },
  { key: 'y', ctrl: true, on: 'any', act: 'redo' },
  { key: 'd', ctrl: true, on: 'any', act: 'duplicate' },
  { key: 'Escape', on: 'any', act: 'escape' },
  { key: 'ContextMenu', on: 'any', act: 'menu' },
  { key: 'F10', shift: true, on: 'any', act: 'menu' },
  { key: '=', ctrl: true, on: 'any', act: 'zoomIn' },
  { key: '+', ctrl: true, shift: true, on: 'any', act: 'zoomIn' },
  { key: '-', ctrl: true, on: 'any', act: 'zoomOut' },
  { key: '0', ctrl: true, on: 'any', act: 'zoomReset' },
  { key: '!', shift: true, on: 'any', act: 'fit' },
];

// `ctrl` is Ctrl or Cmd. A row on 'any' applies everywhere; a 'positioned' block falls back to the 'block' rows.
export function matchKey(e: { key: string; ctrl: boolean; shift: boolean; alt: boolean }, on: On): ActName | undefined {
  const find = (at: On) => KEYS.find((r) => (r.on === 'any' || r.on === at) && r.key.toLowerCase() === e.key.toLowerCase()
    && !!r.ctrl === e.ctrl && !!r.shift === e.shift && !!r.alt === e.alt)?.act;
  return find(on) ?? (on === 'positioned' ? find('block') : undefined);
}

const NAMES: Record<string, string> = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', '!': '1', ' ': 'Space' };
/** The keys of an act as words, from the same rows the keys use ("Ctrl Shift Z, Ctrl Y"). The Keyboard shortcuts dialog reads them. */
export const keyWords = (act: ActName): string => [...new Set(KEYS.filter((r) => r.act === act).map((r) => [r.ctrl && 'Ctrl', r.shift && 'Shift', r.alt && 'Alt', NAMES[r.key] ?? (r.key.length === 1 ? r.key.toUpperCase() : r.key)].filter(Boolean).join(' ')))].join(', ');
