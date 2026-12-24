import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { matchCommands, type Cmd } from './commandBar.js';
import { Icon } from './icons.js';

/** The text with the searched word marked. */
function Found({ text, word }: { text: string; word: string }) {
  const at = text.toLowerCase().indexOf(word.toLowerCase());
  return at < 0 ? <>{text}</> : <>{text.slice(0, at)}<mark>{text.slice(at, at + word.length)}</mark>{text.slice(at + word.length)}</>;
}

/** Ctrl+K: one box over the app. Arrows move, Enter does the line and closes, Escape closes and gives the focus back. */
export function CommandBox({ items, onClose, find, onDrag }: { items: Cmd[]; onClose: () => void; find?: (q: string) => Promise<Cmd[] | string>; onDrag?: (id: string, e: PointerEvent) => void }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const [hits, setHits] = useState<{ q: string; r: Cmd[] | string }>();   // the answer and the text it answers
  const from = useRef(document.activeElement);
  const list = useRef<HTMLUListElement>(null);
  const word = q.trim();
  const ask = find !== undefined && word.length >= 2;
  const mine = ask && hits?.q === word ? hits.r : undefined;   // an answer for older text is not shown
  const waiting = ask && mine === undefined;
  // 250 ms after the last key; a newer text makes the older answer stale (the cleanup drops it)
  useEffect(() => {
    if (!ask) return;
    let stale = false;
    const t = setTimeout(() => { find!(word).then((r) => { if (!stale) setHits({ q: word, r }); }, () => { if (!stale) setHits({ q: word, r: '' }); }); }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [word, ask]);
  const lines = Array.isArray(mine) ? mine : [];
  const found = [...matchCommands(q, items), ...lines];
  const cur = Math.min(at, found.length - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [cur, q]);
  const back = () => { onClose(); if (from.current instanceof HTMLElement) from.current.focus(); };
  // A press on a line that names a chat starts a drag into a pane; once it moves 6 px the box closes, so the drop reaches the panes.
  const press = (c: Cmd, e: PointerEvent) => {
    if (!c.chat || !onDrag || e.button !== 0) return;
    onDrag(c.chat, e);
    const off = () => { window.removeEventListener('pointermove', pm); window.removeEventListener('pointerup', off); window.removeEventListener('pointercancel', off); };
    const pm = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) >= 6) { off(); onClose(); } };
    window.addEventListener('pointermove', pm);
    window.addEventListener('pointerup', off);
    window.addEventListener('pointercancel', off);
  };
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
            placeholder="Search chats, playbooks, steps and actions" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} />
        </div>
        <ul id="cbar-list" role="listbox" aria-label="Commands" ref={list}>
          {found.map((c, i) => (
            <Fragment key={c.id}>
              {c === lines[0] && <li className="none" role="presentation">In chats</li>}
              <li id={`cbar-${i}`} role="option" aria-selected={i === cur} onPointerMove={() => setAt(i)} onPointerDown={(e) => press(c, e.nativeEvent)} onClick={() => { onClose(); c.run(); }} className={lines.includes(c) ? 'hit' : undefined}>
                <span>{lines.includes(c) ? <Found text={c.label} word={word} /> : c.label}</span><small>{c.hint ?? c.group}</small>
              </li>
            </Fragment>
          ))}
          {found.length === 0 && !waiting && !Array.isArray(mine) && !mine &&<li className="none" role="presentation">Nothing matches.</li>}
          {waiting && <li className="none" role="status">Searching the chats</li>}
          {typeof mine === 'string' && mine !== '' && <li className="none" role="status">{mine}</li>}
          {ask && Array.isArray(mine) && mine.length === 0 && <li className="none" role="status">No chat says that.</li>}
        </ul>
      </div>
    </div>
  );
}
