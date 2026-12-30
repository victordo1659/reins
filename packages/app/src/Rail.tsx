import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { chatItems, useRowMenu } from './ContextMenu.js';
import type { Recent } from './FrontDoor.js';
import { Face } from './Face.js';
import { Icon } from './icons.js';
import { useGone } from './link.js';
import { groupedIds, type ParallelView } from './parallel.js';
import { isOpen, readFolds, toggled, writeFolds, type Folds } from './railFold.js';
import { railGroups, title, type Sess, type State } from './state.js';

const ago = (ts: number) => {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};

/** A chat a scheduled job made (its title starts `Scheduled: `): the Chats list folds these into one closed group per folder. */
export const isScheduled = (s: Sess): boolean => title(s).startsWith('Scheduled: ');

function RenameForm({ s, onRename, onDone }: { s: Sess; onRename: (t: string) => void; onDone: (byKey: boolean) => void }) {
  const [draft, setDraft] = useState(title(s));
  const [first] = useState(draft);
  // Enter and a click away save, Escape drops. Once: taking the box off the page can blur it again.
  const ended = useRef(false);
  const end = (how: 'enter' | 'away' | 'escape') => {
    if (ended.current) return;
    ended.current = true;
    const name = draft.trim();
    if (name && (how === 'enter' || (how === 'away' && name !== first))) onRename(name);
    onDone(how !== 'away');
  };
  const box = useRef<HTMLInputElement>(null);
  // a box in a closed fold (Scheduled, Archived) cannot be seen or take the focus: the fold opens first
  useLayoutEffect(() => { const fold = box.current?.closest('details'); if (fold && !fold.open) { fold.open = true; box.current!.focus(); } }, []);
  return (
    <form className="rename" onSubmit={(e) => { e.preventDefault(); end('enter'); }}>
      <input ref={box} aria-label="Chat title" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => end('away')} onKeyDown={(e) => e.key === 'Escape' && end('escape')} />
    </form>
  );
}

function Item({ s, selected, badge, renaming, onSelect, onRename, onRenaming, onMenu, onDrag, lost }: { lost: { current: string | undefined }; onDrag?: (id: string, e: PointerEvent) => void; s: Sess; selected: boolean; badge: boolean; renaming: boolean; onSelect: () => void; onRename: (t: string) => void; onRenaming: (on: boolean) => void; onMenu: (e: MouseEvent<HTMLElement>) => void }) {
  // Pin and Unpin move the row to another list, which makes it again: the focus goes with it. The old row's cleanup runs first.
  const row = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (lost.current === s.id) {
      lost.current = undefined;
      if (document.activeElement === document.body) row.current?.focus({ preventScroll: true });
    }
    const el = row.current;
    return () => { if (el && document.activeElement === el) lost.current = s.id; };
  }, []);
  // a rename ended by Enter or Escape gives the keyboard back to the row
  const refocus = useRef(false);
  useLayoutEffect(() => { if (!renaming && refocus.current) { refocus.current = false; row.current?.focus({ preventScroll: true }); } }, [renaming]);
  const gone = useGone() && (s.status === 'running' || s.status === 'waiting');   // no server: nobody knows what it does
  const [tone, state] = gone ? ['', 'No answer'] : s.status === 'waiting' ? ['need', 'Needs you'] : s.status === 'running' ? ['run', 'Working'] : ['', ago(s.lastTs)];
  return (
    <li className={s.status === 'closed' || s.missing ? 'dim' : ''} title={s.missing} onContextMenu={onMenu}>
      {renaming ? <RenameForm s={s} onRename={onRename} onDone={(byKey) => { refocus.current = byKey; onRenaming(false); }} /> : (
        <button ref={row} className="item" aria-current={selected ? 'true' : undefined} onClick={onSelect} onPointerDown={(e) => { if (e.button === 0 && !s.archived) onDrag?.(s.id, e.nativeEvent); }} onDoubleClick={() => onRenaming(true)}>
          <Face id={s.id} dot={gone ? 'dot idle' : `dot ${s.status}`} label={gone ? 'no answer' : s.status} />
          <span className="ititle">{title(s)}</span>
          {badge && <span className="badge">{s.open.length || 1}</span>}
          {Object.keys(s.bg ?? {}).length > 0 && <span className="bgmark" title="Background work running">{Object.keys(s.bg!).length} bg</span>}
          <span className={tone ? `ago ${tone}` : 'ago'}>{state}</span>
        </button>
      )}
    </li>
  );
}

