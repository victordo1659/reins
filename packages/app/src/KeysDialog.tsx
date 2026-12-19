import { useEffect, useRef, type KeyboardEvent } from 'react';
import { keyWords, type ActName } from './keys.js';
import { isDesktop } from './notify.js';
import { hintOf, SHORTCUTS } from './shortcuts.js';
import './KeysDialog.css';

// The lines the table does not hold: keys other parts of the app read for themselves (Esc, Enter, the Playbook's keys from keys.ts).
const CHAT: Array<[string, string]> = [['Stop the reply', 'Esc'], ['Send the message', 'Enter'], ['New line in the message', 'Shift Enter']];
// The Playbook's keys read from keys.ts, the table the canvas matches its events against, so a changed key shows here too.
const PLAYBOOK: Array<[string, string]> = ([
  ['Remove the block', ['delete']], ['Undo', ['undo']], ['Redo', ['redo']], ['Duplicate the block', ['duplicate']], ['Move the block up or down', ['moveUp', 'moveDown']],
  ['Add a check', ['addCheck']], ['Zoom in or out', ['zoomIn', 'zoomOut']], ['Reset the zoom', ['zoomReset']], ['Fit the whole playbook', ['fit']], ['Close the menu or the block', ['escape']],
] as Array<[string, ActName[]]>).map(([words, acts]) => [words, acts.map(keyWords).join(', ')]);
/** The list of every app key, in the form this window uses (Ctrl in the desktop app, Alt in a browser). `?` opens it; Escape closes it and gives the focus back. */
export function KeysDialog({ onClose }: { onClose: () => void }) {
  const from = useRef(document.activeElement);
  const desktop = isDesktop(navigator.userAgent);
  const rows = [...new Map(SHORTCUTS.map((r) => [r.id, r.words])).entries()].map(([id, words]): [string, string] => [words, hintOf(id, desktop)]);
  const box = useRef<HTMLDivElement>(null);
  const shut = useRef<HTMLButtonElement>(null);
  useEffect(() => { box.current?.focus(); }, []);   // once, on open: a render must not pull the focus back
  const back = () => { onClose(); if (from.current instanceof HTMLElement) from.current.focus(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === shut.current ? box.current : shut.current)?.focus(); } };
  const group = (title: string, list: Array<[string, string]>) => (
    <>
      <h3>{title}</h3>
      <ul className="keys">{list.map(([words, hint]) => <li key={words}><span>{words}</span><kbd>{hint}</kbd></li>)}</ul>
    </>
  );
  return (
    <div className="cbar-back" onPointerDown={(e) => { if (e.target === e.currentTarget) back(); }}>
      <div className="cbar keys" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1} ref={box} onKeyDown={key}>
        <h2>Keyboard shortcuts</h2>
        {group('Anywhere', rows)}
        {group('In a chat', CHAT)}
        {group('In a playbook', PLAYBOOK)}
        <button ref={shut} type="button" onClick={back}>Close</button>
      </div>
    </div>
  );
}
