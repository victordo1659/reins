import { useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { MemoryRow } from '@reins/server/memory.js';
import { post } from '../api.js';
import type { Ctx } from '../rows.js';
import '../memory-row.css';

export const type = 'memory';

/** The one quiet line of a memory row (spec 4.5). */
export function memoryText(d: MemoryRow): string {
  const first = d.items?.[0];
  const n = d.items?.length ?? 0;
  if (d.op === 'feedback') return `Marked ${d.useful ? 'useful' : 'not useful'}: ${first?.title ?? ''}`;
  const p = d.prefs ?? 0;
  const prefs = `${p} preference${p === 1 ? '' : 's'}`;
  if (d.error !== undefined) return `Memory failed: ${d.error}${p ? `; sent ${prefs}` : ''}`;
  if (d.skipped !== undefined) return (d.op === 'store' ? `Not remembered: ${d.skipped}` : `No memory for this reply: ${d.skipped}`) + (p ? `; sent ${prefs}` : '');
  if (d.op === 'store') return d.by === 'reins' ? `Remembered: ${first?.title ?? ''}` : `${d.agent ?? 'The agent'} wrote to memory (${d.tool})`;
  if (d.op === 'recall') {
    if (n > 0) return `Recalled ${n} note${n === 1 ? '' : 's'}, ${d.tokens} tokens, ${d.ms} ms${p ? `, ${prefs}` : ''}`;
    return p ? `Sent ${prefs}, ${d.tokens} tokens` : 'No notes for this';
  }
  return `Memory ${d.op}`;
}

/** Useful / Not useful for one note. A refused or failed POST is said quietly beside the buttons. */
function Feedback({ id, cwd, sessionId }: { id: string; cwd: string; sessionId: string }) {
  const [failed, setFailed] = useState(false);
  const send = (useful: boolean) => {
    setFailed(false);
    post(`/api/memory/items/${id}/feedback`, { cwd, useful, sessionId }).catch(() => setFailed(true));
  };
  return (
    <span className="mem-fb">
      <button type="button" onClick={() => send(true)}>Useful</button>
      <button type="button" onClick={() => send(false)}>Not useful</button>
      {failed && <span className="hint">Could not save</span>}
    </span>
  );
}

export const render = (row: LogRow, ctx: Ctx) => {
  const d = row.data as MemoryRow;
  const notes = d.items ?? [];
  const prefs = d.prefItems ?? [];
  return (
    <div className="row mem-row">
      {memoryText(d)}
      {(notes.length > 0 || prefs.length > 0) && (
        <details>
          <summary>{prefs.length === 0 ? 'Notes' : notes.length === 0 ? 'Preferences' : 'Notes and preferences'}</summary>
          {prefs.length > 0 && <ul className="mem-list">{prefs.map((p) => <li key={p.id}>{p.title}</li>)}</ul>}
          {notes.length > 0 && (
            <ul className="mem-list">
              {notes.map((it, i) => {
                const id = it.id;
                return (
                  <li key={id ?? i}>
                    <span className="mem-kind">{it.kind}</span> {it.title}{id !== undefined && <code> {id}</code>}
                    {d.feedback && id !== undefined && <Feedback id={id} cwd={ctx.sess.cwd} sessionId={ctx.sess.id} />}
                  </li>
                );
              })}
            </ul>
          )}
        </details>
      )}
    </div>
  );
};
