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
    <PageSection title="What Reins learned" {...(rows?.length ? { count: rows.length, fold: true } : {})}>
      {problem && <p role="alert" className="bad">{problem}</p>}
      {rows?.length === 0 && <Empty words="Nothing yet. When you correct Reins, what it learns shows here." />}
      {rows && rows.length > 0 && (
        <Card list>
          {rows.map((r) => (
            <li key={r.id} className="lrow memp-change">
              <span className="memp-when">{when(r.at)}</span>
              <div>
                <p className="memp-what">{r.what[0]?.toUpperCase()}{r.what.slice(1).replace(/ \([0-9a-f]{16}\)$/, '')}</p>
                <p className="memp-why">{why({ by: r.by, kind: '',   /* a note is undone here, so nothing says where */ signal: r.why?.signal, quote: r.why?.quote })}</p>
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

interface Learn { 'learn.on': boolean }
const SETTINGS_ROUTE = '/api/restore/settings';
/** The "Learning" group: the `learn.on` switch (its day limits are on Settings > Limits). The words of a refusal come from the server. */
export function LearningSettings() {
  const [values, setValues] = useState<Learn>();
  const [problem, setProblem] = useState('');
  const [saved, mark] = useSaved();
  const load = () => get<Learn>(SETTINGS_ROUTE).then(setValues, (e) => setProblem(say(e)));
  useEffect(() => { void load(); }, []);
  const save = async (key: keyof Learn, value: boolean) => {
    try { await put(SETTINGS_ROUTE, { key, value }); setProblem(''); mark(); } catch (e) { setProblem(say(e)); }
    await load();   // puts the server's value back when it refused
  };
  return (
    <fieldset className="memp-learning">
      <legend>Learning</legend>
      {problem && <p role="alert" className="bad">{problem}</p>}
      {saved && <p className="hint" role="status">Saved.</p>}
      {values && (
        <div className="memp-card">
          <label><input type="checkbox" checked={values['learn.on']} onChange={(e) => void save('learn.on', e.target.checked)} /> Learn from my corrections</label>
          <p className="memp-learning-what">After a chat, a small model reads only your messages and saves what you want done differently. It tells you in the chat, with Undo.</p>
        </div>
      )}
    </fieldset>
  );
}
