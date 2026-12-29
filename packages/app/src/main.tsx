import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { applySize, applyTheme, followSystem, readSize, readTheme } from './theme.js';
import 'katex/dist/katex.min.css';
import './tokens.css';
import './scroll.css';
import './app.css';
import './parts.css';
import './chat.css';
import './composer.css';
import './playbook.css';
import './providers.css';
import './agents.css';
import './menus.css';

// The browser's own menu never shows over the app. Text boxes, links, images and a selection keep it (Copy, Paste, Save image); a surface with a menu of its own has stopped the event first.
document.addEventListener('contextmenu', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (e.defaultPrevented || t?.closest('input, textarea, [contenteditable], a[href], img') || window.getSelection()?.toString()) return;
  e.preventDefault();
});

// Chromium on a Mac makes no contextmenu event from Shift+F10 or the menu key (on Windows and Linux it does), and the menus of rows and tabs hang on that event.
if (navigator.platform.startsWith('Mac')) document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;   // the canvas reads the key itself
  e.preventDefault();
  e.target?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
});

applyTheme(readTheme(localStorage));
followSystem();
applySize(readSize(localStorage));
createRoot(document.getElementById('root')!).render(<App />);
