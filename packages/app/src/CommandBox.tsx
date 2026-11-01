import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { matchCommands, type Cmd } from './commandBar.js';
import { Icon } from './icons.js';

/** Ctrl+K: one box over the app. Arrows move, Enter does the line and closes, Escape closes and gives the focus back. */
export function CommandBox({ items, onClose }: { items: Cmd[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const from = useRef(document.activeElement);
  const list = useRef<HTMLUListElement>(null);
  const found = matchCommands(q, items);
  const cur = Math.min(at, found.length - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [cur, q]);
  const back = () => { onClose(); if (from.current instanceof HTMLElement) from.current.focus(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) setAt((cur + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length); }
    else if (e.key === 'Enter') { e.preventDefault(); const c = found[cur]; if (c) { onClose(); c.run(); } }
    else if (e.key === 'Tab') e.preventDefault();
  };
  return (
    <div className="cbar-back" onPointerDown={(e) => { if (e.target === e.currentTarget) back(); }}>
      <div className="cbar" role="dialog" aria-modal="true" aria-label="Command bar" onKeyDown={key}>
        <div className="q"><Icon name="search" />
          <input autoFocus role="combobox" aria-label="Search" aria-expanded="true" aria-controls="cbar-list" aria-activedescendant={found[cur] ? `cbar-${cur}` : undefined} aria-autocomplete="list"
            placeholder="Search sessions, playbooks, steps and actions" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} />
        </div>
        <ul id="cbar-list" role="listbox" aria-label="Commands" ref={list}>
          {found.map((c, i) => (
            <li key={c.id} id={`cbar-${i}`} role="option" aria-selected={i === cur} onPointerMove={() => setAt(i)} onClick={() => { onClose(); c.run(); }}>
              <span>{c.label}</span><small>{c.hint ?? c.group}</small>
            </li>
          ))}
          {found.length === 0 && <li className="none" role="presentation">Nothing matches.</li>}
        </ul>
      </div>
    </div>
  );
}
