import { useEffect, useState, type ReactNode } from 'react';
import { sendCard } from './api.js';
import { Icon } from './icons.js';
import { clock, liveLines, stepSince } from './liveLog.js';
import { runLineOf, showStop, thinkingWords, type RunView } from './runState.js';
import type { Sess } from './state.js';
import { runWords, timingOf } from './timeChips.js';

const BUDGET = { turns: 'turn', minutes: 'time', usd: 'dollar', block: 'block' };

/** The run line under the title bar: where the run is, what it has used, Stop. It shows while a run is live or any question is open. `live` makes the words a live region (one per surface).
 *  `onQuestion` (the Playbook tab) takes over Go to the question, `onError` takes a Stop error. */
/** The page's one Stop: the run line and a node's window both call it. */
export const stopSession = (sess: Sess, fail: (message: string) => void): Promise<void> => sendCard(sess.id, 'stop').then(() => undefined, (e: Error) => fail(e.message));

export function RunLine({ run, sess, live, onQuestion, onError }: { run: RunView; sess: Sess; live: boolean; onQuestion?: () => void; onError?: (message: string) => void }): ReactNode {
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false); // one request at a time: a double click is one card
  useEffect(() => {
    if (!run.live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [run.live, run.runId]);
  const l = runLineOf(run, now);
  if (!l) return null;
  const timing = run.live && run.runId ? timingOf(sess.rows, now).runs.find((r) => r.runId === run.runId) : undefined;
  const extra = timing ? runWords(timing) : [];
  const act = (go: Promise<unknown>) => { setSending(true); setError(undefined); void go.finally(() => setSending(false)); };
  const stop = () => { if (!sending) act(stopSession(sess, onError ?? setError)); };
  const skip = () => { if (!sending) act(sendCard(sess.id, 'skip').catch((e: Error) => (onError ?? setError)(e.message))); };
  // What the step does this moment, and for how long it has been at it.
  const step = run.live && run.phase === 'running' ? run.current.at(-1) : undefined;
  const doing = step === undefined ? undefined : liveLines(sess.rows, run.stepOf, step, 1)[0]?.text;
  const since = step === undefined ? undefined : stepSince(sess.rows.filter((r) => r.runId === run.runId), step);
  const goToQuestion = onQuestion ?? (() => {
    const el = document.querySelector<HTMLElement>(`.log [data-qid="${CSS.escape((run.open[0]!.data as { id: string }).id)}"] button`);
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus({ preventScroll: true });
  });
  // `live` is off on the Chat tab, where the question's card says it: the step's title stands in place of the words
  const head = <b data-need={run.phase === 'waiting' || undefined}>{!live && l.asking ? l.title : l.head}</b>;
  return (
    <section className="runline" aria-label="Run" data-need={l.asking || undefined}>
      <span className="pulse" aria-hidden="true" />
      <span className="what">
        {live ? <span role="status">{head}</span> : head}
        {l.pos && <span className="t3">{l.pos}</span>}
        {l.attempt && <span className="t2">{l.attempt}</span>}
        {since !== undefined && <span className="t3 num" title="Time in this step">{clock(now - since)}</span>}
        {doing && <span className="t3 doing" title={doing}>{doing}</span>}
      </span>
      <span className="grow" />
      {error && <span className="bad" role="alert">{error}</span>}
      {l.cue && <span className="t2" title={l.cue.text}>{l.cue.level === 'over' ? 'Over' : 'Near'}: {BUDGET[l.cue.key]} budget</span>}
      {run.thinking !== undefined && <span className="t3 num">{thinkingWords(run.thinking)}</span>}
      {extra.length > 0 && <span className="t3 num">{extra.join(' · ')}</span>}
      {run.live && <span className="t3 num">{l.tail}</span>}
      {l.asking && <button className="rlbtn" onClick={goToQuestion}>Go to the question</button>}
      {run.live && showStop(run, sess) && <button className="rlbtn" title="Leave this step, or the loop it is in, and go on" disabled={sending} onClick={skip}>Skip step</button>}
      {showStop(run, sess) && <button className="rlbtn stop" title="Stop (Esc)" disabled={sending} onClick={stop}><Icon name="stop" />Stop</button>}
      {l.progress !== undefined && <span className="prog" style={{ width: `${Math.round(l.progress * 100)}%` }} />}
    </section>
  );
}
