import { useState, type JSX } from 'react';
import { sendCard } from './api.js';
import { editResults } from './cursors.js';
import { liveLines } from './liveLog.js';
import { nodeLive } from './nodeLive.js';
import { runView, showStop } from './runState.js';
import type { Sess } from './state.js';
import { STATE_WORDS } from './stepStatus.js';
import { runWords, stepChip, timingOf, useTick } from './timeChips.js';
import { dollars } from './unknown.js';
import './window.css';

/** A file row's state: the result of its edit call, or asked while none came back (or there is no call id). */
export const fileState = (f: { call?: string }, got: Map<string, 'ok' | 'failed'>): 'ok' | 'failed' | 'asked' => (f.call === undefined ? undefined : got.get(f.call)) ?? 'asked';

/**
 * The live window of one node: its agent, state, time, cost, the files its agent changed and the lines it draws now, from rows the page already has.
 * Shows for a node the newest run reached; nothing for one it did not. `onStop` is the page's own Stop action.
 */
export function NodeWindow({ sess, step, onStop }: { sess: Sess; step: string; onStop?: () => void }): JSX.Element | null {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);   // one request at a time: Enter twice is one message
  const [error, setError] = useState<string>();
  const v = runView(sess);
  const info = v.steps[step];
  const tick = useTick(v.live && info?.state === 'active');
  if (!info) return null;
  const at = v.live ? tick : sess.rows.at(-1)?.ts ?? 0;
  const timing = timingOf(sess.rows, at);
  const chip = stepChip(timing, v.runId, step, at);
  const waits = timing.runs.find((r) => r.runId === v.runId);
  const extra = waits ? runWords(waits).filter((w) => w.startsWith('waited')) : [];
  const live = nodeLive(sess, step);
  const got = editResults(sess.rows);
  const lines = v.live ? liveLines(sess.rows, v.stepOf, step, 4) : [];
  const steer = () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(undefined);
    sendCard(sess.id, 'steer', body).then(() => setText('')).catch((e: Error) => setError(e.message)).finally(() => setSending(false));
  };
  const working = info.state === 'active' && v.live;
  return (
    <section className="cv-window" aria-label={`Live window of ${step}`}>
      <div className="cw-head">
        {live.agent && <><i className="cw-dot" style={live.agent.colour ? { background: live.agent.colour } : undefined} aria-hidden="true" /><b>{live.agent.name}</b></>}
        {info.state && <span className="cw-state">{STATE_WORDS[info.state]}</span>}
        <span className="grow" />
        {chip && <span className="cw-time">{chip.text}</span>}
        {live.cost > 0 && <span className="cw-cost">{dollars(live.cost, 4)}</span>}
        {live.memory && <span className="cw-faint">{`Memory: ${live.memory.recalls} recall${live.memory.recalls === 1 ? '' : 's'}, ${live.memory.tokens} tokens`}</span>}
      </div>
      {extra.length > 0 && <div className="cw-faint">{extra.join(' · ')}</div>}
      {lines.length > 0 && <div className="cw-lines">{lines.map((l, i) => <div key={l.seq} className={i < lines.length - 1 ? 'old' : 'cur'} data-line={l.kind}>{l.text}</div>)}</div>}
      {live.files.length > 0 && (
        <ul className="cw-files" aria-label="Files changed">
          {live.files.map((f) => <li key={f.file}><code>{f.file}</code><span className="cw-diff">+{f.added} -{f.removed}</span><span className="cw-fstate" data-fstate={fileState(f, got)}>{fileState(f, got)}</span></li>)}
        </ul>
      )}
      {error && <div className="cw-bad" role="alert">{error}</div>}
      {working && (
        <form className="cw-steer" onSubmit={(e) => { e.preventDefault(); steer(); }}>
          <input aria-label={`Steer ${step}`} placeholder="Tell it something…" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={sending || !text.trim()}>Send</button>
          {onStop && showStop(v, sess) && <button type="button" className="cw-halt" onClick={onStop}>Stop</button>}
        </form>
      )}
    </section>
  );
}
