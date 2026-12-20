// W49 T9: the one row of "something died" and "nothing is happening". The words come from the row (the server wrote them with core's `WATCH`); the live line counts up here.
import { useEffect, useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import { WATCH, type WatchRow } from '../../../core/src/watch.js';
import type { Ctx } from '../rows.js';
import { stopSession } from '../RunLine.js';
import type { Sess } from '../state.js';

export const type = 'watch';

/** "No output for 40 s", growing, with Stop next to it. */
function Live({ since, sess }: { since: number; sess: Sess }) {
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="row bad" role="status" data-watch="silent">
      {WATCH.quiet(now - since)}{' '}
      <button className="cchip stop" title="Stop the turn" onClick={() => void stopSession(sess, setError)}>Stop</button>
      {error && <> {error}</>}
    </div>
  );
}

const time = (at: number) => new Date(at).toLocaleTimeString();

export const render = (row: LogRow, { sess }: Ctx) => {
  const d = (row.data ?? {}) as WatchRow;
  if (d.kind === 'silent') {
    // Live while no later row of the same thing came and the chat is still working; after that it is one plain line.
    const over = sess.rows.some((r) => r.seq > row.seq && r.type === 'watch' && (r.data as WatchRow | null)?.key === d.key) || (sess.status !== 'running' && sess.status !== 'waiting');
    return over ? <div className="row faint">{d.words} (at {time(d.at)})</div> : <Live since={d.since ?? d.at} sess={sess} />;
  }
  if (d.kind === 'resumed') return <div className="row faint">{d.words}</div>;
  return <div className="row bad" role="alert" data-watch={d.kind}>{d.words} <span className="faint">{time(d.at)}</span></div>;
};
