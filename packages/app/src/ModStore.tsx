// What the Mods page (ModsPage.tsx) and the welcome share: the read of the list, the detail of one mod, and Add. The welcome's own list is here too.
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, del, get, post, put } from './api.js';
import { cx } from './generic.js';
import { OptionPicker } from './OptionPicker.js';
import { GlyphContext, ModIcon, Row, type KindRow } from './Providers.js';
import { isWire, nextDefault, usedBy, type Served } from './providersStatus.js';
import type { ModsData } from './settings/index.js';
import { cardsOf, grouped, matches, pillOf, resultLine, sourceLine, type Card, type InstallResult } from './store.js';
import './modstore.css';

export const sayErr = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
export const modUrl = (id: string) => `/api/mods/${encodeURIComponent(id)}`;

export const DISCARD = 'Discard unsaved changes?';
/** Tells App about a form's unsaved text, as the playbook editor does. The answer is asked before the form's own way out throws the text away. */
export function useUnsaved(dirty: boolean, onDirty?: (dirty: boolean) => void): () => boolean {
  useEffect(() => { onDirty?.(dirty); });
  useEffect(() => () => onDirty?.(false), []);
  return () => !dirty || window.confirm(DISCARD);
}

/** The last answer: a page that opens again shows it at once, and reads it anew behind. */
let last: Omit<ModsData, 'reload'> = { rows: [], kinds: [], chooser: [], secretsPath: '', served: {}, defaultProvider: '', loaded: false };
/** What `GET /api/mods` and `/api/state` say, read again after every change. `problem` is the words when a read failed. */
export function useModsData(): ModsData & { problem: string; fresh: boolean } {
  const [data, setData] = useState(last);
  const [problem, setProblem] = useState('');
  const [fresh, setFresh] = useState(false);   // read since this page opened, not the kept answer
  const reload = async () => {
    try {
      const [r, s] = await Promise.all([
        get<{ mods: KindRow[]; kinds?: ModsData['kinds']; secretsPath?: string; chooser?: ModsData['chooser'] }>('/api/mods'),
        get<{ defaultProvider?: string; providers?: Array<{ id: string; ready: boolean; words: string }> }>('/api/state'),
      ]);
      last = {
        rows: r.mods, kinds: r.kinds ?? [], chooser: r.chooser ?? [], secretsPath: r.secretsPath ?? '', loaded: true,
        // Whether each provider is ready, in the server's words: the same answer the front door and the pickers show.
        served: Object.fromEntries((s.providers ?? []).map((p) => [p.id, { ready: p.ready, words: p.words }])), defaultProvider: s.defaultProvider ?? '',
      };
      setData(last);
      setProblem('');
    } catch (e) {
      setProblem(sayErr(e));
      setData((d) => ({ ...d, loaded: true }));
    }
    setFresh(true);
  };
  useEffect(() => { void reload(); }, []);
  return { ...data, reload, problem, fresh };
}

