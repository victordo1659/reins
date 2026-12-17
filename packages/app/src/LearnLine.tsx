import { useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import { post } from './api.js';
import type { Sess } from './state.js';
import { undoneSeqs } from './skillSaves.js';

/** A "Learned ..." chat line with Undo. The `(Undo: /learned <code>)` tail is for places with no button. */
export function LearnLine({ row, sess }: { row: LogRow; sess: Sess }) {
  const d = row.data as { text: string; learn: string };
  const [words, setWords] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const undone = done || undoneSeqs(sess.rows).has(row.seq);
  const undo = async () => {
    setBusy(true);
    setWords('');
    try { await post(`/api/learned/${d.learn}/undo`); setDone(true); } catch (e) { setWords(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <div className="row skline learnline">
      <div className="muted">{d.text.replace(/\s*\(Undo: \/learned [0-9a-f]+\)$/, '')}{undone ? ' (undone)' : ''}</div>
      {!undone && <span className="sk-btns"><button type="button" onClick={() => void undo()} disabled={busy}>Undo</button></span>}
      {words && <div className="bad" role="alert">{words}</div>}
    </div>
  );
}
