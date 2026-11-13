import { useEffect, useState } from 'react';
import { ApiError, get } from '../api.js';
import { cardsOf, type ChooserEntry } from '../firstRunCards.js';
import type { KindRow } from '../Providers.js';
import type { Served } from '../providersStatus.js';
import { SECTIONS } from './index.js';
import './settings.css';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** The Settings page: a list of sections on the left, the open one on the right. `open` is the id from the address. */
export function Settings({ open, onOpen, onClose, folders }: { open: string | null; onOpen: (id: string) => void; onClose: () => void; folders: string[] }) {
  const [rows, setRows] = useState<KindRow[]>([]);
  const [kinds, setKinds] = useState<Array<{ id: string; label: string }>>([]);
  const [loaded, setLoaded] = useState(false);
  const [secretsPath, setSecretsPath] = useState('');
  const [cards, setCards] = useState<ChooserEntry[]>([]);
  // Whether each provider is ready, in the server's words: the same answer the front door and the pickers show.
  const [served, setServed] = useState<Record<string, Served>>({});
  const [problem, setProblem] = useState('');
  const reload = async () => {
    try {
      const r = await get<{ mods: KindRow[]; kinds?: Array<{ id: string; label: string }>; secretsPath?: string; chooser?: ChooserEntry[] }>('/api/mods');
      setRows(r.mods);
      setKinds(r.kinds ?? []);
      setCards(cardsOf(r.chooser ?? [], r.mods.filter((m) => m.kind === 'provider' && m.bundled).map((m) => m.id)));
      setSecretsPath(r.secretsPath ?? '');
      setProblem('');
      const s = await get<{ providers?: Array<{ id: string; ready: boolean; words: string }> }>('/api/state');
      setServed(Object.fromEntries((s.providers ?? []).map((p) => [p.id, { ready: p.ready, words: p.words }])));
    } catch (e) {
      setProblem(sayErr(e));
    }
    setLoaded(true);
  };
  useEffect(() => { void reload(); }, []);
  const cur = SECTIONS.find((s) => s.id === open) ?? SECTIONS[0]!;
  return (
    <main className="providers" aria-label="Settings">
      <header className="phead2"><h2>Settings</h2><button onClick={onClose}>Close</button></header>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <div className="sbody">
        <nav className="snav" aria-label="Settings sections">
          {SECTIONS.map((s) => <button key={s.id} type="button" aria-current={s.id === cur.id ? 'page' : undefined} onClick={() => onOpen(s.id)}>{s.label}</button>)}
        </nav>
        <div className="spane">
          <cur.Body mods={{ rows, kinds, secretsPath, cards, served, loaded, reload }} folders={folders} />
        </div>
      </div>
    </main>
  );
}
