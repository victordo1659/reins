// W53 T10 (S8): one line above the text box: what this chat started and that still runs. Each chip opens its log or its place, and stops where it can.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backgroundHolds, backgroundItems, backgroundLog, stopAll, stopBackground, takeBack } from './api.js';
import { OPEN_RUN, say } from './appEvents.js';
import { duration } from './elapsed.js';
import { jobName } from './jobName.js';
import { useGone } from './link.js';
import type { ParallelView } from './parallel.js';
import { usePoll } from './RunRow.js';
import { endOf, runningHere, type Ended, type RunningItem } from './runningHere.js';
import type { RunView } from './runState.js';
import type { Sess } from './state.js';
import './chips.css';

const KEEP_MS = 5000;
/** "Stop all?" waits this long for the second press. */
const ARMED_MS = 4000;
/** The least room of a chip with its gap, and the room of "+N more", in px (chips.css). */
const CHIP = 288, MORE = 90;
const fail = (e: Error) => say(e.message);

export function RunStrip({ sess, run, runs, onPlaybook }: { sess: Sess; run: RunView; runs: ParallelView[]; onPlaybook: () => void }) {
  const [held, setHeld] = useState(false);
  const [lines, setLines] = useState<Record<string, string>>({}); // the last output line of each background job
  const hasBg = useRef(false);
  hasBg.current = Object.keys(sess.bg ?? {}).length > 0;
  usePoll((alive) => {
    backgroundHolds().then((h) => { if (alive()) setHeld(h.some((x) => x.name === 'computer' && x.sessionId === sess.id)); }).catch(() => {});
    if (hasBg.current) backgroundItems(sess.id).then((l) => { if (alive()) setLines(Object.fromEntries(l.map((b) => [b.id, b.lastLine]))); }).catch(() => {});
  }, 3000);
  const items = useMemo(() => runningHere(sess, run, runs, held), [sess, run, runs, held]);

  // a finished one stays a moment with its mark
  const [done, setDone] = useState<Array<RunningItem & { ended: Ended; until: number }>>([]);
  const before = useRef<RunningItem[]>([]);
  const keys = items.map((i) => i.key).join(' ');
  useEffect(() => {
    const gone = before.current.filter((b) => b.source !== 'computer' && !items.some((i) => i.key === b.key));
    before.current = items;
    if (gone.length) setDone((d) => [...d, ...gone.map((i) => ({ ...i, ended: endOf(sess, run, runs, i), until: Date.now() + KEEP_MS }))]);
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
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(''), ARMED_MS);
    return () => clearTimeout(t);
  }, [armed]);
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

  if (useGone()) return null;   // no server: its jobs cannot be seen or stopped from here
  if (!busy && !shown) return null;   // an open log stays after its job ended
  const list = [...items, ...done.filter((d) => !items.some((i) => i.key === d.key))];
  const fit = Math.max(1, Math.floor((width - MORE) / CHIP));
  const seen = all || list.length <= fit + (width >= (fit + 1) * CHIP ? 1 : 0) ? list : list.slice(0, fit);

  const open: Record<RunningItem['source'], ((i: RunningItem) => void) | undefined> = {
    background: (i) => setShown((s) => (s?.id === i.id ? undefined : i)),
    playbook: onPlaybook, helper: onPlaybook,
    parallel: (i) => { window.dispatchEvent(new CustomEvent<string>(OPEN_RUN, { detail: i.id })); },
    computer: undefined,
  };
  const stopOf = (i: RunningItem): (() => void) | undefined => ({
    helper: undefined, playbook: undefined,   // the run line above has the one Stop
    background: () => { stopBackground(i.id).catch(fail); },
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
          const over = 'ended' in i ? (i as { ended: Ended }).ended : undefined;
          const go = open[i.source];
          const halt = over === undefined ? stopOf(i) : undefined;
          const line = i.source === 'background' ? lines[i.id] : undefined;
          return (
            <li key={i.key} className="strip-chip" data-source={i.source} data-mark={over?.mark}>
              <button type="button" className="strip-open" disabled={!go} title={line ? `${i.name}\n${line}` : i.name} onClick={() => go?.(i)}>
                <span className="strip-dot" aria-hidden="true">{over === undefined ? '' : { ok: '✓', bad: '✗', idle: '■' }[over.mark]}</span>
                <span className="strip-name">{i.source === 'background' ? jobName(i.name) : i.name}</span>
                {over === undefined && i.since !== undefined && <span className="strip-time">{duration(Math.max(0, now - i.since))}</span>}
                {(over !== undefined || i.state !== 'running') && <span className="strip-state">{over === undefined ? i.state : over.word}</span>}{/* the dot and the clock say "running": the room is for the name */}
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
