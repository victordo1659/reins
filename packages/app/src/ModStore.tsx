import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, del, get, post } from './api.js';
import { cx } from './generic.js';
import { ModIcon, Row, type KindRow } from './Providers.js';
import { nextDefault, usedBy, type Served } from './providersStatus.js';
import type { ModsData } from './settings/index.js';
import { byKind, cardsOf, matches, needsLine, requiresLine, resultLine, sourceLine, type Card, type InstallResult } from './store.js';
import './modstore.css';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const url = (id: string) => `/api/mods/${encodeURIComponent(id)}`;

/** What `GET /api/mods` and `/api/state` say, read again after every change. `problem` is the words when a read failed. */
export function useModsData(): ModsData & { problem: string } {
  const [rows, setRows] = useState<KindRow[]>([]);
  const [kinds, setKinds] = useState<ModsData['kinds']>([]);
  const [chooser, setChooser] = useState<ModsData['chooser']>([]);
  const [loaded, setLoaded] = useState(false);
  const [secretsPath, setSecretsPath] = useState('');
  // Whether each provider is ready, in the server's words: the same answer the front door and the pickers show.
  const [served, setServed] = useState<Record<string, Served>>({});
  const [defaultProvider, setDefault] = useState('');
  const [problem, setProblem] = useState('');
  const reload = async () => {
    try {
      const r = await get<{ mods: KindRow[]; kinds?: ModsData['kinds']; secretsPath?: string; chooser?: ModsData['chooser'] }>('/api/mods');
      setRows(r.mods);
      setKinds(r.kinds ?? []);
      setChooser(r.chooser ?? []);
      setSecretsPath(r.secretsPath ?? '');
      setProblem('');
      const s = await get<{ defaultProvider?: string; providers?: Array<{ id: string; ready: boolean; words: string }> }>('/api/state');
      setServed(Object.fromEntries((s.providers ?? []).map((p) => [p.id, { ready: p.ready, words: p.words }])));
      setDefault(s.defaultProvider ?? '');
    } catch (e) {
      setProblem(sayErr(e));
    }
    setLoaded(true);
  };
  useEffect(() => { void reload(); }, []);
  return { rows, kinds, chooser, secretsPath, served, defaultProvider, loaded, reload, problem };
}

/** A card that is not installed: a catalog entry, or a mod that was removed. Add brings it in; a mod of the user's own that is off can also be deleted. */
function Available({ card, all, busy, add, reload }: { card: Card; all: Card[]; busy: boolean; add: (id: string) => void; reload: () => Promise<void> }) {
  const [sure, setSure] = useState(false);
  const [bad, setBad] = useState('');
  const e = card.entry;
  const deletable = card.row !== undefined && !card.row.bundled;
  const meta = [card.kind, card.version, sourceLine(card), requiresLine(card, all), e?.host, e ? needsLine(e) : ''].filter(Boolean).join(' · ');
  return (
    <li className="prow card" data-id={card.id}>
      <div className="phead">
        <ModIcon icon={card.icon} label={card.label} />
        <b>{card.label}</b> <code>{card.id}</code>
        {e?.untested && <span className="badge">untested</span>}
      </div>
      {card.description && <p className="pdesc">{card.description}</p>}
      <div className="pmeta">{meta}</div>
      <div className="pactions">
        <button className="primary" disabled={busy} onClick={() => add(card.id)}>Add</button>
        {deletable && !sure && <button className="danger" onClick={() => setSure(true)}>Remove</button>}
      </div>
      {sure && (
        <div className="pconfirm" role="alert">
          Remove {card.label}? Its files are deleted. Export it first to keep a copy.
          <button className="danger" onClick={() => void del(url(card.id)).then(reload, (x) => { setSure(false); setBad(sayErr(x)); })}>{`Remove ${card.label}`}</button>
          <button onClick={() => setSure(false)}>Keep</button>
        </div>
      )}
      {bad && <p className="pmsg bad" role="status">{bad}</p>}
    </li>
  );
}

/**
 * The Marketplace list: every mod as a card, installed or available, with a search, a kind filter and an Installed / Available filter.
 * `kind` and `status` are where the filters start; `installedProviders` is the welcome's second step (the installed providers' rows only, no filters).
 * `onChanged` runs after every add or remove, once the lists are read again.
 */
