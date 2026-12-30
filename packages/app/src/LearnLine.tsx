import { useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import { post } from './api.js';
import { say } from './appEvents.js';
import { useSaved } from './settings/Section.js';
import type { Sess } from './state.js';
import { undoneSeqs } from './skillSaves.js';

/** A "Learned ..." chat line with Undo. The `(Undo: /learned <code>)` tail is for places with no button. */
export function LearnLine({ row, sess }: { row: LogRow; sess: Sess }) {
  const d = row.data as { text: string; learn: string; rule?: string; scope?: 'user' | 'project' };
  const [saved, mark] = useSaved();
  const [draft, setDraft] = useState<{ words: string; check?: { command?: string; path?: string } } | null>(null);
  const [words, setWords] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const undone = done || undoneSeqs(sess.rows).has(row.seq);
  // The lesson is saved and in use already. Only words with a `command` or `path` can be blocked too; for others a rule would be the same words twice.
  const canBlock = /`[^`\n]*[^`\s][^`\n]*`/.test(d.rule ?? '');
  const undo = async () => {
    setBusy(true);
    setWords('');
    try { await post(`/api/learned/${d.learn}/undo`); setDone(true); } catch (e) { setWords(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  /** The words go to the checker for a check; the owner sees the draft before anything is saved. */
  const suggest = async () => {
    setBusy(true);
    try { const r = await post<{ check?: { command?: string; path?: string } }>('/api/rules/suggest', { text: d.rule }); setDraft({ words: d.rule!, ...(r.check ? { check: r.check } : {}) }); } catch (e) { say(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const save = async (withCheck: boolean) => {
    if (!draft) return;
    setBusy(true);
    try {
      await post('/api/rules', { words: draft.words, do: 'block', ...(d.scope === 'project' ? { folder: sess.cwd } : {}), ...(withCheck && draft.check ? { check: draft.check } : {}) });
      setDraft(null); mark();
    } catch (e) { say(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <div className="row skline learnline">
      <div className="muted">{d.text.replace(/\s*\(Undo: \/learned [0-9a-f]+\)$/, '')}{undone ? ' (undone)' : ''}</div>
      {!undone && <span className="sk-btns"><button type="button" onClick={() => void undo()} disabled={busy}>Undo</button>{canBlock && !draft && <button type="button" onClick={() => void suggest()} disabled={busy}>Make it a rule</button>}</span>}
      {draft && (
        <div className="learn-draft">
          <textarea aria-label="Rule words" value={draft.words} onChange={(e) => setDraft({ ...draft, words: e.target.value })} />
          {draft.check && <div className="muted">Check: {draft.check.command ?? draft.check.path}</div>}
          <span className="sk-btns">
            <button type="button" onClick={() => void save(false)} disabled={busy || !draft.words.trim()}>Save as rule</button>
            {draft.check && <button type="button" onClick={() => void save(true)} disabled={busy || !draft.words.trim()}>Save and block</button>}
            <button type="button" onClick={() => setDraft(null)} disabled={busy}>Cancel</button>
          </span>
        </div>
      )}
      <span className="hint" role="status">{saved ? 'Saved.' : ''}</span>
      {words && <div className="bad" role="alert">{words}</div>}
    </div>
  );
}
