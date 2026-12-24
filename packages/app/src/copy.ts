import { createElement, useEffect, useRef, useState } from 'react';
import { say } from './appEvents.js';
import { Icon } from './icons.js';

/** Copies text. The clipboard when the page may use it; else (a plain http page on another host is not a secure context) a hidden textarea and execCommand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* refused: try the old way */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  try {
    area.select();
    return document.execCommand('copy');
  } catch { return false; } finally { area.remove(); }
}

/** A ghost icon button that copies `text`. Its name is `name`, then `Copied` for 1.5 s. No live region of its own: the toast (outside the log) says it. */
export function CopyButton({ text, name }: { text: string; name: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const press = () => {
    void copyText(text).then((ok) => {
      if (!ok) { say('Could not copy.'); return; }
      say('Copied.', { calm: true });
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 1500);
    });
  };
  const label = done ? 'Copied' : name;
  return createElement('button', { type: 'button', className: 'copy-btn', 'aria-label': label, title: label, onClick: press }, createElement(Icon, { name: done ? 'tick' : 'copy' }));
}
