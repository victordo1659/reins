import type { MouseEvent } from 'react';
import { chatItems, useRowMenu, type MenuItem } from './ContextMenu.js';
import { Icon } from './icons.js';
import { useGone } from './link.js';
import { title, type Sess } from './state.js';
import './tabs.css';

/** The open chats as a strip of tabs. A tab is a place to switch to: the Chat below stays one, keyed by the selected id. */
export function ChatTabs({ list, sessions, selected, onSelect, onClose, onCloseOthers, name = 'Open chats', onDrag, more, covered }: {
  /** Changes or a file is over the chat in front: its question is not on screen. */
  covered?: boolean;
  list: string[]; sessions: Record<string, Sess>; selected: string | null; onSelect: (id: string) => void; onClose: (id: string) => void; onCloseOthers: (keep: string) => void;
  /** The tablist label. */
  name?: string;
  /** Called on a left-button press on a tab; the caller tracks the drag. */
  onDrag?: (id: string, e: PointerEvent) => void;
  /** Extra menu items, before Close tab. */
  more?: (id: string) => MenuItem[];
}) {
  const move = (e: React.KeyboardEvent, at: number) => {
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const id = list[(to + list.length) % list.length]!;
    onSelect(id);
    queueMicrotask(() => document.getElementById(`ctab-${id}`)?.focus());
  };
  const menu = useRowMenu();
  const gone = useGone();   // no server: nobody knows what a chat does
  const onMenu = (id: string, s: Sess) => (e: MouseEvent<HTMLElement>) => {
    const after = () => { const i = list.indexOf(id); const n = list[i + 1] ?? list[i - 1]; return n ? document.getElementById(`ctab-${n}`) : document.querySelector<HTMLElement>('.rail button[aria-label="New chat"]'); };
    menu.open(e, chatItems(s, [
      ...(more?.(id) ?? []),
      { label: 'Close tab', go: () => { const n = after(); onClose(id); queueMicrotask(() => n?.focus({ preventScroll: true })); } },
      { label: 'Close other tabs', go: () => onCloseOthers(id), disabled: list.length < 2 },
      '-',
    ], after));
  };
  return (
    <>
    {menu.node}
    <div role="tablist" aria-label={name} className="ctabs">
      {list.map((id, at) => {
        const s = sessions[id];
        if (!s) return null;
        const on = id === selected;
        const status = gone ? 'no answer' : s.status;
        const asksHere = on && !covered && status === 'waiting'; // the tab in front shows the question itself
        return (
          <div key={id} className={on ? 'ctab on' : 'ctab'} onContextMenu={onMenu(id, s)} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(id); } }} onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}>
            <button id={`ctab-${id}`} role="tab" type="button" aria-selected={on} tabIndex={on ? 0 : -1} title={asksHere ? title(s) : `${title(s)} (${status})`} onClick={() => onSelect(id)} onPointerDown={(e) => { if (e.button === 0) onDrag?.(id, e.nativeEvent); }} onKeyDown={(e) => move(e, at)}>
              <span className={asksHere || gone ? 'dot' : `dot ${status}`} aria-hidden="true" />
              <span className="ctitle">{title(s)}</span>
            </button>
            <button type="button" className="cclose" aria-label={`Close tab ${title(s)}`} tabIndex={-1} onClick={() => onClose(id)}><Icon name="x" /></button>
          </div>
        );
      })}
    </div>
    </>
  );
}
