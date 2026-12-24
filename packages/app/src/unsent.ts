// What waits in a chat's box, kept in localStorage so a switch, a reload or a restart does not lose it: the text under the chat's id,
// the rest (files, chips, template) as JSON under `box:<id>`. The bytes of a file are in the server's store already; only its ref is kept.
import type { Media } from '@reins/core';
import type { Chip } from './palette.js';

const KEY = 'reins-unsent:';
const BOX = 'box:';
const WAIT = 300;
const pending = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>();

const put = (id: string, text: string) => {
  try { if (text) localStorage.setItem(KEY + id, text); else localStorage.removeItem(KEY + id); } catch { /* storage is off: nothing is kept */ }
};

export const readUnsent = (id: string): string => {
  const p = pending.get(id);
  if (p) return p.text;
  try { return localStorage.getItem(KEY + id) ?? ''; } catch { return ''; }
};

/** Saves after 300 ms of quiet. Empty text removes the key. */
export const writeUnsent = (id: string, text: string): void => {
  clearTimeout(pending.get(id)?.timer);
  pending.set(id, { text, timer: setTimeout(() => flushUnsent(id), WAIT) });
};

/** Writes a pending save now (Composer unmount, `pagehide`). */
export const flushUnsent = (id: string): void => {
  const p = pending.get(id);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(id);
  put(id, p.text);
};

export const clearUnsent = (id: string): void => {
  clearTimeout(pending.get(id)?.timer);
  pending.delete(id);
  put(id, '');
};

/** W59: calls `f` when another window changes this chat's text (empty once it is removed), with the text before. Returns the function that stops it. */
export const onUnsent = (id: string, f: (text: string, old: string) => void): (() => void) => {
  const on = (e: StorageEvent) => { if (e.key === KEY + id) f(e.newValue ?? '', e.oldValue ?? ''); };
  window.addEventListener('storage', on);
  return () => window.removeEventListener('storage', on);
};

/** Whether the box takes another window's text: never during an edit; else when this window has no focus, or the box still holds the text
 *  from before (a window that was just left saves late, after this one has the focus). */
export const takesUnsent = (o: { box: string; old: string; focused: boolean; editing: boolean }): boolean => !o.editing && (o.box === o.old || !o.focused);

/** The files, chips and template that wait beside the text. */
export interface Extras { chips: Chip[]; media: Media[]; template?: { id: string; label: string } | undefined }
/** The name `writeUnsent`, `flushUnsent`, `clearUnsent` and `onUnsent` know a chat's extras by. */
export const boxKey = (id: string): string => BOX + id;
/** '' when nothing waits. */
export const packBox = (b: Extras): string => (b.chips.length || b.media.length || b.template ? JSON.stringify({ chips: b.chips, media: b.media, ...(b.template ? { template: b.template } : {}) }) : '');
/** Anything that is not what `packBox` wrote reads as empty. */
export const unpackBox = (s: string): Extras => {
  try {
    const o = JSON.parse(s || '{}') as Partial<Extras>;
    const t = o.template;
    return {
      chips: (Array.isArray(o.chips) ? o.chips : []).filter((c) => typeof c?.name === 'string' && (c.kind === 'tags' || c.kind === 'skills')),
      media: (Array.isArray(o.media) ? o.media : []).filter((m) => typeof m?.sha === 'string' && typeof m.name === 'string' && typeof m.mime === 'string' && typeof m.size === 'number' && typeof m.tokens === 'number'),
      ...(typeof t?.id === 'string' && typeof t.label === 'string' ? { template: t } : {}),
    };
  } catch { return { chips: [], media: [] }; }
};
export const readBox = (id: string): Extras => unpackBox(readUnsent(boxKey(id)));
export const writeBox = (id: string, b: Extras): void => { const s = packBox(b); if (s) writeUnsent(boxKey(id), s); else clearUnsent(boxKey(id)); };

/** Drops what chats that are no longer in the state had waiting. */
export const pruneUnsent = (ids: readonly string[]): void => {
  try {
    const keep = new Set(ids.flatMap((id) => [id, boxKey(id)]));
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(KEY) && !keep.has(k.slice(KEY.length))) gone.push(k);
    }
    for (const k of gone) localStorage.removeItem(k);
  } catch { /* storage is off */ }
};

// `blur` too: the person may go straight on in another window.
if (typeof window !== 'undefined') for (const ev of ['pagehide', 'blur']) window.addEventListener(ev, () => { for (const id of [...pending.keys()]) flushUnsent(id); });
