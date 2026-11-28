import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, del, get, post, put } from './api.js';
import { cx } from './generic.js';
import { OptionPicker } from './OptionPicker.js';
import { McpForm } from './McpFormView.js';
import { GlyphContext, ModIcon, Row, type KindRow } from './Providers.js';
import { nextDefault, usedBy, type Served } from './providersStatus.js';
import type { ModsData } from './settings/index.js';
import { cardsOf, grouped, inTab, kindNav, matches, pillOf, resultLine, sourceLine, type Card, type InstallResult, type Tab } from './store.js';
import './modstore.css';

const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const url = (id: string) => `/api/mods/${encodeURIComponent(id)}`;
/** The kind the Add MCP server form makes; the button shows when the server lists it. */
const MCP_KIND = 'mcp-server';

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

/** One compact row: the tile, the name, one line of description, the status pill, and Add when the mod is not installed. A click on the row opens its detail. */
function Item({ card, welcome, selected, served, busy, onPick, onAdd }: { card: Card; welcome: boolean; selected: boolean; served?: Served; busy: boolean; onPick: () => void; onAdd: () => void }) {
  const pill = pillOf(card, served);
  return (
    <li className={cx('mrow', selected && 'sel')} data-id={card.id}>
      <button type="button" className="mpick" aria-pressed={selected} onClick={onPick}>
        <ModIcon id={card.id} icon={card.icon} label={card.label} kind={card.kind} />
        <span className="mtext"><b className="mname">{card.label}</b><span className="mdesc">{card.description}</span></span>
        {pill && <span className={cx('mpill', pill.tone)}>{pill.text}</span>}
      </button>
      {!card.installed ? <button type="button" className="primary" disabled={busy} onClick={onAdd}>Add</button> : welcome ? <span className="mpill">Added</span> : null}
    </li>
  );
}

/** The detail pane: the big tile, what the mod is, what it needs, its status and default model, and its actions (an installed one is the `Row` actions; an available one has Add). */
function Detail({ card, all, mods, kindLabel, busy, add, reload, customize }: {
  card: Card; all: Card[]; mods: ModsData; kindLabel: string; busy: boolean; add: (id: string) => void; reload: () => Promise<void>; customize?: (file: string) => void;
}) {
  const [sure, setSure] = useState(false);
  const [bad, setBad] = useState('');
  const row = card.row;
  const e = card.entry;
  const pill = pillOf(card, mods.served[card.id]);
  const needs = card.requires.map((id) => all.find((x) => x.id === id)?.label ?? id).join(', ');
  const models = card.installed && row && Array.isArray(row.manifest?.models) ? (row.manifest.models as Array<{ id: string; label?: string }>).map((m) => ({ id: m.id, label: m.label || m.id })) : [];
  const chosen = typeof row?.manifest?.defaultModel === 'string' ? row.manifest.defaultModel : '';
  // A built-in's model is chosen in the chat; the manifest of one the user owns (or took from the catalog) can name another default.
  const setModel = (v: string) => void put(url(card.id), { defaultModel: v }).then(reload, (x) => setBad(sayErr(x)));
  const deletable = !card.installed && row !== undefined && !row.bundled;
  const toolNames = row?.status?.tools ?? [];
  return (
    <aside className="mdetail" aria-label={`${card.label} details`}>
      <ModIcon id={card.id} icon={card.icon} label={card.label} kind={card.kind} big />
      <h3>{card.label}</h3>
      <div className="meta">{[kindLabel, card.version && `v${card.version}`, sourceLine(card)].filter(Boolean).join(' · ')}</div>
      {card.description && <p>{card.description}</p>}
      <dl>
        {needs && <><dt>Needs</dt><dd>{needs}</dd></>}
        {e && <><dt>Address</dt><dd>{e.host}</dd><dt>Key</dt><dd>{e.keyEnv.length ? e.keyEnv.join(' or ') : 'none needed'}</dd></>}
        {pill && <><dt>Status</dt><dd>{pill.text}</dd></>}
        {row?.trustLines && row.trustLines.length > 0 && <dd className="mlines">{row.trustLines.map((l, i) => <code key={i} className="mline">{l}</code>)}</dd>}
        {toolNames.length > 0 && <><dt>Tools</dt><dd>{toolNames.join(', ')}</dd></>}
        {models.length > 0 && <><dt>Model</dt><dd>{row?.bundled ? models.find((m) => m.id === chosen)?.label ?? chosen : <OptionPicker label="Default model" options={models} value={chosen} onChange={setModel} />}</dd></>}
        <dt>Id</dt><dd>{card.id}</dd>
      </dl>
      {row && row.problems.length > 0 && <ul className="mproblems" aria-label="Problems">{row.problems.map((p, i) => <li key={i} className="ferr">{p}</li>)}</ul>}
      {card.installed && row
        ? <Row pane row={row} used={usedBy(mods.rows, card.id)} served={mods.served[card.id]} next={nextDefault(mods.rows, card.id, mods.defaultProvider)} reload={reload} customize={customize} />
        : (
          <div className="acts">
            <button type="button" className="primary" disabled={busy} onClick={() => add(card.id)}>Add</button>
            {deletable && !sure && <button type="button" className="danger" onClick={() => setSure(true)}>Remove</button>}
          </div>
        )}
      {deletable && sure && (
        <div className="pconfirm" role="alert">
          Remove {card.label}? Its files are deleted. Export it first to keep a copy.
          <button type="button" className="danger" onClick={() => void del(url(card.id)).then(reload, (x) => { setSure(false); setBad(sayErr(x)); })}>{`Remove ${card.label}`}</button>
          <button type="button" onClick={() => setSure(false)}>Keep</button>
        </div>
      )}
      {bad && <p className="pmsg bad" role="status">{bad}</p>}
    </aside>
  );
}

