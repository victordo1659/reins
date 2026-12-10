import { useEffect, useState } from 'react';
import { backgroundHolds, backgroundItems, stopBackground, type BgView } from './api.js';
import { duration } from './elapsed.js';
import type { Sess } from './state.js';

/** The chat's background work and computer hold as one chip (spec D7). Click opens the list: name, elapsed, last line, Stop. */
export function BgChip({ sess, onError }: { sess: Sess; onError?: (message: string) => void }) {
  const live = Object.entries(sess.bg ?? {});
  const [held, setHeld] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<BgView[]>([]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const look = () => backgroundHolds().then((h) => setHeld(h.some((x) => x.name === 'computer' && x.sessionId === sess.id))).catch(() => {});
    look();
    const t = setInterval(look, 3000);
    return () => clearInterval(t);
  }, [sess.id]);
  useEffect(() => {
    if (!live.length && !held) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live.length, held]);
  useEffect(() => {
    if (!open) return;
    const look = () => backgroundItems(sess.id).then(setItems).catch(() => {});
    look();
    const t = setInterval(look, 2000);
    return () => clearInterval(t);
  }, [open, sess.id]);
  if (!live.length && !held) return null;
  const oldest = Math.min(...live.map(([, b]) => b.startedAt));
  const words = [live.length ? `${live.length} in background · ${duration(Math.max(0, now - oldest))}` : '', held ? 'controlling the computer' : ''].filter(Boolean).join(' · ');
  return (
    <div className="anchor bgchip" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button className="bgbtn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>{words}</button>
      {open && (
        <div className="pop bgpop" role="dialog" aria-label="Background work">
          {items.length === 0 && <p className="hint">{held ? 'Reins is using the computer.' : 'Nothing running.'}</p>}
          {items.map((i) => (
            <div key={i.id} className="bgitem">
              <div className="bgname"><b>{i.name}</b><span className="t3">{duration(Math.max(0, now - i.startedAt))}</span></div>
              <div className="bgline" title={i.lastLine}>{i.lastLine || 'no output yet'}</div>
              <button className="rlbtn stop txt" aria-label={`Stop ${i.name}`} onClick={() => stopBackground(i.id).catch((e: Error) => onError?.(e.message))}>Stop</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
