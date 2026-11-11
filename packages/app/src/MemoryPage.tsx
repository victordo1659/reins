import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { MemoryCan, MemoryItem } from '@reins/server/mods/types.js';
import type { MemoryView } from '@reins/server/memory.js';
import type { UsageRow } from '@reins/server/growth-types.js';
import type { FolderAnswer, MemoryFolder } from '@reins/server/safety-types.js';
import { get, post, put } from './api.js';
import { PreferencesTab } from './PreferencesTab.js';
import { DraftsTab } from './DraftsTab.js';
import { AutoTab } from './AutoTab.js';
import './memory-controls.css';
import './memory-page.css';

type Usage = Pick<UsageRow, 'recalls' | 'lastUsed' | 'useful' | 'notUseful'>;
type Detail = MemoryItem & { history?: Array<{ at: string; text: string }>; usage?: Usage };
type TabId = 'notes' | 'preferences' | 'drafts' | 'auto';
const TABS: Array<{ id: TabId; label: string }> = [{ id: 'notes', label: 'Notes' }, { id: 'preferences', label: 'Preferences' }, { id: 'drafts', label: 'Drafts' }, { id: 'auto', label: 'Added automatically' }];

const OPEN_A_CHAT = 'Open a chat to see what Reins remembers in its folder.';
/** One plain line under the tab row for the open tab. */
export const TAB_LINES: Record<TabId, string> = {
  notes: 'What the AI may recall in this project.',
  preferences: 'What Reins tells the AI in every new chat of this project.',
  drafts: 'What Reins proposes to keep. Nothing is kept until you approve.',
  auto: 'What Reins kept by itself from your chats and jobs. Undo hides one.',
};

