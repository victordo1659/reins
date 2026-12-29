import type { ReactElement } from 'react';
import type { ServedView } from './canvasKinds.js';

// The mockup's symbols, drawn in the currentColor stroke (`.ico` in app.css).
const PATHS = {
  chat: <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z" />,
  agents: <><rect x="3.5" y="4" width="17" height="5" rx="1.6" /><rect x="3.5" y="11" width="17" height="5" rx="1.6" /><path d="M7 20h10" /></>,
  book: <><rect x="4" y="4" width="7" height="7" rx="1.8" /><rect x="13" y="13" width="7" height="7" rx="1.8" /><path d="M7.5 11v2.5a2 2 0 0 0 2 2H13" /></>,
  mem: <><path d="M6 3.5h9l4 4V20.5H6z" /><path d="M9 11.5h7M9 15.5h5" /></>,
  gear: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  sun: <><circle cx="12" cy="12" r="3.5" /><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M18 6l-1.4 1.4M7.4 16.6 6 18" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  store: <><path d="M4 9l1.5-5h13L20 9" /><path d="M4 9h16v2a2.7 2.7 0 0 1-5.3 0 2.7 2.7 0 0 1-5.4 0A2.7 2.7 0 0 1 4 11z" /><path d="M5.5 13v7h13v-7M10 20v-4h4v4" /></>,
  dots: <><circle cx="6" cy="12" r=".6" /><circle cx="12" cy="12" r=".6" /><circle cx="18" cy="12" r=".6" /></>,
  chev: <path d="m9 6 6 6-6 6" />,
  down: <path d="m7 10 5 5 5-5" />,
  up: <path d="M12 19V6M6 11l6-6 6 6" />,
  minus: <path d="M6 12h12" />,
  fit: <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4-4" /></>,
  bell: <><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
  play: <path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none" />,
  follow: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /></>,
  msg: <path d="M5 6h14M5 12h10M5 18h7" />,
  term: <path d="m6 8 4 4-4 4M12 16h6" />,
  hand: <><rect x="6" y="5" width="4" height="14" rx="1.2" /><rect x="14" y="5" width="4" height="14" rx="1.2" /></>,
  cycle: <><path d="M17 4l3 3-3 3" /><path d="M20 7H9a5 5 0 0 0 0 10h1" /></>,
  split: <path d="M6 4v6a4 4 0 0 0 4 4h8M14 10l4 4-4 4" />,
  branch: <><circle cx="7" cy="6" r="2" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="8" r="2" /><path d="M7 8v8M17 10c0 4-10 2-10 6" /></>,
  tick: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  disk: <><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6" /></>,
  reins: <><path d="M5 19c2-8 5-13 7-13s5 5 7 13" /><path d="M8.5 13h7" /></>,
  halt: <rect x="7" y="7" width="10" height="10" rx="2" />,
  chart: <path d="M5 20v-8M12 20V4M19 20v-5" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  speaker: <><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 5.5A1.5 1.5 0 0 0 14 4H6A2 2 0 0 0 4 6v8a1.5 1.5 0 0 0 1.5 1.5" /></>,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  folder: <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" />,
  pen: <path d="m4 20 1-4L16.5 4.5a2 2 0 0 1 3 3L8 19zM14.5 6.5l3 3" />,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.5 2.5 14.5 0 17M12 3.5c-2.5 2.5-2.5 14.5 0 17" /></>,
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof PATHS;

// A kind's icon follows its colour and shape, never its name, so a mod's block gets one for free.
const GLYPH: Record<ServedView['colour'], IconName> = { soft: 'msg', hard: 'term', gate: 'hand', loop: 'cycle', verify: 'tick', mem: 'disk', mine: 'reins', hand: 'halt' };
export const glyphOf = (v: ServedView): IconName => (v.stops ? 'halt' : v.group === 'kids+else' ? 'split' : GLYPH[v.colour]);

export const Icon = ({ name }: { name: IconName }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>;
