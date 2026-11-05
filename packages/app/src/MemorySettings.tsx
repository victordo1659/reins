import { useEffect, useState } from 'react';
import type { MemoryView } from '@reins/server/memory.js';
import { ApiError, get, post, put } from './api.js';
import './memory-controls.css';
import './memory-settings.css';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** The core numbers: the key, its label. The words of a refusal come from the server. */
const NUMBERS = [
  ['memory.turnTokens', 'Tokens per reply'],
  ['memory.recallItems', 'Notes per reply'],
  ['memory.alwaysTokens', 'Standing tokens'],
] as const;

/** Settings > Memory. Everything below the app's own labels is read from GET /api/memory. */
export function MemorySettings() {
  const [view, setView] = useState<MemoryView | undefined>();
  const [problem, setProblem] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ words: string; lines?: string[] } | undefined>();
  const load = async () => {
    try { setView(await get<MemoryView>('/api/memory')); } catch (e) { setProblem(sayErr(e)); }
  };
  useEffect(() => { void load(); }, []);
  if (!view) return problem ? <p className="ferr" role="alert">{problem}</p> : null;

  const save = async (key: string, value: unknown) => {
    // shown at once; the reload below puts the server's value back when the server refused
    setView((v) => v && (key.startsWith('memory.')
      ? { ...v, ...(key === 'memory.on' ? { on: value as boolean } : {}), core: { ...v.core, [key.slice(7)]: value } }
      : { ...v, settings: v.settings.map((s) => (`${v.backend?.id}.${s.key}` === key ? { ...s, value: value as boolean | string } : s)) }));
    try { await put('/api/memory/settings', { key, value }); setProblem(''); } catch (e) { setProblem(sayErr(e)); }
    setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
    await load();
  };
  const act = async (id: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    try {
      // the stored program path lives in the core store: a backend cannot clear it, so choosing `bundled` clears it here first
      if (id === 'bundled' && view.backend) await put('/api/memory/settings', { key: `${view.backend.id}.program`, value: '' });
      setResult(await post<{ words: string; lines?: string[] }>(`/api/memory/actions/${id}`, view.cwd ? { cwd: view.cwd } : {}));
      setProblem('');
    } catch (e) { setProblem(sayErr(e)); }
    await load();
  };

  const b = view.backend;
  const set = (key: string) => view.settings.find((s) => s.key === key);
  const header = !b ? (view.words ?? '') : view.health ? [b.label, view.health.state, view.health.version].filter(Boolean).join(' . ') : b.label;
  const shown = view.settings.filter((s) => !s.shownWith || Boolean(set(s.shownWith)?.value));
  const broken = view.health?.state === 'error';
  return (
    <section className="mset" aria-label="Memory">
      <h3>Memory</h3>
      <div className="mset-head">
        <label><input type="checkbox" checked={view.on} onChange={(e) => void save('memory.on', e.target.checked)} /> Remember and recall for me</label>
        {!view.on && <span className="hint">Off</span>}
      </div>
      <p className="mset-what">Reins recalls a few short notes before each reply and writes one when a playbook finishes well. You see both in the chat.</p>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {view.on && (
        <>
          <div className="mset-fields">
            {NUMBERS.map(([key, label]) => (
              <label key={key} className="ffield">{label}
                <input type="number" aria-label={label} value={drafts[key] ?? String(view.core[key.slice(7) as keyof typeof view.core])}
                  onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                  onBlur={() => { if (drafts[key] !== undefined) void save(key, Number(drafts[key])); }} />
              </label>
            ))}
          </div>
          <label><input type="checkbox" checked={view.core.storeRuns} onChange={(e) => void save('memory.storeRuns', e.target.checked)} /> Write a note when a playbook finishes well</label>
          <div className="mset-backend">
            <div className="mset-bhead">{header}</div>
            {view.health?.words && <p className={broken ? 'bad' : 'hint'}>{view.health.words}</p>}
            {b && shown.map((s) => {
              const key = `${b.id}.${s.key}`;
              const off = broken && s.type !== 'path';   // a path can still be fixed; the rest cannot work now
              return (
                <div className="mset-field" key={s.key}>
                  {s.type === 'boolean' && <label><input type="checkbox" disabled={off} checked={s.value === true} onChange={(e) => void save(key, e.target.checked)} /> {s.label}</label>}
                  {s.type === 'choice' && (
                    <label className="ffield">{s.label}
                      <select disabled={off} value={String(s.value)} onChange={(e) => void save(key, e.target.value)}>
                        {(s.choices ?? []).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
                    </label>
                  )}
                  {s.type === 'path' && (
                    <label className="ffield">{s.label}
                      <input type="text" value={drafts[key] ?? String(s.value)} placeholder={String(s.default)}
                        onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                        onBlur={() => { if (drafts[key] !== undefined) void save(key, drafts[key]); }} />
                    </label>
                  )}
                  {s.words && <span className="hint">{s.words}</span>}
                </div>
              );
            })}
            {view.lines.map((l, i) => <p key={i} className={l.tone === 'warn' ? 'mset-warn' : 'hint'}>{l.text}</p>)}
            {view.actions.length > 0 && (
              <div className="pactions">
                {view.actions.map((a) => <button key={a.id} onClick={() => void act(a.id, a.confirm)}>{a.label}</button>)}
              </div>
            )}
            {result && (
              <div className="mset-box" role="status">
                <p>{result.words}</p>
                {result.lines && <pre>{result.lines.join('\n')}</pre>}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}