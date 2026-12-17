import { useEffect, useState, type ReactNode } from 'react';
import { useSaved } from './settings/Section.js';
import { get, put } from './api.js';

const KEY = 'discord.showReasoning';
const STATUS_KEY = 'discord.statusReactions';

export function DiscordSettingsView({ values, save, saved }: { values: Record<string, unknown>; save: (key: string, value: boolean) => void; saved?: boolean }) {
  return (
    <details className="sdetails" aria-label="Discord">
      <summary>Discord <span className="dword">{values[KEY] === true ? 'Reasoning shown' : 'Reasoning hidden'}</span></summary>
      <label>
        <input type="checkbox" checked={values[KEY] === true} onChange={(e) => save(KEY, e.target.checked)} /> Show reasoning in Discord threads
      </label>
      <p className="hint">Off: threads show replies, tools and notes only.</p>
      <label>
        <input type="checkbox" checked={values[STATUS_KEY] !== false} onChange={(e) => save(STATUS_KEY, e.target.checked)} /> Status reactions on your message (👀 🧠 🔧 ✅)
      </label>
      {saved && <p className="hint ssaved" role="status">Saved.</p>}
    </details>
  );
}

export function DiscordSettings(): ReactNode {
  const [values, setValues] = useState<Record<string, unknown>>();
  const [problem, setProblem] = useState('');
  const [saved, mark] = useSaved();
  const load = () => Promise.resolve(get<Record<string, unknown>>('/api/restore/settings')).then(setValues, (e) => setProblem((e as Error).message));
  useEffect(() => { void load(); }, []);
  const save = async (key: string, value: boolean) => {
    setValues((v) => v && { ...v, [key]: value });
    try { await put('/api/restore/settings', { key, value }); setProblem(''); mark(); } catch (e) { setProblem((e as Error).message); }
    await load();
  };
  if (!values) return problem ? <p className="ferr" role="alert">{problem}</p> : null;
  return (
    <>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <DiscordSettingsView values={values} saved={saved} save={(k, v) => void save(k, v)} />
    </>
  );
}
