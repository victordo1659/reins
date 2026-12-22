// Unsent text per chat, kept in localStorage so a switch, a reload or a restart does not lose it.
// ponytail: text only; chips, media and a template are not kept.

const KEY = 'reins-unsent:';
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

/** Drops the text of chats that are no longer in the state. */
export const pruneUnsent = (ids: readonly string[]): void => {
  try {
    const keep = new Set(ids);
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