/** Add one mod, then read the lists again. `results` are the server's answers, `failed` the words when the request itself failed. */
export function useAdd(reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [results, setResults] = useState<InstallResult[]>([]);
  const add = async (id: string) => {
    setBusy(true);
    setFailed('');
    try {
      const r = await post<{ results: InstallResult[] }>('/api/mods/install', { ids: [id] });
      setResults(r.results);
      await reload();
    } catch (e) {
      setFailed(sayErr(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, failed, setFailed, results, add };
}

export function AddResults({ results }: { results: InstallResult[] }) {
  if (!results.length) return null;
  return (
    <ul className="mresults" aria-label="Add results">
      {results.map((r) => <li key={r.id} className={r.ok ? 'pmsg' : 'ferr'} role="status">{resultLine(r)}</li>)}
    </ul>
  );
}

export const glyphsOf = (kinds: ModsData['kinds']) => Object.fromEntries(kinds.flatMap((k) => (k.glyph ? [[k.id, k.glyph]] : [])));

/** What the mod is, what it needs, its status and default model, and its actions (an installed one is the `Row` actions; an available one has Add). `titled`: the page's own title already names it. */
export function Detail({ card, all, mods, busy, add, reload, customize, titled, switched }: {
  card: Card<KindRow>; all: Card<KindRow>[]; mods: ModsData; busy: boolean; add: (id: string) => void; reload: () => Promise<void>; customize?: (file: string) => void; titled?: boolean;
  /** The page shows this mod's switch, so there is no Add or Remove here. */
  switched?: boolean;
}) {
  const [sure, setSure] = useState(false);
  const [bad, setBad] = useState('');
  const row = card.row;
  const e = card.entry;
  const pill = pillOf(card, mods.served[card.id]);
  const kindLabel = mods.kinds.find((k) => k.id === card.kind)?.label ?? card.kind;
  const needs = card.requires.map((id) => all.find((x) => x.id === id)?.label ?? id).join(', ');
  const models = card.installed && row && Array.isArray(row.manifest?.models) ? (row.manifest.models as Array<{ id: string; label?: string }>).map((m) => ({ id: m.id, label: m.label || m.id })) : [];
  const chosen = typeof row?.manifest?.defaultModel === 'string' ? row.manifest.defaultModel : '';
  // A built-in's model is chosen in the chat; the manifest of one the user owns (or took from the catalog) can name another default.
  const setModel = (v: string) => void put(modUrl(card.id), { defaultModel: v }).then(reload, (x) => setBad(sayErr(x)));
  const deletable = !card.installed && row !== undefined && !row.bundled;
  const toolNames = row?.status?.tools ?? [];
  return (
    <aside className="mdetail" aria-label={`${card.label} details`}>
      <ModIcon id={card.id} icon={card.icon} label={card.label} kind={card.kind} big />
      {!titled && <h3>{card.label}</h3>}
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
        ? <Row pane noRemove={switched} row={row} used={usedBy(mods.rows, card.id)} served={mods.served[card.id]} next={nextDefault(mods.rows, card.id, mods.defaultProvider)} reload={reload} customize={customize} />
        : !switched && (
          <div className="acts">
            <button type="button" className="primary" disabled={busy} onClick={() => add(card.id)}>Add</button>
            {deletable && !sure && <button type="button" className="danger" onClick={() => setSure(true)}>Remove</button>}
          </div>
        )}
      {deletable && sure && (
        <div className="pconfirm" role="alert">
          Remove {card.label}? Its files are deleted. Export it first to keep a copy.
          <button type="button" className="danger" onClick={() => void del(modUrl(card.id)).then(reload, (x) => { setSure(false); setBad(sayErr(x)); })}>{`Remove ${card.label}`}</button>
          <button type="button" onClick={() => setSure(false)}>Keep</button>
        </div>
      )}
      {bad && <p className="pmsg bad" role="status">{bad}</p>}
    </aside>
  );
}

/** One compact row of the welcome: the tile, the name, one line, the status pill, and Add or Added. A click on the row opens its detail. */
function Item({ card, selected, served, busy, onPick, onAdd }: { card: Card; selected: boolean; served?: Served; busy: boolean; onPick: () => void; onAdd: () => void }) {
  const pill = pillOf(card, served);
  return (
    <li className={cx('mrow', selected && 'sel')} data-id={card.id}>
      <button type="button" className="mpick" aria-pressed={selected} onClick={onPick}>
        <ModIcon id={card.id} icon={card.icon} label={card.label} kind={card.kind} />
        <span className="mtext"><b className="mname">{card.label}</b><span className="mdesc">{card.description}</span></span>
        {pill && <span className={cx('mpill', pill.tone)}>{pill.text}</span>}
      </button>
      {card.installed ? <span className="mpill">Added</span> : <button type="button" className="primary" disabled={busy} onClick={onAdd}>Add</button>}
    </li>
  );
}

/** The welcome's list: providers only, the installed ones first and marked Added, the detail of the picked one on the right. `onChanged` runs after every add or remove. */
export function ModStore({ mods, onChanged }: { mods: ModsData; welcome: true; onChanged?: () => void }): ReactNode {
  const [text, setText] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const reload = async () => { await mods.reload(); onChanged?.(); };
  const { busy, failed, results, add } = useAdd(reload);

  const all = cardsOf(mods.rows, mods.chooser);
  const pool = all.filter((c) => c.kind === 'provider' && !(c.row && isWire(c.row)));
  const shown = pool.filter((c) => matches(c, text));
  const sections = grouped([...shown.filter((c) => c.installed), ...shown.filter((c) => !c.installed)], mods.kinds);
  const picked = sel === null ? undefined : all.find((c) => c.id === sel);

  return (
    <GlyphContext.Provider value={glyphsOf(mods.kinds)}>
      <section className="mstore" aria-label="Mods">
        <header className="mhead">
          <input className="msearch" type="search" aria-label="Search mods" placeholder="Search mods" value={text} onChange={(e) => setText(e.target.value)} />
        </header>
        {failed && <p className="ferr" role="alert">{failed}</p>}
        <AddResults results={results} />
        <div className={cx('mbody', picked && 'open')}>
          <div className="mlist">
            {!mods.loaded ? <p className="hint">Loading...</p> : sections.length === 0 ? <p className="hint">No mod matches.</p> : sections.map((g) => (
              <section key={g.id} aria-label={g.label}>
                <h4 className="sec">{g.label}</h4>
                <ul aria-label={`${g.label} list`}>
                  {g.cards.map((c) => <Item key={c.id} card={c} selected={sel === c.id} served={mods.served[c.id]} busy={busy} onPick={() => setSel(sel === c.id ? null : c.id)} onAdd={() => void add(c.id)} />)}
                </ul>
              </section>
            ))}
          </div>
          {picked && <Detail key={picked.id} card={picked} all={all} mods={mods} busy={busy} add={(id) => void add(id)} reload={reload} />}
        </div>
      </section>
    </GlyphContext.Provider>
  );
}

export const OPEN_MARKETPLACE = 'reins:marketplace';
/** Opens the Mods page (App listens). Any button can call it. */
export const openMarketplace = (): void => { window.dispatchEvent(new Event(OPEN_MARKETPLACE)); };