export function Rail({ state, selected, onSelect, onNew, onPlus, onSearch, onRename, renaming = null, onRenaming = () => {}, pathBox, parallel = [], recent = [], onDrag, onStartPage, plain, onPlain }: {
  /** The folder of chats without a project, and a new chat there. */
  plain?: string; onPlain?: () => void;
  /** The front door, from the menu beside New chat. */
  onStartPage?: () => void;
  /** Called on a left-button press on a chat; the caller tracks the drag into a pane. */
  onDrag?: (id: string, e: PointerEvent) => void;
  state: State; selected: string | null; onSelect: (id: string) => void; onNew: () => void; onPlus: (cwd: string) => void; onSearch?: () => void;
  onRename: (id: string, title: string) => void; renaming?: string | null; onRenaming?: (id: string | null) => void; pathBox: ReactNode;
  parallel?: ParallelView[]; recent?: Recent[];
}) {
  const grouped = groupedIds(parallel);
  if (renaming !== null) grouped.delete(renaming);   // a run's task chat is not in this list; its title box has to be
  const { pinned, groups, archived } = railGroups(state, grouped);
  // the chats without a project have a fixed place, first: by last use they moved around, and at the end of a long list nobody finds them
  groups.sort((a, b) => Number(b.cwd === plain) - Number(a.cwd === plain));
  // a scheduled chat that waits for you is not tucked into the closed fold
  const folded = (s: Sess) => isScheduled(s) && s.status !== 'waiting';
  const [folds, setFolds] = useState(readFolds);
  const fold = (f: Folds) => { setFolds(f); writeFolds(f); };
  // a closed folder still shows what you need now: the open chat, one that works, one that waits for you
  const stays = (s: Sess) => s.id === selected || s.id === renaming || s.status === 'waiting' || s.status === 'running';
  const menu = useRowMenu();
  const foldMenu = (e: MouseEvent<HTMLElement>) => menu.open(e, [{ label: 'Open all folders', go: () => fold({ all: true, not: [] }) }, { label: 'Close all folders', go: () => fold({ all: false, not: [] }) }]);
  const lost = useRef<string | undefined>(undefined);   // the chat whose row had the focus when it was taken out
  // Right-click, Shift+F10 or the menu key on a row. After a delete the focus goes to the next visible row, else the one before, else New chat.
  const onMenu = (s: Sess) => (e: MouseEvent<HTMLElement>) => {
    const nav = e.currentTarget.closest('nav')!, mine = e.currentTarget.querySelector('.item');
    const after = () => { const rows = [...nav.querySelectorAll<HTMLElement>('.item')].filter((b) => b.offsetParent), i = rows.findIndex((b) => b === mine); return rows[i + 1] ?? rows[i - 1] ?? nav.querySelector<HTMLElement>('button[aria-label="New chat"]'); };
    menu.open(e, chatItems(s, [{ label: 'Rename', go: () => onRenaming(s.id) }], after));
  };
  const item = (s: Sess) => <Item key={s.id} lost={lost} s={s} selected={s.id === selected} badge={s.status === 'waiting' && s.open.length > 1} renaming={renaming === s.id} onSelect={() => onSelect(s.id)} onRename={(t) => onRename(s.id, t)} onRenaming={(on) => onRenaming(on ? s.id : null)} onMenu={onMenu(s)} {...(onDrag ? { onDrag } : {})} />;
  return (
    <nav className="rail" aria-label="Chats">
      {menu.node}
      <div className="railhead">
        <div className="sidehead"><button className="newchat" aria-label="New chat" title="New chat (Ctrl+O)" onClick={onNew}><Icon name="plus" /><span>New chat</span></button><button className="ibtn" aria-label="Recent folders" aria-haspopup="menu" title="Recent folders" onClick={(e) => menu.open(e, [...recent.map((r) => ({ label: r.name, hint: r.words, title: r.cwd, go: () => onPlus(r.cwd) })), ...(recent.length ? ['-' as const] : []), ...(onPlain ? [{ label: 'Chat without a project', go: onPlain }] : []), { label: 'Choose another folder', hint: 'Ctrl+O', go: onNew }, ...(onStartPage ? [{ label: 'Start page', go: onStartPage }] : [])])}><Icon name="down" /></button></div>
        {onPlain && <div className="sidehead"><button className="newchat" title="Start a chat now, without a project folder" onClick={onPlain}><Icon name="chat" /><span>Quick chat</span></button></div>}
        {onSearch && <button className="search" onClick={onSearch}><Icon name="search" /><span>Search</span><kbd>Ctrl K</kbd></button>}
      </div>
      {pathBox}
      {groups.length === 0 && archived.length === 0 && parallel.length === 0 && <p className="hint">No chats yet. New chat, or Ctrl+O</p>}
      {pinned.length > 0 && <section className="group pinned"><header><span>Pinned</span></header><ul>{pinned.map(item)}</ul></section>}
      {groups.map((g) => {
        const open = isOpen(folds, g.cwd);
        return (
          <section key={g.cwd} className="group">
            <header title={g.cwd} onContextMenu={foldMenu}>
              <button className="gfold" aria-expanded={open} onClick={() => fold(toggled(folds, g.cwd))}><Icon name="down" /><span className="gname">{g.name}</span>{!open && g.sessions.length > 0 && <span className="gcount">{g.sessions.length}</span>}</button>
              <button className="plus" aria-label={`New chat in ${g.name}`} onClick={() => onPlus(g.cwd)}>+</button>
            </header>
            <ul>{g.sessions.filter((s) => (open ? !folded(s) : stays(s))).map(item)}</ul>
            {open && g.sessions.some(folded) && <details className="sched"><summary>Scheduled ({g.sessions.filter(folded).length})</summary><ul>{g.sessions.filter(folded).map(item)}</ul></details>}
          </section>
        );
      })}
      {archived.length > 0 && <section className="group"><details className="sched"><summary>Archived ({archived.length})</summary><ul>{archived.map(item)}</ul></details></section>}
    </nav>
  );
}
