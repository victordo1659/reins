// W53 T4: the row of a thing that runs or has run, for Running and for the Inbox, with its log under it; and the poll both pages use.
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { ListRow } from './parts.js';
import './running.css';

export interface Log { key: string; text: string; cut?: boolean }

export function RunRow({ id, title, words, tone, why, meta, lead, actions, onOpen, onMenu, log, onCloseLog, children }: {
  id: string; title: string; words: string; tone?: 'need' | 'bad' | 'run'; why?: string; meta: string[]; lead?: ReactNode; actions?: ReactNode;
  onOpen?: () => void; onMenu?: (e: MouseEvent<HTMLElement>) => void; log?: Log; onCloseLog: () => void; children?: ReactNode;
}) {
  const open = log?.key === id;
  return (
    <ListRow id={id} label={title} end={words} tone={tone} lead={lead} actions={actions} onOpen={onOpen} onMenu={onMenu}
      line={<>{why && <span className="runp-why">{why}</span>}{meta.join(' · ')}</>}>
      {(children || open) && <>
        {children}
        {open && (
          <div className="runp-log">
            {log.cut && <p>Showing the end of the log.</p>}
            <pre aria-label={`Log of ${title}`}>{log.text || 'The log is empty.'}</pre>
            <button type="button" onClick={onCloseLog}>Close log</button>
          </div>
        )}
      </>}
    </ListRow>
  );
}

/** Reads at once, then every `ms` while the page is mounted and the window is visible. `alive` is false after the page is gone. Call the result to read again. */
export function usePoll(read: (alive: () => boolean) => void, ms: number): () => void {
  const live = useRef(true);
  const again = () => { if (document.visibilityState === 'visible') read(() => live.current); };
  useEffect(() => {
    live.current = true;
    again();
    const t = setInterval(again, ms);
    document.addEventListener('visibilitychange', again);
    return () => { live.current = false; clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, []);
  return again;
}
