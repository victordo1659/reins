import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { chatItems, useRowMenu } from './ContextMenu.js';
import { Icon } from './icons.js';
import { title, type Sess } from './state.js';
import './tabs.css';

/** The open chats as a strip of tabs. A tab is a place to switch to: the Chat below stays one, keyed by the selected id. */
export function ChatTabs({ list, sessions, selected, onSelect, onClose }: {
  list: string[]; sessions: Record<string, Sess>; selected: string | null; onSelect: (id: string) => void; onClose: (id: string) => void;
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
  // "Close other tabs": App's close reads the tabs of its own render, so one tab is closed per render, after the kept one is shown.
  const [kick, setKick] = useState(0);
  const others = useRef<{ keep: string; ids: string[] } | null>(null);
  useEffect(() => {
    const o = others.current;
    if (!o) return;
    const id = o.ids.shift();
    if (id === undefined || selected !== o.keep) { others.current = null; return; }
    if (list.includes(id)) onClose(id);
    else setKick((n) => n + 1);
  }, [list, selected, kick]);
  const onMenu = (id: string, s: Sess) => (e: MouseEvent<HTMLElement>) => {
    const after = () => { const i = list.indexOf(id); const n = list[i + 1] ?? list[i - 1]; return n ? document.getElementById(`ctab-${n}`) : document.querySelector<HTMLElement>('.rail button[aria-label="New chat"]'); };
    menu.open(e, chatItems(s, [
      { label: 'Close tab', go: () => onClose(id) },
      { label: 'Close other tabs', go: () => { others.current = { keep: id, ids: list.filter((x) => x !== id) }; if (id !== selected) onSelect(id); setKick((n) => n + 1); }, disabled: list.length < 2 },
      '-',
    ], after));
  };
  return (
    <>
    {menu.node}
    <div role="tablist" aria-label="Open chats" className="ctabs">
      {list.map((id, at) => {
        const s = sessions[id];
        if (!s) return null;
        const on = id === selected;
        return (
          <div key={id} className={on ? 'ctab on' : 'ctab'} onContextMenu={onMenu(id, s)} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(id); } }} onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}>
            <button id={`ctab-${id}`} role="tab" type="button" aria-selected={on} tabIndex={on ? 0 : -1} title={`${title(s)} (${s.status})`} onClick={() => onSelect(id)} onKeyDown={(e) => move(e, at)}>
              <span className={`dot ${s.status}`} aria-hidden="true" />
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
