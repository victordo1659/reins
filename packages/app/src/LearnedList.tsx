import { useEffect, useState } from 'react';
import type { Listed } from '@reins/server/learn-log.js';
import { why } from '../../server/src/learn-words.js';
import { get, post, put } from './api.js';
import './memory-settings.css';

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
/** "Today 14:02" or "Dec 16 09:30", local time (as the server's /learned says it). */
export function learnedWhen(at: number, now = Date.now()): string {
  const d = new Date(at);
  const day = d.toDateString() === new Date(now).toDateString() ? 'Today' : `${MONTHS[d.getMonth()]} ${two(d.getDate())}`;
  return `${day} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "What Reins learned" on the Memory page: every change Reins made to itself, each with Undo. */
export function LearnedList() {
  const [rows, setRows] = useState<Listed[]>();
  const [refused, setRefused] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const load = () => get<{ changes: Listed[] }>('/api/learned?limit=50').then((r) => { setRows(r.changes); setProblem(''); }, (e) => setProblem(say(e)));
  useEffect(() => { void load(); }, []);
  const undo = async (id: string) => {
    setRefused((w) => ({ ...w, [id]: '' }));
    try { await post(`/api/learned/${id}/undo`); } catch (e) { setRefused((w) => ({ ...w, [id]: say(e) })); return; }
    await load();
  };
  return (
    <section className="mset" aria-label="What Reins learned">
      <h3>What Reins learned</h3>
      {problem && <p role="alert" className="bad">{problem}</p>}
      {rows?.length === 0 && <p className="hint">Nothing yet. When you correct Reins, what it learns shows here.</p>}
      {rows?.map((r) => (
        <div key={r.id} className="memp-detail">
          <p className="memp-text">{`${learnedWhen(r.at)}  ${r.what}`}</p>
          <p className="memp-meta">{why({ by: r.by, kind: r.kind, signal: r.why?.signal, quote: r.why?.quote })}</p>
          {r.undone !== undefined ? <p className="memp-meta">{`Undone ${learnedWhen(r.undone)}`}</p>
            : r.undoable && <div className="memp-row"><button type="button" onClick={() => void undo(r.id)}>Undo</button></div>}
          {refused[r.id] && <p role="alert" className="bad">{refused[r.id]}</p>}
        </div>
      ))}
      {rows && rows.length > 0 && <p className="hint">Memory changes made elsewhere are in the sections above.</p>}
    </section>
  );
}

interface Learn { 'learn.on': boolean; 'learn.dayMax': number; 'learn.dayPasses': number; 'learn.dayUsd': number }
const SETTINGS_ROUTE = '/api/restore/settings';
const NUMBERS = [
  ['learn.dayMax', 'Most lessons a day', 1, 50],
  ['learn.dayPasses', 'Most lesson checks a day', 1, 100],
  ['learn.dayUsd', 'Most spend a day ($)', 0, 10],
] as const;

/** The "Learning" group: the four `learn.*` settings. The words of a refusal come from the server. */
export function LearningSettings() {
  const [values, setValues] = useState<Learn>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const load = () => get<Learn>(SETTINGS_ROUTE).then(setValues, (e) => setProblem(say(e)));
  useEffect(() => { void load(); }, []);
  const save = async (key: keyof Learn, value: boolean | number) => {
    try { await put(SETTINGS_ROUTE, { key, value }); setProblem(''); } catch (e) { setProblem(say(e)); }
    await load();   // puts the server's value back when it refused
    setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
  };
  return (
    <fieldset className="mset-tidy">
      <legend>Learning</legend>
      {problem && <p role="alert" className="bad">{problem}</p>}
      {values && (
        <>
          <label><input type="checkbox" checked={values['learn.on']} onChange={(e) => void save('learn.on', e.target.checked)} /> Learn from my corrections</label>
          <p className="mset-what">After a chat, a small model reads only your messages and saves what you want done differently. It tells you in the chat, with Undo.</p>
          <div className="mset-fields">
            {NUMBERS.map(([key, label, min, max]) => (
              <label key={key} className="ffield">{label}
                <input type="number" min={min} max={max} aria-label={label} value={drafts[key] ?? String(values[key])}
                  onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                  onBlur={() => { const v = drafts[key]; if (v !== undefined && v.trim() !== '') void save(key, Number(v)); }} />
              </label>
            ))}
          </div>
        </>
      )}
    </fieldset>
  );
}
