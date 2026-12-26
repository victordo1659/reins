// W53: the Mods page. Installed and Browse, one search box, one Kind dropdown; a row opens the mod's detail in place of the list.
import { useEffect, useRef, useState } from 'react';
import { del } from './api.js';
import { Dropdown } from './Dropdown.js';
import { cx } from './generic.js';
import { ImportPanel } from './ImportSummary.js';
import { McpForm } from './McpFormView.js';
import { AddResults, Detail, DISCARD, glyphsOf, modUrl, sayErr, useAdd, useModsData, useUnsaved } from './ModStore.js';
import { Card, Empty, GROW, ListRow, openSection, Page, PageHeader, PageSection } from './parts.js';
import { GlyphContext, ModIcon, type KindRow } from './Providers.js';
import type { ModsData } from './settings/index.js';
import { ExportMine } from './ShareWorkflow.js';
import { cardsOf, grouped, inTab, installedSections, kindNav, matches, pillOf, switchOf, type Card as ModCard, type Switch, type Tab } from './store.js';

/** The kind the Add MCP server form makes; the button shows when the server lists it. */
const MCP_KIND = 'mcp-server';

interface Props { detail: string | null; onDetail: (id: string | null) => void; onChanged?: () => void; onDirty?: (dirty: boolean) => void }

export function ModsPage(props: Props) {
  const { problem, fresh, ...mods } = useModsData();
  return <ModsView mods={mods} problem={problem} fresh={fresh} {...props} />;
}

