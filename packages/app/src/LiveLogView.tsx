import { useContext, useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { QuestionCard } from './QuestionCard.js';
import { StatusCtx } from './StepChips.js';
import { clock, liveLines, stepSince, stepTurns } from './liveLog.js';
import { cx } from './generic.js';
import { money } from './unknown.js';

// The badge on the running block, inside its cue. It owns the one 1 s timer of the canvas.
export function RunBadge({ step, needs }: { step: string; needs: boolean }) {
  const { live } = useContext(StatusCtx);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const since = live ? stepSince(live.sess.rows, step) : undefined;
  return <span className="sx-livebadge"><i />{needs ? 'Needs you' : since === undefined ? 'Running' : `Running · ${clock(now - since)}`}</span>;
}

// The last lines of the running step, from its rows; the open question instead of them while the step asks. A sibling after the block, so the block's box is untouched.
// Inert to the canvas: a press, a click or a key here is the card's own, never a drag, a selection or a copy of blocks.
export function LiveLog({ step, zone }: { step: string; zone: HTMLAttributes<HTMLDivElement> }) {
  const { live, status } = useContext(StatusCtx);
  const ref = useRef<HTMLDivElement>(null);
  const lines = live ? liveLines(live.sess.rows, live.stepOf, step) : [];
  const newest = lines.at(-1)?.seq;
  const seen = useRef(newest);
  // a bump of the block's cue per new line (the class is the animation; a second line within 400 ms restarts it)
  useEffect(() => {
    if (newest === seen.current) return;
    seen.current = newest;
    const cue = ref.current?.previousElementSibling?.querySelector(':scope > .sx-cue');
    if (!cue) return;
    cue.classList.remove('bump');
    void (cue as HTMLElement).offsetWidth;
    cue.classList.add('bump');
    const t = setTimeout(() => cue.classList.remove('bump'), 400);
    return () => { clearTimeout(t); cue.classList.remove('bump'); };
  }, [newest]);
  if (!live) return null;
  const ask = live.asking === step ? live.open.find((q) => !(q.data as { owner?: unknown }).owner) : undefined;
  const info = status[step];
  const meta = [info?.attempts === undefined ? undefined : `attempt ${info.attempts + 1}`, `${stepTurns(live.sess.rows, live.stepOf, step)} turns`, info && info.cost > 0 ? money(info.cost) : undefined].filter(Boolean);
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  return (
    <div {...zone} ref={ref} className={cx('sx-livelog', ask && 'ask', zone.className)} onPointerDown={stop} onClick={stop} onKeyDown={stop}>
      {ask ? <QuestionCard row={ask} sess={live.sess} answer={live.answer} />
        : lines.length > 0 && <div className="sx-lines">{lines.map((l, i) => <div key={l.seq} className={cx('ln', i < lines.length - 1 ? 'old' : 'cur')} data-line={l.kind}>{l.text}</div>)}</div>}
      <div className="sx-meta">
        {meta.map((m) => <span key={m as string}>{m}</span>)}
        <span className="grow" />
        <button onClick={() => live.onChat(step)}>Open in chat</button>
      </div>
    </div>
  );
}
