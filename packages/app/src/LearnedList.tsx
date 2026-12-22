import { useEffect, useState } from 'react';
import type { Listed } from '@reins/server/learn-log.js';
import { when, why } from '../../server/src/learn-words.js';
import { get, post, put } from './api.js';
import { Card, Empty, PageSection } from './parts.js';
import { useSaved } from './settings/Section.js';

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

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
    <PageSection title="What Reins learned">
      {problem && <p role="alert" className="bad">{problem}</p>}
      {rows?.length === 0 && <Empty words="Nothing yet. When you correct Reins, what it learns shows here." />}
      {rows && rows.length > 0 && (
        <Card list>
          {rows.map((r) => (
            <li key={r.id} className="lrow memp-change">
              <span className="memp-when">{when(r.at)}</span>
              <div>
                <p className="memp-what">{r.what}</p>
                <p className="memp-why">{why({ by: r.by, kind: r.kind, signal: r.why?.signal, quote: r.why?.quote })}</p>
                {refused[r.id] && <p role="alert" className="bad">{refused[r.id]}</p>}
              </div>
              {r.undone !== undefined ? <span className="memp-undone">{`Undone ${when(r.undone)}`}</span>
                : r.undoable && <button type="button" onClick={() => void undo(r.id)}>Undo</button>}
            </li>
          ))}
        </Card>
      )}
    </PageSection>
  );
}

interface Learn { 'learn.on': boolean; 'learn.dayMax': number; 'learn.dayPasses': number; 'learn.dayUsd': number }
const SETTINGS_ROUTE = '/api/restore/settings';
const NUMBERS = [
  ['learn.dayMax', 'Most lessons a day (0 is no limit)', 0, 1000],
  ['learn.dayPasses', 'Most lesson checks a day (0 is no limit)', 0, 1000],
  ['learn.dayUsd', 'Most spend a day in $ (0 is no limit)', 0, 1000],
] as const;

/** The "Learning" group: the four `learn.*` settings. The words of a refusal come from the server. */
export function LearningSettings() {
  const [values, setValues] = useState<Learn>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [saved, mark] = useSaved();
  const load = () => get<Learn>(SETTINGS_ROUTE).then(setValues, (e) => setProblem(say(e)));
  useEffect(() => { void load(); }, []);
  const save = async (key: keyof Learn, value: boolean | number) => {
    try { await put(SETTINGS_ROUTE, { key, value }); setProblem(''); mark(); } catch (e) { setProblem(say(e)); }
    await load();   // puts the server's value back when it refused
    setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
  };
  return (
    <fieldset className="memp-learning">
      <legend>Learning</legend>
      {problem && <p role="alert" className="bad">{problem}</p>}
      {saved && <p className="hint" role="status">Saved.</p>}
      {values && (
        <div className="card memp-card">
          <label><input type="checkbox" checked={values['learn.on']} onChange={(e) => void save('learn.on', e.target.checked)} /> Learn from my corrections</label>
          <p className="memp-learning-what">After a chat, a small model reads only your messages and saves what you want done differently. It tells you in the chat, with Undo.</p>
          <div className="memp-learn-fields">
            {NUMBERS.map(([key, label, min, max]) => (
              <label key={key} className="memp-field">{label}
                <input type="number" min={min} max={max} aria-label={label} value={drafts[key] ?? String(values[key])}
                  onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                  onBlur={() => { const v = drafts[key]; if (v !== undefined && v.trim() !== '') void save(key, Number(v)); }} />
              </label>
            ))}
          </div>
        </div>
      )}
    </fieldset>
  );
}
