import type { ReactElement } from 'react';

// The mockup's symbols, drawn in the currentColor stroke (`.ico` in app.css). Only the ones the shell uses; the kind icons come with the canvas.
const PATHS = {
  chat: <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z" />,
  book: <><rect x="4" y="4" width="7" height="7" rx="1.8" /><rect x="13" y="13" width="7" height="7" rx="1.8" /><path d="M7.5 11v2.5a2 2 0 0 0 2 2H13" /></>,
  gear: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  sun: <><circle cx="12" cy="12" r="3.5" /><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M18 6l-1.4 1.4M7.4 16.6 6 18" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  dots: <><circle cx="6" cy="12" r=".6" /><circle cx="12" cy="12" r=".6" /><circle cx="18" cy="12" r=".6" /></>,
  chev: <path d="m9 6 6 6-6 6" />,
  down: <path d="m7 10 5 5 5-5" />,
  up: <path d="M12 19V6M6 11l6-6 6 6" />,
  minus: <path d="M6 12h12" />,
  fit: <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4-4" /></>,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
  play: <path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none" />,
  follow: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /></>,
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>;
