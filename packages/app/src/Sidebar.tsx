// W53: the one sidebar. Logo, the chat list (`children`), the seven places. Under 880 px, or hidden by the person, it is a 56 px strip;
// Ctrl+B opens the full sidebar over the page there.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { HEAD, REIN } from './Horse.js';
import { Icon, type IconName } from './icons.js';
import { usePanel } from './panels.js';
import { useShortcut } from './shortcuts.js';
import type { Theme } from './theme.js';

/** `sessions` is the chats, `files` the chats with the folder's tree, `running` a tab of Agents, `usage` a row of Settings. */
export type Side = 'sessions' | 'playbooks' | 'agents' | 'memory' | 'schedule' | 'running' | 'files' | 'inbox' | 'mods' | 'usage';

/** The command bar's "Hide side panel" asks through this, so it does what Ctrl+B does. */
export const SIDE_TOGGLE = 'reins:side-toggle';

const PLACES: Array<{ side: Side; label: string; icon: IconName }> = [
  { side: 'inbox', label: 'Inbox', icon: 'msg' },
  { side: 'agents', label: 'Agents', icon: 'agents' },
  { side: 'schedule', label: 'Schedule', icon: 'clock' },
  { side: 'playbooks', label: 'Playbooks', icon: 'book' },
  { side: 'memory', label: 'Memory', icon: 'mem' },
  { side: 'mods', label: 'Mods', icon: 'store' },
];

const NARROW = '(max-width: 879px)';
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (f) => { const m = window.matchMedia?.(NARROW); m?.addEventListener('change', f); return () => m?.removeEventListener('change', f); },
    () => !!window.matchMedia?.(NARROW).matches,
    () => false,
  );
}

export function Sidebar({ side, settings, needs, theme, asking, at, onSide, onSettings, onTheme, onNew, onSearch, children }: {
  /** Undefined while Settings shows. */
  side: Side | undefined; settings: boolean; needs: number; theme: Theme;
  /** The list has something to type into (the path box, or the title box of the chat with this id), so the strip opens; a new value opens it again. */
  asking: boolean | string;
  /** Where the person is; a change closes the overlay. */
  at: string;
  onSide: (s: Side) => void; onSettings: () => void; onTheme: () => void; onNew: () => void; onSearch: () => void; children?: ReactNode;
}) {
  const [open, toggle] = usePanel('side');
  const narrow = useNarrow();
  const strip = narrow || !open;
  const [over, setOver] = useState(false);
  // A title box in the list hears of the close through its blur: React does not tell it when it is just taken out, and the same Rename would then do nothing.
  const leave = () => { const el = document.activeElement; if (el instanceof HTMLInputElement && el.closest('.side')) el.blur(); };
  const flip = () => { leave(); if (narrow) setOver((o) => !o); else toggle(); };
  useShortcut('side', flip);
  useEffect(() => { window.addEventListener(SIDE_TOGGLE, flip); return () => window.removeEventListener(SIDE_TOGGLE, flip); });
  useEffect(() => setOver(false), [at, strip]);
  // A rename that ends over an open path box goes from the chat's id back to true: nothing new is asked.
  const asked = useRef(asking);
  useEffect(() => {
    if (asking && strip && !(asking === true && typeof asked.current === 'string')) setOver(true);
    asked.current = asking;
  }, [asking]);
  const shown = strip && over;
  // The panel takes the focus when it opens; when it closes and nothing else took it, the panel button gets it back.
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (shown && !panel.current?.contains(document.activeElement)) panel.current?.focus();
    if (!shown && was.current && (!document.activeElement || document.activeElement === document.body)) opener.current?.focus();
    was.current = shown;
  }, [shown]);
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      // a menu or a rename box takes its own Escape first
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as Element | null)?.closest?.('input, [role="menu"]') || document.querySelector('[role="menu"]')) return;
      e.preventDefault();
      setOver(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [shown]);

  const theming = theme === 'dark' ? 'Use the light theme' : 'Use the dark theme';
  const themeButton = <button type="button" className="ibtn" aria-label={theming} title={theming} onClick={onTheme}><Icon name={theme === 'dark' ? 'moon' : 'sun'} /></button>;
  const panelWords = open && !narrow ? 'Hide side panel' : 'Show side panel';
  const panelButton = (
    <button type="button" ref={shown ? undefined : opener} className="ibtn" aria-label={panelWords}aria-expanded={!strip || over} title={`${panelWords}. Ctrl+B`} onClick={flip}>
      <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M9.5 5v14" /></svg>
    </button>
  );
  const logo = <span className="logo" title="Reins"><svg viewBox="0 0 1024 1024" aria-hidden="true"><path className="head" fillRule="evenodd" d={HEAD} /><path className="rein" fillRule="evenodd" d={REIN} /></svg></span>;

  const place = (p: { side: Side; label: string; icon: IconName }, short: boolean) => {
    const count = p.side === 'inbox' ? needs : 0;
    const words = count ? `${p.label}, ${count} need${count === 1 ? 's' : ''} you` : p.label;
    const on = side === p.side || (p.side === 'agents' && side === 'running');
    return (
      <button key={p.side} type="button" className={short ? 'ibtn' : 'item place'} aria-label={words} title={words} aria-pressed={on} onClick={() => { setOver(false); onSide(p.side); }}>
        <Icon name={p.icon} />{!short && <span className="plabel">{p.label}</span>}{count > 0 && <span className="badge" aria-hidden="true">{count}</span>}
      </button>
    );
  };
  const gear = (short: boolean) => (
    <button type="button" className={short ? 'ibtn' : 'item place'} aria-label="Settings" title="Settings" aria-pressed={settings} onClick={() => { setOver(false); onSettings(); }}>
      <Icon name="gear" />{!short && <span className="plabel">Settings</span>}
    </button>
  );

  const full = (
    <>
      <div className="brand">{logo}<b>Reins</b><span className="grow" />{panelButton}</div>
      {children}
      <div className="places">
        <nav aria-label="Views">{PLACES.map((p) => place(p, false))}{gear(false)}</nav>
        {themeButton}
      </div>
    </>
  );

  return (
    <div className={strip ? 'side strip' : 'side'}>
      {!strip ? full : shown ? (
        <>
          <div className="scrim" onPointerDown={() => { leave(); setOver(false); }} />
          {/* a pick closes it: a chat, a menu line, New chat or Search */}
          <div className="sideover" role="dialog" aria-label="Side panel" ref={panel} tabIndex={-1}onClick={(e) => { if ((e.target as Element).closest('button.item, [role="menuitem"], .newchat, .search')) setOver(false); }}>{full}</div>
        </>
      ) : (
        <>
          {logo}
          {panelButton}
          <button type="button" className="ibtn" aria-label="New chat" title="New chat (Ctrl+O)" onClick={onNew}><Icon name="plus" /></button>
          <button type="button" className="ibtn" aria-label="Search" title="Search (Ctrl+K)" onClick={onSearch}><Icon name="search" /></button>
          <nav aria-label="Views">{PLACES.map((p) => place(p, true))}{gear(true)}</nav>
          <span className="grow" />
          {themeButton}
        </>
      )}
    </div>
  );
}
