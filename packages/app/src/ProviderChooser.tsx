import { useState, type ReactNode } from 'react';
import { ApiError, post } from './api.js';
import { installIds, needsLine, preTicked, resultLine, type ChooserEntry, type InstallResult } from './firstRunCards.js';
import { cx } from './generic.js';

/** The providers Reins can install (Settings > Providers, in a closed "Add a provider"): tick some, press Install. */
export function ProviderChooser({ cards, onInstalled }: { cards: ChooserEntry[]; onInstalled: () => void }): ReactNode {
  const [ticked, setTicked] = useState(() => preTicked(cards));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [results, setResults] = useState<InstallResult[]>([]);
  const toggle = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  async function install() {
    setBusy(true);
    setProblem('');
    try {
      const r = await post<{ results: InstallResult[] }>('/api/mods/install', { ids: installIds(cards, ticked) });
      setResults(r.results);
      setTicked((t) => t.filter((id) => !r.results.some((x) => x.ok && x.id === id)));
      if (r.results.some((x) => x.ok)) onInstalled();
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const none = ticked.length === 0;
  return (
    <section aria-label="Add a provider">
      <h3>Add a provider</h3>
      <ul className="plist">
        {cards.map((c) => (
          <li key={c.id} className={cx('prow', 'card', ticked.includes(c.id) && 'on')} data-id={c.id}>
            <label className="phead">
              <input type="checkbox" checked={ticked.includes(c.id)} onChange={() => toggle(c.id)} />
              <b>{c.label}</b> <code>{c.id}</code>
              {c.untested && <span className="badge">untested</span>}
            </label>
            {c.description && <div>{c.description}</div>}
            <div className="pmeta">{[c.host, needsLine(c)].filter(Boolean).join(' . ')}</div>
          </li>
        ))}
      </ul>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {results.length > 0 && (
        <ul className="plist" aria-label="Install results">
          {results.map((r) => <li key={r.id} className={r.ok ? 'pmsg' : 'ferr'} role="status">{resultLine(r)}</li>)}
        </ul>
      )}
      <div className="pactions">
        <button className="primary" disabled={busy || none} onClick={() => void install()}>Install</button>
      </div>
      {none && !busy && <p className="hint">Tick a provider to install it.</p>}
    </section>
  );
}
