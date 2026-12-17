import { useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import { ApiError, get, post } from './api.js';
import { diffLines } from './changes.js';
import { FileBody } from './FileViewer.js';
import type { Sess } from './state.js';
import { skillNote, skillWords, undoneSeqs, unifiedDiff } from './skillSaves.js';

type Change = { file: string; before: string | null; after: string | null; changed: boolean };

/** One saved or fixed skill in the chat, with Open (the file now), See changes (now against before) and Undo. A refusal is said in words under it. */
export function SkillLine({ row, sess, lead }: { row: LogRow; sess: Sess; lead?: string }) {
  const d = skillNote(row)!;
  const [show, setShow] = useState<'open' | 'diff'>();
  const [c, setC] = useState<Change>();
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const undone = undoneSeqs(sess.rows).has(row.seq);
  const path = `/api/sessions/${sess.id}/skill`;
  const learn = (row.data as { learn?: string }).learn;   // a change in the learn log has one Undo path
  const fail = (e: unknown) => setWords(e instanceof ApiError ? e.message : String(e));
  const view = async (to: 'open' | 'diff') => {
    if (show === to) { setShow(undefined); return; }
    setWords('');
    try { setC(await get<Change>(`${path}?seq=${row.seq}`)); setShow(to); } catch (e) { fail(e); }
  };
  const undo = async () => {
    setBusy(true);
    setWords('');
    try { await (learn ? post(`/api/learned/${learn}/undo`, {}) : post(path, { seq: row.seq })); setShow(undefined); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <div className="row skline">
      <div className="muted">{lead}{skillWords(d)}{undone ? ' (undone)' : ''}</div>
      {!undone && (
        <span className="sk-btns">
          <button onClick={() => void view('open')} aria-pressed={show === 'open'}>Open</button>
          <button onClick={() => void view('diff')} aria-pressed={show === 'diff'}>See changes</button>
          <button onClick={() => void undo()} disabled={busy || d.sha === undefined || (d.action === 'patch' && d.backup === undefined)} title={d.sha === undefined ? 'This save has no record of the file, so it cannot be undone here.' : undefined}>Undo</button>
        </span>
      )}
      {words && <div className="bad" role="alert">{words}</div>}
      {show === 'open' && c && (c.after === null ? <p className="hint">The file is gone.</p> : <FileBody reply={{ text: c.after }} cursors={[]} />)}
      {show === 'diff' && c && (() => {
        const text = unifiedDiff(c.before, c.after);
        return text ? <pre className="diff">{diffLines(text).map((l, i) => <div key={i} className={`dl ${l.cls}`}>{l.text || ' '}</div>)}</pre> : <p className="hint">No changes.</p>;
      })()}
    </div>
  );
}