/**
 * The Marketplace: tabs Installed and Browse, a kind list on the left, one compact row per mod, and the detail of the picked one on the right.
 * `welcome`: no tabs and no kind list, providers only, the installed ones first and marked Added. `title` and `onClose` draw the dialog's own header parts;
 * without `onClose` it sits inline (Settings > Mods). `onChanged` runs after every add or remove, once the lists are read again.
 */
export function ModStore({ mods, welcome = false, title, onClose, customize, onChanged, open }: {
  mods: ModsData; welcome?: boolean; title?: string; onClose?: () => void; customize?: (file: string) => void; onChanged?: () => void; /** The id whose detail starts open. */ open?: string;
}): ReactNode {
  const [tab, setTab] = useState<Tab>('installed');
  const [kind, setKind] = useState('provider');
  const [text, setText] = useState('');
  const [sel, setSel] = useState<string | null>(open ?? null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState('');
  const [results, setResults] = useState<InstallResult[]>([]);
  const reload = async () => { await mods.reload(); onChanged?.(); };

  const all = cardsOf(mods.rows, mods.chooser);
  const pool = welcome ? all.filter((c) => c.kind === 'provider') : all.filter((c) => inTab(c, tab));
  const nav = kindNav(pool, mods.kinds);
  const now = kind === 'all' || nav.some((k) => k.id === kind) ? kind : 'all';
  // A search looks through every kind of the tab; the kind list narrows only when nothing is typed.
  const shown = pool.filter((c) => matches(c, text) && (welcome || text.trim() !== '' || now === 'all' || c.kind === now));
  const sections = grouped(welcome ? [...shown.filter((c) => c.installed), ...shown.filter((c) => !c.installed)] : shown, mods.kinds);
  const picked = sel === null ? undefined : all.find((c) => c.id === sel);
  const glyphs = Object.fromEntries(mods.kinds.flatMap((k) => (k.glyph ? [[k.id, k.glyph]] : [])));
  const go = (t: Tab) => { setTab(t); setKind('provider'); setSel(null); };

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
    <GlyphContext.Provider value={glyphs}>
      <section className={cx('mstore', onClose === undefined && !welcome && 'inline')} aria-label="Mods">
        <header className="mhead">
          {title && <h2>{title}</h2>}
          {!welcome && (
            <div className="mtabs" role="tablist" aria-label="Show">
              {(['installed', 'browse'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => go(t)}>
                  {t === 'installed' ? 'Installed' : 'Browse'}<span className="n">{all.filter((c) => inTab(c, t)).length}</span>
                </button>
              ))}
            </div>
          )}
          <input className="msearch" type="search" aria-label="Search mods" placeholder="Search mods" value={text} onChange={(e) => setText(e.target.value)} />
          {!welcome && mods.kinds.some((k) => k.id === MCP_KIND) && <button type="button" onClick={() => setAdding(true)}>Add MCP server</button>}
          {onClose && <button type="button" className="mx" aria-label="Close" onClick={onClose}>×</button>}
        </header>
        {problem && <p className="ferr" role="alert">{problem}</p>}
        {results.length > 0 && (
          <ul className="mresults" aria-label="Add results">
            {results.map((r) => <li key={r.id} className={r.ok ? 'pmsg' : 'ferr'} role="status">{resultLine(r)}</li>)}
          </ul>
        )}
        <div className={cx('mbody', welcome && 'solo', picked && 'open')}>
          {!welcome && (
            <nav aria-label="Kinds">
              <button type="button" aria-current={now === 'all'} onClick={() => setKind('all')}>All<span className="c">{pool.length}</span></button>
              {nav.map((k) => <button key={k.id} type="button" aria-current={now === k.id} onClick={() => setKind(k.id)}><span>{k.label}</span><span className="c">{k.count}</span></button>)}
            </nav>
          )}
          {adding ? <div className="mlist"><McpForm onDone={() => { setAdding(false); setTab('installed'); setKind(MCP_KIND); void reload(); }} onCancel={() => setAdding(false)} /></div> : <div className="mlist">
            {!mods.loaded ? <p className="hint">Loading...</p> : sections.length === 0 ? <p className="hint">{pool.length === 0 && !welcome ? (tab === 'installed' ? 'Nothing is installed.' : 'Everything is installed.') : 'No mod matches.'}</p> : sections.map((g) => (
              <section key={g.id} aria-label={g.label}>
                <h4 className="sec">{g.label}</h4>
                <ul aria-label={`${g.label} list`}>
                  {g.cards.map((c) => <Item key={c.id} card={c} welcome={welcome} selected={sel === c.id} served={mods.served[c.id]} busy={busy} onPick={() => setSel(sel === c.id ? null : c.id)} onAdd={() => void add(c.id)} />)}
                </ul>
              </section>
            ))}
          </div>}
          {picked && <Detail key={picked.id} card={picked} all={all} mods={mods} kindLabel={mods.kinds.find((k) => k.id === picked.kind)?.label ?? picked.kind} busy={busy} add={(id) => void add(id)} reload={reload} customize={customize} />}
        </div>
      </section>
    </GlyphContext.Provider>
  );
}

const OPEN = 'reins:marketplace';
/** Opens the Marketplace dialog (the one `MarketplaceDialog` mounted in the app draws). Any button can call it. */
export const openMarketplace = (): void => { window.dispatchEvent(new Event(OPEN)); };

function MarketplaceBody({ title, onClose, onChanged }: { title: string; onClose: () => void; onChanged?: () => void }) {
  const { problem, ...mods } = useModsData();
  return (
    <>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <ModStore mods={mods} title={title} onClose={onClose} {...(onChanged ? { onChanged } : {})} />
    </>
  );
}

/** The Marketplace in a native dialog. Nothing is read from the server until it is open. */
export function Marketplace({ open, onClose, title = 'Marketplace', onChanged }: { open: boolean; onClose: () => void; title?: string; onChanged?: () => void }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="marketplace" aria-label={title} onClose={onClose}>
      {open && <MarketplaceBody title={title} onClose={onClose} onChanged={onChanged} />}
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
  return <Marketplace open={open} onClose={() => setOpen(false)} {...(onChanged ? { onChanged } : {})} />;
}
