import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { Preference } from '@reins/server/growth-types.js';
import { get, post, put } from './api.js';
import './memory-prefs.css';

const TEXT_MAX = 300;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "added 5 min ago": coarse on purpose. */
function ago(at: number): string {
  const min = Math.floor((Date.now() - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}

/** Preferences of one project (spec 11.2, 7.4): one line each, sent with every reply while memory is on. `onDone` is called after each change that reached the server. */
export function PreferencesTab({ cwd, fill, onDone }: { cwd: string; fill?: { text: string; from: { sessionId: string; seq: number } }; onDone?: () => void }): JSX.Element {
  const [rows, setRows] = useState<Preference[]>();
  const [max, setMax] = useState(50);
  const [more, setMore] = useState(false);   // "Hidden too"
  const [text, setText] = useState(fill?.text ?? '');
  const [from, setFrom] = useState(fill?.from);
  const [editing, setEditing] = useState<{ id: string; text: string }>();
  const [words, setWords] = useState('');
  const [reload, setReload] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  // Where focus goes when the control that had it unmounts: the empty box, or the Edit button of a preference id. Applied once the target is drawn.
  const back = useRef<string | undefined>(undefined);
  useEffect(() => {
    const el = back.current === undefined ? null : back.current === '' ? box.current : document.querySelector<HTMLElement>(`button[data-edit="${back.current}"]`);
    if (el) { el.focus(); back.current = undefined; }
  });
  useEffect(() => {
    if (!fill) return;
    setText(fill.text); setFrom(fill.from); back.current = '';
  }, [fill]);

  useEffect(() => {
    let live = true;
    get<{ preferences: Preference[]; max: number }>(`/api/memory/preferences?cwd=${encodeURIComponent(cwd)}${more ? '&hidden=1' : ''}`).then((r) => {
      if (!live) return;
      setRows(r.preferences); setMax(r.max); setWords('');
    }, (e) => { if (live) { setRows(undefined); setWords(say(e)); } });
    return () => { live = false; };
  }, [cwd, more, reload]);

  const [added, setAdded] = useState(false);   // "Added." for a moment after the Add
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(false), 3000);
    return () => clearTimeout(t);
  }, [added]);

  const changed = () => { setReload((n) => n + 1); onDone?.(); };
  const add = async () => {
    try {
      await post('/api/memory/preferences', { cwd, text, ...(from ? { from } : {}) });
      setText(''); setFrom(undefined); back.current = ''; setAdded(true); changed();
    } catch (e) { setWords(say(e)); }
  };
  const save = async (p: Preference, next: string) => {
    back.current = p.id;
    if (next !== p.text) {
      try { await put(`/api/memory/preferences/${p.id}`, { cwd, text: next }); } catch (e) { back.current = undefined; setWords(say(e)); return; }   // the box stays open with the typed text
      changed();
    }
    setEditing(undefined);
  };
  const hide = async (p: Preference, hidden: boolean) => {
    try {
      await post(`/api/memory/preferences/${p.id}/hide`, { cwd, hidden });
      if (hidden && !more) back.current = '';
      changed();
    } catch (e) { setWords(say(e)); }
  };

  const shown = (rows ?? []).filter((p) => !p.hidden).length;
  return (
    <div className="memp-prefs">
      {from && <p className="hint">From your message. Change it if you like, then press Add.</p>}
      <form className="memp-add" onSubmit={(e) => { e.preventDefault(); if (text.trim() !== '') void add(); }}>
        <input ref={box} aria-label="Add a preference" placeholder="Add a preference..." maxLength={TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={text.trim() === ''}>Add</button>
      </form>
      {added && <p role="status" className="hint">Added.</p>}
      {words !== '' && <p role="alert" className="bad">{words}</p>}
      {rows && rows.length === 0 && <p className="hint">No preferences yet. Add one, or use "Make this a preference" on a message you sent.</p>}
      {rows && rows.length > 0 && (
        <ul aria-label="Preferences" className="memp-preflist">
          {rows.map((p) => (
            <li key={p.id} className="memp-pref">
              {editing?.id === p.id ? (
                <input
                  aria-label="Edit preference" className="memp-pref-edit" maxLength={TEXT_MAX} autoFocus value={editing.text}
                  onChange={(e) => setEditing({ id: p.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); if (editing.text.trim() !== '') void save(p, editing.text); }
                    else if (e.key === 'Escape') { e.stopPropagation(); back.current = p.id; setEditing(undefined); }
                  }}
                />
              ) : <span className="memp-pref-text">{p.text}</span>}
              {p.hidden && <span className="memp-tag">Hidden</span>}
              <span className="memp-where">{`added ${ago(p.createdAt)}`}</span>
              {editing?.id !== p.id && <button type="button" data-edit={p.id} onClick={() => setEditing({ id: p.id, text: p.text })}>Edit</button>}
              {editing?.id !== p.id && <button type="button" onClick={() => void hide(p, !p.hidden)}>{p.hidden ? 'Show again' : 'Hide'}</button>}
            </li>
          ))}
        </ul>
      )}
      <div className="memp-row">
        <label className="memp-inline"><input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} /> Hidden too</label>
        <span className="hint">{`${shown} of ${max}`}</span>
      </div>
      {more && <p className="hint">Hidden preferences are not sent. Show them again any time.</p>}
      <p className="hint">Preferences are kept per project.</p>
    </div>
  );
}