export function ModStore({ mods, kind = '', status = '', installedProviders = false, customize, onChanged }: {
  mods: ModsData; kind?: string; status?: 'installed' | 'available' | ''; installedProviders?: boolean; customize?: (file: string) => void; onChanged?: () => void;
}): ReactNode {
  const [text, setText] = useState('');
  const [kindIs, setKind] = useState(kind);
  const [statusIs, setStatus] = useState(status);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [results, setResults] = useState<InstallResult[]>([]);
  const reload = async () => { await mods.reload(); onChanged?.(); };

  const all = cardsOf(mods.rows, mods.chooser);
  const shown = byKind(all, mods.kinds).filter((c) => installedProviders
    ? c.installed && c.kind === 'provider'
    : matches(c, text) && (!kindIs || c.kind === kindIs) && (!statusIs || c.installed === (statusIs === 'installed')));

  async function add(id: string) {
    setBusy(true);
    setProblem('');
    try {
      const r = await post<{ results: InstallResult[] }>('/api/mods/install', { ids: [id] });
      setResults(r.results);
      await reload();
    } catch (e) {
      setProblem(sayErr(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mstore" aria-label="Mods">
      {!installedProviders && (
        <div className="mfilters">
          <input type="search" aria-label="Search mods" placeholder="Search mods" value={text} onChange={(e) => setText(e.target.value)} />
          <select aria-label="Kind" value={kindIs} onChange={(e) => setKind(e.target.value)}>
            <option value="">All kinds</option>
            {mods.kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
          <select aria-label="Show" value={statusIs} onChange={(e) => setStatus(e.target.value as typeof statusIs)}>
            <option value="">Installed and available</option>
            <option value="installed">Installed</option>
            <option value="available">Available</option>
          </select>
        </div>
      )}
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {results.length > 0 && (
        <ul className="plist" aria-label="Add results">
          {results.map((r) => <li key={r.id} className={r.ok ? 'pmsg' : 'ferr'} role="status">{resultLine(r)}</li>)}
        </ul>
      )}
      {!mods.loaded ? <p className="hint">Loading...</p> : shown.length === 0 ? <p className="hint">{installedProviders ? 'No provider is installed. Go back and add one.' : 'No mod matches.'}</p> : (
        <ul className={cx('plist', 'mlist')} aria-label="Mods list">
          {shown.map((c) => c.installed && c.row
            ? <Row fold key={c.id} row={c.row} used={usedBy(mods.rows, c.id)} served={mods.served[c.id]} next={nextDefault(mods.rows, c.id, mods.defaultProvider)} reload={reload} customize={customize} />
            : <Available key={c.id} card={c} all={all} busy={busy} add={(id) => void add(id)} reload={reload} />)}
        </ul>
      )}
    </section>
  );
}

const OPEN = 'reins:marketplace';
/** Opens the Marketplace dialog (the one `MarketplaceDialog` mounted in the app draws). Any button can call it. */
export const openMarketplace = (): void => { window.dispatchEvent(new Event(OPEN)); };

function MarketplaceBody({ title, intro, kind, onClose, onChanged, children }: { title: string; intro?: string; kind?: string; onClose: () => void; onChanged?: () => void; children?: ReactNode }) {
  const { problem, ...mods } = useModsData();
  return (
    <>
      <header className="phead2"><h2>{title}</h2><button onClick={onClose}>Close</button></header>
      {intro && <p className="hint">{intro}</p>}
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <ModStore mods={mods} kind={kind} {...(onChanged ? { onChanged } : {})} />
      {children}
    </>
  );
}

/**
 * The Marketplace in a native dialog. The welcome uses it too, with its own `title`, `intro` and `kind` (providers first), and its own
 * buttons as `children`. Nothing is read from the server until it is open.
 */
export function Marketplace({ open, onClose, title = 'Marketplace', intro, kind, onChanged, children }: {
  open: boolean; onClose: () => void; title?: string; intro?: string; kind?: string; onChanged?: () => void; children?: ReactNode;
}): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="marketplace" aria-label={title} onClose={onClose}>
      {open && <MarketplaceBody title={title} intro={intro} kind={kind} onClose={onClose} onChanged={onChanged} children={children} />}
    </dialog>
  );
}

/** Mount once in the app: it opens when `openMarketplace()` is called. `onChanged` runs after a mod is added or removed (the app reads its lists again). */
export function MarketplaceDialog({ onChanged }: { onChanged?: () => void }): ReactNode {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  return <Marketplace open={open} onClose={() => setOpen(false)} intro="Browse, add and remove mods." {...(onChanged ? { onChanged } : {})} />;
}
