// W57: an edit of an earlier message, on screen: the bar over the box while editing, and the one line that stands for what an edit folded away.
import { useMemo, type ReactNode } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { PointChoice, PointRow } from '@reins/server/safety-types.js';
import { cutsOf, inCut, liveRows, type Cut } from '../../server/src/live-rows.js';
import type { ParallelView } from './parallel.js';
import { runningHere } from './runningHere.js';
import { runView } from './runState.js';
import { mergeOutput, type Sess } from './state.js';
import './replaced.css';

export interface Fold extends Cut { rows: LogRow[]; messages: number }

const data = (r: LogRow) => (r.data ?? {}) as Record<string, unknown>;

/** The replaced ranges of a chat, ranges that touch as one; `to` is the message the fold sits before. */
export function foldsOf(rows: LogRow[]): Fold[] {
  const merged: Cut[] = [];
  for (const c of cutsOf(rows).sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && c.from <= last.to) last.to = Math.max(last.to, c.to);
    else merged.push({ ...c });
  }
  return merged.map((c) => {
    const hidden = rows.filter((r) => inCut([c], r.seq));
    // what reads as a message: the person's own, and the AI's words
    const messages = mergeOutput(hidden).filter((r) => r.type === 'message' || (r.type === 'engine' && data(r).type === 'text' && data(r).step === undefined)).length;
    return { ...c, rows: hidden, messages };
  });
}

/** What the bar says about the message at `seq`: the files later jobs changed, the background work a Send stops, the parallel runs it leaves going. */
export function editFacts(sess: Sess, runs: ParallelView[], seq: number) {
  const live = liveRows(sess.rows);
  const after = live.filter((r) => r.seq > seq);
  const points = after.filter((r) => r.type === 'point').map((r) => r.data as PointRow);
  const changed = new Set(points.flatMap((p) => p.files.map((f) => f.path)));
  // A job can leave no point row (the same failure twice): then the newest point before the message is one that failed, and the work after it is unseen.
  const before = live.filter((r) => r.type === 'point' && r.seq < seq).at(-1)?.data as PointRow | undefined;
  const missing = points.some((p) => p.before === undefined || p.truncated === true)
    || (!points.length && before !== undefined && before.before === undefined && after.some((r) => r.type === 'engine' && data(r).type === 'tool_call'));
  const target = points[0];
  // every Restore and Undo restore of a point logs `restored`: an odd number means the files are back
  const back = sess.rows.filter((r) => r.type === 'point_choice' && (r.data as PointChoice).id === target?.id && (r.data as PointChoice).to === 'restored').length % 2 === 1;
  const files = !back && (changed.size > 0 || missing)
    ? { ...(missing ? {} : { count: changed.size }), ...(target?.before === undefined ? {} : { point: target.id }) }
    : undefined;
  const at = sess.rows.find((r) => r.seq === seq)?.ts ?? Infinity;
  const started = new Set(sess.rows.filter((r) => r.type === 'bg_started' && r.seq >= seq).map((r) => data(r).bg));
  const stops = Object.entries(sess.bg ?? {}).filter(([id]) => started.has(id)).map(([, b]) => b.name);
  const goes = runningHere(sess, runView(sess), runs, false).filter((i) => i.source === 'parallel' && (i.since ?? 0) >= at).map((i) => i.name);
  return { files, stops, goes };
}

const fileWords = (count: number | undefined) => count === undefined ? 'Files changed since then. They stay as they are.'
  : count === 1 ? '1 file changed since then. It stays as it is.' : `${count} files changed since then. They stay as they are.`;

export function EditBar({ sess, runs, seq, onCancel, onRestore }: { sess: Sess; runs: ParallelView[]; seq: number; onCancel(): void; onRestore(point: string): void }) {
  const { files, stops, goes } = useMemo(() => editFacts(sess, runs, seq), [sess, runs, seq]);   // not again on every key press
  return (
    <div className="editbar" role="group" aria-label="Editing an earlier message">
      <div className="eb-line">
        <span>Editing an earlier message. The messages after it fold away and the AI no longer sees them.</span>
        <button type="button" className="chip" onClick={onCancel}>Cancel</button>
      </div>
      {files && (
        <div className="eb-line">
          <span>{fileWords(files.count)}{files.point === undefined && ' Reins has no restore point for them.'}</span>
          {files.point !== undefined && <button type="button" className="chip" onClick={() => onRestore(files.point!)}>Put files back...</button>}
        </div>
      )}
      {stops.length > 0 && <div className="eb-line">This also stops: {stops.join(', ')}.</div>}
      {goes.length > 0 && <div className="eb-line">Started after this message and still running: {goes.join(', ')}. It goes on.</div>}
    </div>
  );
}

/** "Earlier version · 6 messages · Show". The old rows are drawn (by the feed) only while it is open. */
export function FoldLine({ fold, open, onToggle, children }: { fold: Fold; open: boolean; onToggle(): void; children: () => ReactNode }) {
  return (
    <li className="sx-fold">
      <button type="button" className="fold-line" aria-expanded={open} onClick={onToggle}>
        Earlier version · {fold.messages} message{fold.messages === 1 ? '' : 's'} · {open ? 'Hide' : 'Show'}
      </button>
      {open && <ol className="fold-rows">{children()}</ol>}
    </li>
  );
}
