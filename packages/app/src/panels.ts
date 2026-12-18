import { useSyncExternalStore } from 'react';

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

// Applied the moment this module is first imported, before React draws, so a hidden panel is never drawn first.
try {
  const now = readPanels();
  for (const n of NAMES) mark(n, now[n], document.documentElement);
} catch { /* no document or storage: nothing to apply */ }
