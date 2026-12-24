import { useEffect, useState, type ReactNode } from 'react';
import { useSaved } from './settings/Section.js';
import { ApiError, changeSetting, get, put } from './api.js';

type Rows = Record<string, Record<string, string>>;

// ponytail: no route lists the ready speech rows, so the voices go on both bundled Edge rows (the plain one and the uv one); list the rows when a third free one ships.
const SPEECH_ROWS = ['speech-edge', 'speech-edge-uv'];
const VOICES = [['vi', 'Voice (Vietnamese)'], ['en', 'Voice (English)']] as const;

/** The speed typed, as the number to save; undefined when it is not a number from 0.25 to 4 (the server's rule). */
export const speedFrom = (text: string): number | undefined => {
  const n = text.trim() === '' ? NaN : Number(text);
  return n >= 0.25 && n <= 4 ? n : undefined;
};

/** The `media.rows` value with one voice set on every Edge row, so the row that runs (Edge, or Edge through uv) says the same voice; an empty text removes it. */
export function withVoice(rows: Rows, name: 'vi' | 'en', text: string): Rows {
  const out: Rows = { ...rows };
  for (const id of SPEECH_ROWS) {
    const mine = { ...out[id] };
    if (text.trim()) mine[`voice.${name}`] = text.trim(); else delete mine[`voice.${name}`];
    if (Object.keys(mine).length) out[id] = mine; else delete out[id];
  }
  return out;
}

/** Settings > Mods > Speech, from the values of `GET /api/restore/settings`. `save` sends one key (a function changes what is stored now); the server's words answer a refused value. */
export function SpeechSettingsView({ values, save, saved }: { values: Record<string, unknown>; save: (key: string, value: unknown) => void; saved?: boolean }): ReactNode {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [wrong, setWrong] = useState('');
  const rows = (values['media.rows'] && typeof values['media.rows'] === 'object' ? values['media.rows'] : {}) as Rows;
  const drop = (k: string) => setDrafts((d) => { const { [k]: _gone, ...rest } = d; return rest; });
  return (
    <details className="sdetails" aria-label="Speech">
      <summary>Speech <span className="dword">{`Speed ${String(values['media.speed'] ?? 1)}`}</span></summary>
      <p className="hint">How Read aloud and the speak tool sound. Rows and keys are below. Edge is free and sends the text to Microsoft.</p>
      {saved && <p className="hint ssaved" role="status">Saved.</p>}
      <label className="ffield">Speech speed (0.25 to 4)
        <input type="number" step="0.05" min="0.25" max="4" aria-label="Speech speed" value={drafts['media.speed'] ?? String(values['media.speed'] ?? 1)}
          onChange={(e) => setDrafts((d) => ({ ...d, 'media.speed': e.target.value }))}
          onBlur={() => {
            const t = drafts['media.speed'];
            if (t === undefined) return;
            const n = speedFrom(t);
            if (n !== undefined) save('media.speed', n);
            setWrong(n === undefined && t.trim() ? `The speed was not changed: it goes from 0.25 to 4, and ${t.trim()} is outside that.` : '');
            drop('media.speed');
          }} />
      </label>
      {wrong && <p className="ferr" role="alert">{wrong}</p>}
      {VOICES.map(([name, label]) => {
        const k = `voice.${name}`;
        return (
          <label key={k} className="ffield">{label}
            <input type="text" aria-label={label} placeholder={name === 'vi' ? 'vi-VN-HoaiMyNeural' : 'en-US-AvaMultilingualNeural'} value={drafts[k] ?? rows[SPEECH_ROWS[0]!]?.[k] ?? rows[SPEECH_ROWS[1]!]?.[k] ?? ''}
              onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))}
              onBlur={() => {
                const t = drafts[k];
                if (t === undefined) return;
                save('media.rows', (now: Rows | undefined) => withVoice(now ?? {}, name, t));
                drop(k);
              }} />
          </label>
        );
      })}
    </details>
  );
}

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

export function SpeechSettings(): ReactNode {
  const [values, setValues] = useState<Record<string, unknown>>();
  const [problem, setProblem] = useState('');
  const [saved, mark] = useSaved();
  const load = () => Promise.resolve(get<Record<string, unknown>>('/api/restore/settings')).then(setValues, (e) => setProblem(sayErr(e)));
  useEffect(() => { void load(); }, []);
  const save = async (key: string, value: unknown) => {
    // shown at once; the reload puts the server's value back when it refused
    const change = typeof value === 'function' ? value as (now: unknown) => unknown : undefined;
    setValues((v) => v && { ...v, [key]: change ? change(v[key]) : value });
    try { await (change ? changeSetting(key, change) : put('/api/restore/settings', { key, value })); setProblem(''); mark(); } catch (e) { setProblem(sayErr(e)); }
    await load();
  };
  if (!values) return problem ? <p className="ferr" role="alert">{problem}</p> : null;
  return (
    <>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <SpeechSettingsView values={values} saved={saved} save={(k, v) => void save(k, v)} />
    </>
  );
}
