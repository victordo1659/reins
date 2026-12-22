import { useSyncExternalStore } from 'react';
import { say } from './appEvents.js';

/** Two panels fold away: the side panel (Chats, the playbook list, Settings sections) and the Playbook's inspector. Open is the default. */
export type PanelName = 'side' | 'inspector';
export const PANELS_KEY = 'reins-panels';
const NAMES: ReadonlyArray<PanelName> = ['side', 'inspector'];

type Root = { dataset: Record<string, string | undefined> };

/** What is stored: `{ "side": false }` means the side panel is hidden. Anything unreadable means open. */
export function readPanels(storage: Pick<Storage, 'getItem'> = localStorage): Record<PanelName, boolean> {
  let saved: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(storage.getItem(PANELS_KEY) ?? '{}');
    if (v && typeof v === 'object') saved = v as Record<string, unknown>;
  } catch { /* nothing stored, or storage is off: both open */ }
  return { side: saved.side !== false, inspector: saved.inspector !== false };
}

const mark = (name: PanelName, open: boolean, root: Root) => {
  if (open) delete root.dataset[name]; else root.dataset[name] = 'hidden';
};

const listeners = new Set<() => void>();

export function setPanel(name: PanelName, open: boolean, root: Root = document.documentElement, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): void {
  mark(name, open, root);
  try { storage.setItem(PANELS_KEY, JSON.stringify({ ...readPanels(storage), [name]: open })); } catch { /* it just is not remembered */ }
  listeners.forEach((f) => f());
}

/** [open, toggle]. The page itself reads the attribute in CSS; this is for the buttons. */
export function usePanel(name: PanelName): [boolean, () => void] {
  const open = useSyncExternalStore(
    (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
    () => document.documentElement.dataset[name] !== 'hidden',
    () => true,
  );
  return [open, () => setPanel(name, !open)];
}

/** Widths a person dragged: `{ "side": 300, "insp": 380 }`. A missing name means the default from tokens.css. */
export type SizeName = 'side' | 'insp';
export const SIZES_KEY = 'reins-sizes';
export const SIZE: Record<SizeName, { min: number; max: number; def: number; prop: string }> = {
  side: { min: 160, max: 480, def: 272, prop: '--w-side' },
  insp: { min: 240, max: 560, def: 300, prop: '--w-pb' },
};
type SizeRoot = Root & { style: { setProperty: (k: string, v: string) => void } };
const clampSize = (n: SizeName, v: number) => Math.min(SIZE[n].max, Math.max(SIZE[n].min, Math.round(v)));

export function readSizes(storage: Pick<Storage, 'getItem'> = localStorage): Partial<Record<SizeName, number>> {
  const out: Partial<Record<SizeName, number>> = {};
  try {
    const v: unknown = JSON.parse(storage.getItem(SIZES_KEY) ?? '{}');
    if (v && typeof v === 'object') for (const n of Object.keys(SIZE) as SizeName[]) {
      const x = (v as Record<string, unknown>)[n];
      if (typeof x === 'number' && Number.isFinite(x)) out[n] = clampSize(n, x);
    }
  } catch { /* nothing stored, or storage is off: the defaults */ }
  return out;
}

const apply = (n: SizeName, v: number, root: SizeRoot) => {
  root.style.setProperty(SIZE[n].prop, `${v}px`);
  if (n === 'side') root.dataset.sideW = String(v);
};

let said = false;
/** Clamps, applies and remembers a width. Returns the width in use. A write error is told once. */
export function setSize(n: SizeName, v: number, root: SizeRoot = document.documentElement, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): number {
  const w = clampSize(n, v);
  apply(n, w, root);
  try { storage.setItem(SIZES_KEY, JSON.stringify({ ...readSizes(storage), [n]: w })); } catch (e) {
    if (!said) { said = true; say(`Could not remember the panel width: ${(e as Error).message}`); }
  }
  return w;
}

// Applied the moment this module is first imported, before React draws, so a hidden panel is never drawn first.
try {
  const now = readPanels();
  for (const n of NAMES) mark(n, now[n], document.documentElement);
} catch { /* no document or storage: nothing to apply */ }
try {
  const sizes = readSizes();
  for (const n of Object.keys(sizes) as SizeName[]) apply(n, sizes[n]!, document.documentElement);
} catch { /* no document or storage: nothing to apply */ }
