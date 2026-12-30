import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { archiveChat, deleteChat, openChatWindow, pinChat, unarchiveChat } from './api.js';
import { CHAT_GONE, say } from './appEvents.js';
import { placeMenu, putInside, type Pt } from './surface.js';
import { title, type Sess } from './state.js';
import { clearUnsent } from './unsent.js';
import { at as pointer, page as page_, rect } from './zoom.js';

type Base = { label: string; danger?: boolean };
/** `run` acts at once. `confirm` swaps the menu's items for its words, a `yes` button and Keep (focused). */
export type MenuItem = (Base & { go: () => void; hint?: string; title?: string; disabled?: boolean }) | (Base & { confirm: { words: string; yes: string; go: () => void } }) | '-';

// `at` is in the view's coordinates (the page's, with `page`); the menu flips to stay inside. `onClose(true)` asks the caller to refocus the opener.
export function ContextMenu({ items, at, page, onClose }: { items: MenuItem[]; at: Pt; page?: boolean; onClose: (refocus: boolean) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [asking, ask] = useState<{ words: string; yes: string; go: () => void } | null>(null);
  const buttons = () => [...el.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  useLayoutEffect(() => {
    const m = el.current!;
    if (page) { const p = placeMenu(at, { w: m.offsetWidth, h: m.offsetHeight }, page_()); m.style.left = `${p.x}px`; m.style.top = `${p.y}px`; }
    else putInside(m, at);
    (asking ? buttons().at(-1) : buttons()[0])?.focus();   // a question starts on Keep
  }, [asking]);
  useEffect(() => {
    const away = (e: Event) => { if (!(e.target instanceof Node && el.current?.contains(e.target))) onClose(false); };
    const blur = () => onClose(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, true);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('wheel', away, true); window.removeEventListener('blur', blur); };
  }, []);

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation(); // the workspace's own keys (Escape clears the selection, Ctrl+Z undoes) must not run under an open menu
    const b = buttons(), i = b.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); onClose(true); }
    else if (e.key === 'Tab') onClose(true);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length]?.focus(); }
  };

  return (
    <div ref={el} className={page ? 'sx-menu fixed' : 'sx-menu'} role="menu" aria-label={asking ? asking.words : 'Actions'} style={{ left: at.x, top: at.y }} onKeyDown={key} onPointerMove={(e) => e.stopPropagation()}>
      {asking ? (
        <>
          <p className="words">{asking.words}</p>
          <button role="menuitem" className="danger" onClick={() => { asking.go(); onClose(true); }}>{asking.yes}</button>
          <button role="menuitem" onClick={() => onClose(true)}>Keep</button>
        </>
      ) : items.map((it, n) => it === '-'
        ? <hr key={n} role="separator" />
        : 'confirm' in it
          ? <button key={n} role="menuitem" className={it.danger ? 'danger' : undefined} onClick={() => ask(it.confirm)}><span>{it.label}</span></button>
          : <button key={n} role="menuitem" className={it.danger ? 'danger' : undefined} disabled={it.disabled} title={it.title} onClick={() => { it.go(); onClose(true); }}><span>{it.label}</span>{it.hint && <kbd aria-hidden>{it.hint}</kbd>}</button>)}
    </div>
  );
}

/** A page menu for a row: `open` is the row's `onContextMenu`; `node` goes once in the list's render. From the keyboard the event's point is 0,0, so it sits at the row's bottom left. */
export function useRowMenu(): { open: (e: MouseEvent<HTMLElement>, items: MenuItem[]) => void; node: ReactNode } {
  const [m, set] = useState<{ items: MenuItem[]; at: Pt; opener: HTMLElement } | null>(null);
  const open = (e: MouseEvent<HTMLElement>, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    const row = e.currentTarget, r = rect(row);
    set({ items, at: e.button === 2 && (e.clientX || e.clientY) ? pointer(e) : { x: r.left, y: r.bottom }, opener: row.querySelector<HTMLElement>('button, [role="tab"]') ?? row });
  };
  const node = m && <ContextMenu page items={m.items} at={m.at} onClose={(back) => { set(null); if (back && m.opener.isConnected) m.opener.focus({ preventScroll: true }); }} />;
  return { open, node };
}

const changed = (id: string) => window.dispatchEvent(new CustomEvent<string>(CHAT_GONE, { detail: id }));
const fail = (e: unknown) => say(e instanceof Error ? e.message : String(e));

/** Archive stops the chat's engine and moves it under Archived. The toast's Undo brings it back. CHAT_GONE tells the app to read the chat again. The one copy: the title bar, the command bar and both lists use it. `done` runs once it is archived (the caller's focus move). */
export function archiveWithUndo(id: string, done?: () => void) {
  const run = () => { unarchiveChat(id).then(() => changed(id)).catch(fail); };
  archiveChat(id).then(() => { changed(id); done?.(); say('Chat archived.', { calm: true, action: { label: 'Undo', run } }); }).catch(fail);
}

/** Pin or unpin: the chat's menu and the command bar. */
export const togglePin = (s: Sess) => { pinChat(s.id, !s.pinned).catch(fail); };

/** The chat items both lists share: `first` (Rename, Close tab...), Open in new window and Pin or Unpin (not for an archived chat), Archive or Unarchive, then Delete… asking first. `after` is where the focus goes once the chat is gone, read when Archive or Delete is pressed. */
export function chatItems(s: Sess, first: MenuItem[], after: () => HTMLElement | null | undefined): MenuItem[] {
  const focus = (el: HTMLElement | null | undefined) => () => el?.focus({ preventScroll: true });
  const undo = () => { unarchiveChat(s.id).then(() => changed(s.id)).catch(fail); };
  const archive = () => archiveWithUndo(s.id, focus(after()));
  const remove = () => { const next = after(); deleteChat(s.id).then((r) => { clearUnsent(s.id); changed(s.id); focus(next)(); if (r.left?.length) say(`The chat is gone from Reins, but its text is still on disk. Remove by hand: ${r.left.join(', ')}`); }).catch(fail); };
  return [
    ...first,
    ...(s.archived ? [] : [{ label: 'Open in new window', go: () => openChatWindow(s.id) }, { label: s.pinned ? 'Unpin' : 'Pin', go: () => togglePin(s) }]),
    s.archived ? { label: 'Unarchive', go: undo } : { label: 'Archive', go: archive },
    '-',
    { label: 'Delete…', danger: true, confirm: { words: `Delete "${title(s)}"? Its messages are removed for good.`, yes: 'Delete', go: remove } },
  ];
}