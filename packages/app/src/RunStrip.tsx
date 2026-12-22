// W53 T10 (S8): one line above the text box: what this chat started and that still runs. Each chip opens its log or its place, and stops where it can.
import { useCallback, useEffect, useRef, useState } from 'react';
import { backgroundHolds, backgroundLog, parallelRuns, stopAll, stopBackground, takeBack } from './api.js';
import { say } from './appEvents.js';
import { duration } from './elapsed.js';
import type { ParallelView } from './parallel.js';
import { endedBadly, runningHere, type RunningItem } from './runningHere.js';
import { stopSession } from './RunLine.js';
import { showStop, type RunView } from './runState.js';
import type { Sess } from './state.js';
import { writeView } from './viewHash.js';
import './chips.css';

const KEEP_MS = 5000;
/** A chip's widest, its gap and the room of "+N more", in px (chips.css). */
const CHIP = 248, MORE = 90;
const fail = (e: Error) => say(e.message);

export function RunStrip({ sess, run, onPlaybook }: { sess: Sess; run: RunView; onPlaybook: () => void }) {
  const [held, setHeld] = useState(false);
  const [runs, setRuns] = useState<ParallelView[]>([]);
  // ponytail: each pane asks every 3 s; App's own list of parallel runs could come in as a prop instead
  useEffect(() => {
    const look = () => {
      backgroundHolds().then((h) => setHeld(h.some((x) => x.name === 'computer' && x.sessionId === sess.id))).catch(() => {});
      parallelRuns().then(setRuns).catch(() => {});
    };
    look();
    const t = setInterval(look, 3000);
    return () => clearInterval(t);
  }, [sess.id]);
  const items = runningHere(sess, run, runs, held);

  // a finished one stays a moment with its mark
  const [done, setDone] = useState<Array<RunningItem & { bad: boolean; until: number }>>([]);
  const before = useRef<RunningItem[]>([]);
  const keys = items.map((i) => i.key).join(' ');
  useEffect(() => {
    const gone = before.current.filter((b) => b.source !== 'computer' && !items.some((i) => i.key === b.key));
    before.current = items;
    if (gone.length) setDone((d) => [...d, ...gone.map((i) => ({ ...i, bad: endedBadly(sess, run, runs, i), until: Date.now() + KEEP_MS }))]);
  }, [keys]);
  const [now, setNow] = useState(Date.now);
  const busy = items.length > 0 || done.length > 0;
  useEffect(() => {
    if (!busy) return;
    const tick = () => { setNow(Date.now()); setDone((d) => (d.some((x) => x.until <= Date.now()) ? d.filter((x) => x.until > Date.now()) : d)); };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [busy]);

  const [width, setWidth] = useState(0);
  const [all, setAll] = useState(false);
  const [shown, setShown] = useState<RunningItem>();   // the background item whose log is open
  const [text, setText] = useState('');
  const [armed, setArmed] = useState('');   // Stop all asks once more
  const measure = useRef<ResizeObserver>(undefined);
  const box = useCallback((el: HTMLElement | null) => {
    measure.current?.disconnect();
    if (!el) return;
    measure.current = new ResizeObserver(() => setWidth(el.clientWidth));
    measure.current.observe(el);
  }, []);
  useEffect(() => {
    if (!shown) return;
    setText('');
    const look = () => backgroundLog(shown.id).then((l) => setText(l.text)).catch(fail);
    look();
    const t = setInterval(look, 2000);
    return () => clearInterval(t);
  }, [shown?.id]);

  if (!busy) return null;
  const list = [...items, ...done.filter((d) => !items.some((i) => i.key === d.key))];
  const fit = Math.max(1, Math.floor((width - MORE) / CHIP));
  const seen = all || list.length <= fit + (width >= (fit + 1) * CHIP ? 1 : 0) ? list : list.slice(0, fit);

  const open: Record<RunningItem['source'], ((i: RunningItem) => void) | undefined> = {
    background: (i) => setShown((s) => (s?.id === i.id ? undefined : i)),
    playbook: onPlaybook, helper: onPlaybook,
    parallel: () => { location.hash = writeView(location.hash, null, 'agents'); },
    computer: undefined,
  };
  const stopOf = (i: RunningItem): (() => void) | undefined => ({
    helper: undefined,
    background: () => { stopBackground(i.id).catch(fail); },
    playbook: showStop(run, sess) ? () => { void stopSession(sess, say); } : undefined,
    parallel: () => { if (armed !== i.key) return setArmed(i.key); setArmed(''); stopAll(i.id).catch(fail); },
    computer: () => { takeBack(i.id).catch(fail); },
  })[i.source];

  return (
    <section className="strip" aria-label="Running in this chat" ref={box} onKeyDown={(e) => { if (e.key === 'Escape' && shown) { e.stopPropagation(); setShown(undefined); } }}>
      {shown && (
        <div className="pop strip-log" role="dialog" aria-label={`Log of ${shown.name}`}>
          <pre>{text || 'The log is empty.'}</pre>
          <button type="button" onClick={() => setShown(undefined)}>Close log</button>
        </div>
      )}
      <ul className={all ? 'all' : undefined}>
        {seen.map((i) => {
          const over = 'bad' in i ? (i as { bad: boolean }).bad : undefined;
          const go = open[i.source];
          const halt = over === undefined ? stopOf(i) : undefined;
          return (
            <li key={i.key} className="strip-chip" data-source={i.source} data-mark={over === undefined ? undefined : over ? 'bad' : 'ok'}>
              <button type="button" className="strip-open" disabled={!go} title={i.name} onClick={() => go?.(i)}>
                <span className="strip-dot" aria-hidden="true">{over === undefined ? '' : over ? '✗' : '✓'}</span>
                <span className="strip-name">{i.name}</span>
                {over === undefined && i.since !== undefined && <span className="strip-time">{duration(Math.max(0, now - i.since))}</span>}
                <span className="strip-state">{over === undefined ? i.state : over ? 'failed' : 'done'}</span>
              </button>
              {halt && <button type="button" className="strip-stop" aria-label={`Stop ${i.name}`} onClick={halt}>{armed === i.key ? 'Stop all?' : 'Stop'}</button>}
            </li>
          );
        })}
        {(seen.length < list.length || all) && <li><button type="button" className="strip-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>{all ? 'Show less' : `+${list.length - seen.length} more`}</button></li>}
      </ul>
    </section>
  );
}