export function ModsView({ mods, problem, fresh, detail, onDetail, onChanged, onDirty }: Props & { mods: ModsData; problem?: string; fresh?: boolean }) {
  const [tab, setTab] = useState<Tab>('installed');
  const [group, setGroup] = useState('');
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  // A built-in pack mod being customized: its copy, as the text of a mod file, opens in the import dialog.
  const [customizing, setCustomizing] = useState<string | undefined>();
  const [said, setSaid] = useState('');
  const [asking, setAsking] = useState<string | null>(null); // the row whose switch waits for a yes
  const reload = async () => { await mods.reload(); onChanged?.(); };
  const { busy, failed, setFailed, results, add } = useAdd(reload);
  const done = (m: string) => { setSaid(m); void reload(); };
  const turnOff = (id: string) => {
    setAsking(null);
    setFailed('');
    void del(modUrl(id)).then(reload, (e) => setFailed(sayErr(e)));
  };

  const all = cardsOf(mods.rows, mods.chooser);
  const picked = detail === null ? undefined : all.find((c) => c.id === detail);
  // The mod in the address is gone (removed, or never there): the list.
  useEffect(() => { if (detail !== null && fresh && !picked) onDetail(null); }, [detail, fresh, picked, onDetail]);
  // The focus goes to Back when a detail opens, and returns to its row when it closes.
  const from = useRef<string | null>(null);
  const open = picked?.id ?? null;
  useEffect(() => {
    const home = open !== null && installedSections(all, mods.kinds, undefined).find((g) => g.cards.some((c) => c.id === open));
    if (home) openSection(home.label);   // Back finds its row, after a reload too
    if (open !== null) { from.current = open; document.querySelector<HTMLElement>('.page .pback button')?.focus(); return; }
    if (from.current !== null) document.querySelector<HTMLElement>(`.page li[data-id="${CSS.escape(from.current)}"] .ropen`)?.focus();
    from.current = null;
  }, [open, mods.loaded]);

  const pool = all.filter((c) => inTab(c, tab));
  const nav = kindNav(pool, mods.kinds);
  const now = nav.some((k) => k.id === group) ? group : '';
  const sections = (tab === 'installed' ? installedSections : grouped)(pool.filter((c) => matches(c, text)), mods.kinds, now || undefined);

  // A built-in's switch and the question before it goes off: the same two on its row and on its page.
  const toggle = (c: ModCard<KindRow>, sw: Switch) => (
    <span className="msw" title={sw.why}>
      <input type="checkbox" role="switch" aria-label={c.label} checked={sw.on} disabled={!!sw.why} title={sw.why}
        onChange={() => (!sw.on ? void add(c.id) : sw.ask ? setAsking(c.id) : turnOff(c.id))} />
    </span>
  );
  const confirmOff = (c: ModCard<KindRow>, sw: Switch | undefined) => asking === c.id && sw?.ask && (
    <div className="pconfirm" role="alert">
      Turn off {c.label}? {sw.ask}
      <button type="button" className="danger" onClick={() => turnOff(c.id)}>{`Turn off ${c.label}`}</button>
      <button type="button" onClick={() => setAsking(null)}>Keep</button>
    </div>
  );
  const pickedSwitch = picked && switchOf(picked, mods.rows, mods.defaultProvider);

  // Add MCP server and Import are never open together. The form keeps its own fields, so what was typed is read from its boxes.
  const [typed, setTyped] = useState(false);
  const [pasted, setPasted] = useState(false);   // text put in Import's box
  const [edited, setEdited] = useState(false);   // the copy in Customize's box was changed
  const formTyped = adding && !picked && typed;
  // one report for the page: two would write over each other
  useUnsaved(formTyped || (importing && pasted) || (customizing !== undefined && edited), onDirty);
  const drop = () => !formTyped || window.confirm(DISCARD);
  const closeImport = () => { setImporting(false); setPasted(false); };
  const closeCopy = () => { setCustomizing(undefined); setEdited(false); };
  const importBox = useRef<HTMLDivElement>(null);
  const openAdd = () => {
    if (adding) return;
    const pasted = [...(importBox.current?.querySelectorAll('textarea') ?? [])].some((t) => t.value.trim() !== '' && t.value !== customizing);
    if (pasted && !window.confirm(DISCARD)) return;
    closeImport(); closeCopy(); setTyped(false); setAdding(true);
  };
  const openImport = () => {
    if (adding && !drop()) return;
    setAdding(false); setImporting(true);
  };

  const row = (c: ModCard<KindRow>) => {
    const pill = pillOf(c, mods.served[c.id]);
    // A state word only when something is wrong, or when the mod runs something and says how it is.
    const word = pill && (pill.tone === 'warn' || (c.row && 'status' in c.row && c.row.status)) ? pill : undefined;
    const sw = switchOf(c, mods.rows, mods.defaultProvider);
    return (
      <ListRow
        key={c.id} id={c.id} label={c.label} line={c.description || undefined}
        lead={<ModIcon id={c.id} icon={c.icon} label={c.label} kind={c.kind} />}
        end={word && <span className={cx('mpill', word.tone)}>{word.text}</span>}
        onOpen={() => onDetail(c.id)}
        actions={sw ? toggle(c, sw) : !c.installed ? <button type="button" disabled={busy} onClick={() => void add(c.id)}>Add</button> : undefined}
      >
        {confirmOff(c, sw)}
      </ListRow>
    );
  };

  return (
    <GlyphContext.Provider value={glyphsOf(mods.kinds)}>
      <Page label="Mods" wide>
        {picked ? <PageHeader title={picked.label} back={{ label: 'Mods', onBack: () => onDetail(null) }} actions={pickedSwitch && toggle(picked, pickedSwitch)} /> : (
          <PageHeader
            title="Mods" line="Everything Reins runs on, and what you added."
            actions={<>
              {mods.kinds.some((k) => k.id === MCP_KIND) && <button type="button" className="primary" onClick={openAdd}>Add MCP server</button>}
              <button type="button" onClick={openImport}>Import</button>
              <ExportMine ids={mods.rows.filter((r) => !r.bundled).map((r) => r.id)} />
            </>}
            tabs={{
              label: 'Show', value: tab, onPick: (t) => { if (!drop()) return; setTab(t as Tab); setGroup(''); setAdding(false); },
              items: (['installed', 'browse'] as const).map((t) => ({ id: t, label: t === 'installed' ? 'Installed' : 'Browse', count: all.filter((c) => inTab(c, t)).length })),
            }}
          />
        )}
        {problem && <p className="ferr" role="alert">{problem}</p>}
        {failed && <p className="ferr" role="alert">{failed}</p>}
        {said && <p className="pmsg" role="status">{said}</p>}
        <AddResults results={results} />
        <div ref={importBox} style={{ display: 'contents' }}>
          {importing && (
            <div style={{ display: 'contents' }} onInput={(e) => { const t = e.target; if (t instanceof HTMLTextAreaElement) setPasted(t.value.trim() !== ''); }}>
              <ImportPanel onCancel={() => { if (!pasted || window.confirm(DISCARD)) closeImport(); }} onDone={(m) => { closeImport(); done(m); }} />
            </div>
          )}
          {customizing !== undefined && (
            <div style={{ display: 'contents' }} onInput={(e) => { const t = e.target; if (t instanceof HTMLTextAreaElement) setEdited(t.value.trim() !== '' && t.value !== customizing); }}>
              <ImportPanel initial={customizing} onCancel={() => { if (!edited || window.confirm(DISCARD)) closeCopy(); }} onDone={(m) => { closeCopy(); done(m); }} />
            </div>
          )}
        </div>
        {picked ? (
          <Card>{confirmOff(picked, pickedSwitch)}<Detail key={picked.id} titled switched={!!pickedSwitch} card={picked} all={all} mods={mods} busy={busy} add={(id) => void add(id)} reload={reload} customize={setCustomizing} /></Card>
        ) : adding ? (
          <Card>
            <div style={{ display: 'contents' }} onInput={(e) => setTyped([...e.currentTarget.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="radio"]), textarea')].some((i) => i.value !== ''))}>
              <McpForm onDone={() => { setAdding(false); setTab('installed'); setGroup(MCP_KIND); void reload(); }} onCancel={() => { if (drop()) setAdding(false); }} />
            </div>
          </Card>
        ) : (
          <>
            <div className="mfilter">
              <input className="msearch" type="search" aria-label="Search mods" placeholder="Search mods" value={text} onChange={(e) => setText(e.target.value)} />
              <Dropdown label="Kind" value={now} onChange={setGroup} options={[{ value: '', label: 'All' }, ...nav.map((k) => ({ value: k.id, label: k.label }))]} />
            </div>
            {!mods.loaded ? <Card><p className="hint">Loading</p></Card>
              : sections.length === 0 ? <Empty words={pool.length > 0 ? 'No mod matches.' : tab === 'installed' ? 'Nothing is installed.' : 'Everything is installed.'} />
              : sections.map((g) => <PageSection key={g.id} title={g.label} count={g.cards.length} fold={pool.length > GROW && text === '' && !now}><Card list label={`${g.label} list`} upTo={g.cards.findIndex((c) => c.id === from.current)}>{g.cards.map(row)}</Card></PageSection>)}
          </>
        )}
      </Page>
    </GlyphContext.Provider>
  );
}
