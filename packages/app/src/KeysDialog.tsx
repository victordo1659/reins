import { useRef, type KeyboardEvent } from 'react';
import { isDesktop } from './notify.js';
import { hintOf, SHORTCUTS } from './shortcuts.js';
import './KeysDialog.css';

// The lines the table does not hold: keys other parts of the app read for themselves (Esc, Enter, the Playbook's keys from keys.ts).
const CHAT: Array<[string, string]> = [['Stop the reply', 'Esc'], ['Send the message', 'Enter'], ['New line in the message', 'Shift Enter']];
const PLAYBOOK: Array<[string, string]> = [
  ['Remove the block', 'Delete'], ['Undo', 'Ctrl Z'], ['Redo', 'Ctrl Shift Z'], ['Duplicate the block', 'Ctrl D'], ['Move the block up or down', 'Alt Up, Alt Down'],
  ['Add a check', 'Alt C'], ['Zoom in or out', 'Ctrl +, Ctrl -'], ['Reset the zoom', 'Ctrl 0'], ['Fit the whole playbook', 'Shift 1'], ['Close the menu or the block', 'Esc'],
];

/** The list of every app key, in the form this window uses (Ctrl in the desktop app, Alt in a browser). `?` opens it; Escape closes it and gives the focus back. */
export function KeysDialog({ onClose }: { onClose: () => void }) {
  const from = useRef(document.activeElement);
  const desktop = isDesktop(navigator.userAgent);
  const rows = [...new Map(SHORTCUTS.map((r) => [r.id, r.words])).entries()].map(([id, words]): [string, string] => [words, hintOf(id, desktop)]);
  const back = () => { onClose(); if (from.current instanceof HTMLElement) from.current.focus(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); } else if (e.key === 'Tab') e.preventDefault(); };
  const group = (title: string, list: Array<[string, string]>) => (
    <>
      <h3>{title}</h3>
      <ul className="keys">{list.map(([words, hint]) => <li key={words}><span>{words}</span><kbd>{hint}</kbd></li>)}</ul>
    </>
  );
  return (
    <div className="cbar-back" onPointerDown={(e) => { if (e.target === e.currentTarget) back(); }}>
      <div className="cbar keys" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1} ref={(el) => el?.focus()} onKeyDown={key}>
        <h2>Keyboard shortcuts</h2>
        {group('Anywhere', rows)}
        {group('In a chat', CHAT)}
        {group('In a playbook', PLAYBOOK)}
      </div>
    </div>
  );
}