/** Memory has not been allowed to make its folder (or was told not to): the question, or the way back. */
export function FolderQuestion({ folder, setFolder }: { folder: MemoryFolder; setFolder: (a: FolderAnswer) => void }): ReactNode {
  return folder.answer === 'no' ? (
    <div className="memp-state">
      <p className="memp-state-title">Memory is off for this project.</p>
      <div className="memp-row"><button type="button" onClick={() => setFolder('yes')}>Use memory here</button></div>
    </div>
  ) : (
    <div className="memp-state">
      <p className="memp-state-title">{`Memory keeps notes in a new folder ${folder.creates}. Git ignores it.`}</p>
      <div className="memp-row">
        <button type="button" onClick={() => setFolder('yes')}>Keep notes here</button>
        <button type="button" onClick={() => setFolder('no')}>No memory for this project</button>
      </div>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "Recalled 4 times, last 2026-11-02 14:10. Useful 1, not useful 0." (local time) */
function usageWords(u: Usage): string {
  const d = u.lastUsed === undefined ? undefined : new Date(u.lastUsed);
  const last = d ? `, last ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  return `Recalled ${u.recalls} ${u.recalls === 1 ? 'time' : 'times'}${last}. Useful ${u.useful}, not useful ${u.notUseful}.`;
}

const CONFIRM = 'Hide this from recall? It stays in history and you can show it again.';
const LIST_MAX = 25;
const POLLS = 30;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Sessions of a parallel task's worktree go after the others (a stable sort), so a folder default is the project, not a worktree that is cleaned up later. */
const same = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export function projectFirst<T extends { cwd: string }>(sessions: T[], taskDirs: string[]): T[] {
  const tasks = new Set(taskDirs.map(same));
  return [...sessions].sort((a, b) => Number(tasks.has(same(a.cwd))) - Number(tasks.has(same(b.cwd))));
}

/** "What Reins remembers" (spec 6.1). Every kind, status and store word comes from the served data; none is written here. */
export function MemoryPage({ sessions, onSettings, onOpen, tab: first, draft, onOpenPlaybook }: {
  sessions: Array<{ id: string; cwd: string }>; onSettings: () => void; onOpen: (sessionId: string) => void;
  tab?: 'notes' | 'preferences' | 'drafts';
  draft?: string;
  onOpenPlaybook?: (path: string) => void;
}) {
  const folders = [...new Set(sessions.map((s) => s.cwd))];
  const [tab, setTab] = useState<TabId>(draft ? 'drafts' : TABS.find((t) => t.id === first)?.id ?? 'notes');
  useEffect(() => { if (draft) setTab('drafts'); }, [draft]);
  const [draftCount, setDraftCount] = useState(0);
  const [draftTick, setDraftTick] = useState(0);
  const [prefCount, setPrefCount] = useState(0);
  const [prefTick, setPrefTick] = useState(0);
  const [autoCount, setAutoCount] = useState(0);
  const tabEls = useRef<Array<HTMLButtonElement | null>>([]);
  const [picked, setPicked] = useState('');
  const cwd = folders.includes(picked) ? picked : folders[0] ?? '';
  const [view, setView] = useState<MemoryView>();
  const [reload, setReload] = useState(0);
  const polls = useRef(0);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [hiddenToo, setHiddenToo] = useState(false);
  const [byReins, setByReins] = useState(false);
  const [rows, setRows] = useState<{ items: MemoryItem[]; more: boolean }>();
  const [listWords, setListWords] = useState('');
  const [only, setOnly] = useState<Set<string>>(new Set());   // ids that only the hidden-too list holds: the hidden ones
  const [moved, setMoved] = useState<Record<string, boolean>>({});   // hidden or shown on this page since the list was read
  const [sel, setSel] = useState<string>();
  const [item, setItem] = useState<Detail>();
  const [again, setAgain] = useState(0);
  const [edit, setEdit] = useState<{ title: string; text: string; kind: string }>();
  const [words, setWords] = useState('');
  const [asking, setAsking] = useState(false);
  const [acted, setActed] = useState('');
  const [listed, setListed] = useState(0);
  const query = `cwd=${encodeURIComponent(cwd)}`;
  // Where focus goes when the control that had it unmounts (Edit, Hide, Cancel, Save): set by the handler, applied once the target is drawn.
  const back = useRef<'edit' | 'hide' | 'option' | undefined>(undefined);
  const listRef = useRef<HTMLUListElement>(null);
  const editBtn = useRef<HTMLButtonElement>(null);
  const hideBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = back.current === 'edit' ? editBtn.current : back.current === 'hide' ? hideBtn.current : back.current === 'option' ? listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]') : null;
    if (el) { el.focus(); back.current = undefined; }
  });

  useEffect(() => { polls.current = 0; setView(undefined); setRows(undefined); setSel(undefined); }, [cwd]);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    get<MemoryView>(`/api/memory${cwd ? `?${query}` : ''}`).then((v) => {
      if (!live) return;
      setView(v);
      if (v.health?.state === 'starting' && polls.current++ < POLLS) timer = setTimeout(() => setReload((n) => n + 1), 1000);
    }, () => undefined);
    return () => { live = false; clearTimeout(timer); };
  }, [cwd, reload]);

  useEffect(() => { const t = setTimeout(() => setQ(text), 250); return () => clearTimeout(t); }, [text]);

  const asked = !!view?.folder?.creates && view.folder.answer !== 'yes';   // the folder question is open: the server refuses every other request
  const ready = view?.on === true && view.health?.state === 'ready' && cwd !== '' && !asked;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const base = `/api/memory/items?${query}${q ? `&q=${encodeURIComponent(q)}` : ''}${kind ? `&kind=${encodeURIComponent(kind)}` : ''}${byReins ? '&by=reins' : ''}&limit=${LIST_MAX}`;
    type Page = { items: MemoryItem[]; more: boolean };
    Promise.all([get<Page>(hiddenToo ? `${base}&hidden=1` : base), hiddenToo ? get<Page>(base) : Promise.resolve(undefined)]).then(([all, shown]) => {
      if (!live) return;
      setRows(all);
      setSel((s) => (s !== undefined && !all.items.some((i) => i.id === s) ? undefined : s));   // the open note left the list: close it
      setOnly(shown ? new Set(all.items.map((i) => i.id).filter((id) => !shown.items.some((s) => s.id === id))) : new Set());
      setMoved({});
      setListWords('');
    }, (e) => { if (live) { setRows(undefined); setListWords(say(e)); } });
    return () => { live = false; };
  }, [ready, cwd, q, kind, byReins, hiddenToo, listed]);

  useEffect(() => { setEdit(undefined); setAsking(false); setWords(''); if (sel === undefined) setItem(undefined); }, [sel, cwd]);
  useEffect(() => {
    if (sel === undefined) return;
    let live = true;
    get<{ item: Detail; usage?: Usage }>(`/api/memory/items/${encodeURIComponent(sel)}?${query}`).then((r) => { if (live) setItem(r.usage ? { ...r.item, usage: r.usage } : r.item); },(e) => { if (live) { setItem(undefined); setWords(say(e)); } });
    return () => { live = false; };
  }, [sel, cwd, again]);

  const prefsOn = ready;
  useEffect(() => {
    if (!prefsOn) { setPrefCount(0); return; }
    let live = true;
    get<{ preferences: unknown[] }>(`/api/memory/preferences?${query}`).then((r) => { if (live) setPrefCount(r.preferences.length); }, () => { if (live) setPrefCount(0); });
    return () => { live = false; };
  }, [prefsOn, cwd, prefTick]);

  // The count of the automatic tab is today's rows; it is read again when the tab is left or opened.
  useEffect(() => {
    if (!prefsOn) { setAutoCount(0); return; }
    let live = true;
    const midnight = new Date().setHours(0, 0, 0, 0);
    get<{ changes: Array<{ at: number }> }>(`/api/memory/auto?${query}`).then((r) => { if (live) setAutoCount(r.changes.filter((c) => c.at >= midnight).length); }, () => { if (live) setAutoCount(0); });
    return () => { live = false; };
  }, [prefsOn, cwd, tab]);

  // Drafts are listed with memory off too (a playbook draft needs none), so the count waits for a folder only.
  useEffect(() => {
    if (cwd === '') { setDraftCount(0); return; }
    let live = true;
    get<{ drafts: Array<{ state: string }> }>(`/api/drafts?${query}`).then((r) => { if (live) setDraftCount(r.drafts.filter((d) => d.state === 'open' || d.state === 'applying').length); }, () => { if (live) setDraftCount(0); });
    return () => { live = false; };
  }, [cwd, draftTick]);

  const isHidden = (id: string) =>moved[id] ?? only.has(id);
  const can = (c: MemoryCan) => view?.health?.can.includes(c) === true;
  const kinds = view?.health?.kinds ?? [];
  const restart = view?.actions.find((a) => a.id === 'restart');

  const onList = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = all.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    all[Math.min(all.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  const save = async () => {
    if (!item || !edit) return;
    const patch: Record<string, string> = {};
    for (const k of ['title', 'text', 'kind'] as const) if (edit[k] !== item[k]) patch[k] = edit[k];
    if (Object.keys(patch).length === 0) { back.current = 'edit'; setEdit(undefined); return; }
    try {
      await put(`/api/memory/items/${encodeURIComponent(item.id)}`, { cwd, ...patch });
      back.current = 'edit'; setEdit(undefined); setWords('Saved.'); setAgain((n) => n + 1); setListed((n) => n + 1);
    } catch (e) { setWords(say(e)); }
  };
  const hide = async (hidden: boolean) => {
    if (!item) return;
    setAsking(false);
    try {
      await post(`/api/memory/items/${encodeURIComponent(item.id)}/hide`, { cwd, hidden });
      back.current = hidden ? 'option' : 'hide'; setMoved((m) => ({ ...m, [item.id]: hidden })); setWords('');
    } catch (e) { back.current = 'hide'; setWords(say(e)); }
  };
  const act = async (id: string) => {
    try {
      const r = await post<{ words: string }>(`/api/memory/actions/${id}`, { cwd });
      setActed(r.words);
    } catch (e) { setActed(say(e)); }
    polls.current = 0; setReload((n) => n + 1);
  };

  const answerFolder = async (answer: FolderAnswer) => {
    try { await put('/api/memory/folder', { cwd, answer }); setActed(''); } catch (e) { setActed(say(e)); }
    polls.current = 0; setReload((n) => n + 1);
  };

  const health = view?.health;
  const head = (
    <div className="memp-head">
      <h2>What Reins remembers</h2>
      <label className="memp-inline">Folder
        <select value={cwd} onChange={(e) => setPicked(e.target.value)}>{folders.map((f) => <option key={f} value={f}>{f}</option>)}</select>
      </label>
    </div>
  );
  /** A calm centred block: the served words, then the actions. */
  const state = (title: string, actions?: ReactNode, more?: ReactNode) => (
    <div className="memp-state">
      <p className="memp-state-title">{title}</p>
      {more}
      {actions && <div className="memp-row">{actions}</div>}
    </div>
  );
  const problem = state(
    health?.words ?? 'Memory is not available.',
    <>
      {restart && <button type="button" onClick={() => void act(restart.id)}>{restart.label}</button>}
      <button type="button" onClick={onSettings}>Settings</button>
    </>,
    acted !== '' ? <p role="status" className="hint">{acted}</p> : undefined,
  );

  // The states every tab speaks the same way; past them Notes still needs a backend that is ready, Preferences does not.
  const gate = !view ? state('Loading memory...')
    : !view.backend ? state(view.words ?? 'No memory is available.')
    : !view.on ? state('Memory is off. Turn it on in Settings.', <button type="button" onClick={onSettings}>Settings</button>)
    : cwd === '' ? state(OPEN_A_CHAT)
    : undefined;
  let body;
  if (gate) body = gate;
  else if (health?.state === 'starting') body = null;
  else if (asked && view?.folder) body =<><FolderQuestion folder={view.folder} setFolder={(a) => void answerFolder(a)} />{acted !== '' && <p role="alert" className="bad">{acted}</p>}</>;
  else if (!ready) body = problem;
  else {
    const items = rows?.items ?? [];
    const filtered = q !== '' || kind !== '' || byReins || hiddenToo;
    body = (
      <>
        <div className="memp-filters">
          <input type="search" className="memp-search" aria-label="Search notes" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search notes..." />
          <label className="memp-inline">Kind
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">any</option>
              {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </label>
          <span className="memp-inline" title="Show every note, or only the notes Reins wrote itself">Written by
            <span className="seg" role="group" aria-label="Written by">
              <button type="button" aria-pressed={!byReins} onClick={() => setByReins(false)}>Anyone</button>
              <button type="button" aria-pressed={byReins} onClick={() => setByReins(true)}>Reins</button>
            </span>
          </span>
          <label className="memp-inline" title="Also list the notes that were hidden from recall"><input type="checkbox" checked={hiddenToo} onChange={(e) => setHiddenToo(e.target.checked)} /> Hidden too</label>
        </div>
        {listWords !== '' && <p role="alert" className="bad">{listWords}</p>}
        {rows && items.length === 0 && <p className="hint">{filtered ? 'No notes match.' : 'Nothing remembered here yet.'}</p>}
        <ul ref={listRef} role="listbox" aria-label="Notes" className="memp-list" onKeyDown={onList}>
          {items.map((it, i) => (
            <li
              key={it.id} role="option" aria-selected={sel === it.id} tabIndex={(items.some((x) => x.id === sel) ? it.id === sel : i === 0) ? 0 : -1} className={`memp-opt${sel === it.id ? ' pick' : ''}`}
              onClick={() => setSel(it.id)} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setSel(it.id); } }}
            >
              <span className="memp-kind">{it.kind}</span>
              <span className="memp-title">{it.title}</span>
              {it.byReins && <span className="memp-tag">Reins</span>}
              {isHidden(it.id) && <span className="memp-tag">Hidden</span>}
              <span className="memp-where">{it.own ? 'this project' : `${it.store ?? 'another store'} (read only)`}</span>
            </li>
          ))}
        </ul>
        {rows?.more && <p className="hint">Showing {LIST_MAX}. Narrow the search to see others.</p>}
        {item && (
          <section role="region" aria-label={item.title} className="memp-detail">
            <div className="memp-row">
              <h3>{item.title}</h3>
              {item.own && !edit && (
                <>
                  {can('edit') && <button type="button" ref={editBtn} onClick={() => setEdit({ title: item.title, text: item.text, kind: item.kind })}>Edit</button>}
                  {can('hide') && !asking && (isHidden(item.id) ? <button type="button" ref={hideBtn} onClick={() => void hide(false)}>Show again</button> : <button type="button" ref={hideBtn} onClick={() => setAsking(true)}>Hide</button>)}
                </>
              )}
            </div>
            {asking && (
              <div role="group" aria-label="Hide this note" className="memp-confirm">
                <p>{CONFIRM}</p>
                <button type="button" onClick={() => void hide(true)}>Hide</button>
                <button type="button" autoFocus onClick={() => { back.current = 'hide'; setAsking(false); }}>Cancel</button>
              </div>
            )}
            {item.usage && item.usage.recalls > 0 && <p className="memp-meta">{usageWords(item.usage)}</p>}
            <p className="memp-meta">
              {[item.kind, item.status, item.updated && `updated ${item.updated}`, (item.byReins || item.agent || item.runId) && `by ${[item.byReins ? 'Reins' : '', item.agent, item.runId && `run ${item.runId}`].filter(Boolean).join(', ')}`, item.source].filter(Boolean).join(', ')}
            </p>
            {edit ? (
              <form className="memp-edit" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                <label className="memp-field">Title<input autoFocus value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
                <label className="memp-field">Text<textarea rows={8} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></label>
                <label className="memp-field">Kind
                  <select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                    {(kinds.includes(edit.kind) ? kinds : [edit.kind, ...kinds]).map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </label>
                <div className="memp-row">
                  <button type="submit">Save</button>
                  <button type="button" onClick={() => { back.current = 'edit'; setEdit(undefined); setWords(''); }}>Cancel</button>
                </div>
              </form>
            ) : <p className="memp-text">{item.text}{item.cut && ' (cut short)'}</p>}
            {item.paths && item.paths.length > 0 && <p className="memp-meta">Files: {item.paths.join(', ')}</p>}
            {item.session && sessions.some((s) => s.id === item.session) && <button type="button" onClick={() => onOpen(item.session!)}>Open session</button>}
            {can('history') && item.history && item.history.length > 0 && (
              <details>
                <summary>History ({item.history.length})</summary>
                <ul className="memp-history">{item.history.map((h, i) => <li key={i}><b>{h.at}</b> {h.text}</li>)}</ul>
              </details>
            )}
          </section>
        )}
        <p role="status" className={words === 'Saved.' ? 'hint' : 'bad'}>{words}</p>
      </>
    );
  }

  const n = (id: TabId) => (id === 'preferences' ? prefCount : id === 'drafts' ? draftCount : id === 'auto' ? autoCount : 0);
  const onTabs = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.findIndex((t) => t.id === tab);
    const to = e.key === 'ArrowRight' ? (at + 1) % TABS.length : e.key === 'ArrowLeft' ? (at + TABS.length - 1) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(TABS[to]!.id);
    tabEls.current[to]?.focus();
  };

  return (
    <main className="chat memp" aria-label="Memory">
      {head}
      <div role="tablist" aria-label="Memory sections" className="memp-tabs" onKeyDown={onTabs}>
        {TABS.map((t, i) => (
          <button
            key={t.id} ref={(el) => { tabEls.current[i] = el; }} type="button" role="tab" id={`memp-tab-${t.id}`} className="memp-tab"
            aria-selected={tab === t.id} aria-controls="memp-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}
          >{n(t.id) > 0 ? `${t.label} ${n(t.id)}` : t.label}</button>
        ))}
      </div>
      <p className="hint">{TAB_LINES[tab]}</p>
      <div role="tabpanel" id="memp-panel" aria-labelledby={`memp-tab-${tab}`} className="memp-panel">
        {tab === 'notes' ? (
          <>
            <div aria-live="polite">{view?.on && health?.state === 'starting' && state('Starting memory...')}</div>
            {body}
          </>
        ) : tab === 'drafts' ? (
          cwd === '' ? state(OPEN_A_CHAT) : <DraftsTab key={cwd} cwd={cwd} {...(draft ? { open: draft } : {})} {...(onOpenPlaybook ? { onOpenPlaybook } : {})} onDone={() => setDraftTick((k) => k + 1)} />
        ) : tab === 'auto' ? (
          gate ?? <AutoTab key={cwd} cwd={cwd} onOpenNote={(id) => { setSel(id); setTab('notes'); }} />
        ) : gate ?? <PreferencesTab key={cwd} cwd={cwd} onDone={() => setPrefTick((k) => k + 1)} />}
      </div>
    </main>
  );
}
