import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { MemoryCan, MemoryItem } from '@reins/server/mods/types.js';
import type { MemoryView } from '@reins/server/memory.js';
import type { LedgerRow, TidyReport, UsageRow } from '@reins/server/growth-types.js';
import type { FolderAnswer, MemoryFolder } from '@reins/server/safety-types.js';
import { get, post, put } from './api.js';
import { Dropdown } from './Dropdown.js';
import { LearnedList } from './LearnedList.js';
import { useUnsaved } from './ModStore.js';
import { Card, ListRow, Page, PageHeader } from './parts.js';
import './memory-page.css';

type Usage = Pick<UsageRow, 'recalls' | 'lastUsed' | 'useful' | 'notUseful'>;
type Detail = MemoryItem & { history?: Array<{ at: string; text: string }>; usage?: Usage };
const OPEN_A_CHAT = 'Open a chat to see what Reins remembers in its folder.';
/** The one plain line under the head. */
export const PAGE_LINE = 'Notes the memory program keeps for this project. Reins recalls them when they are relevant.';

const pad = (n: number) => String(n).padStart(2, '0');
const notes = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;
/** What the last tidy pass did, in words. `hid`: the notes it hid that the ledger holds; `days`: the "not used" age in days, when the view has it. */
export function tidyLine(t: TidyReport, hid: number, days?: number): string {
  const time = `Last tidy ${pad(new Date(t.at).getHours())}:${pad(new Date(t.at).getMinutes())}`;
  if (t.skipped) return `${time} did not run: ${t.skipped}`;
  if (t.proposed === 0) return `${time}: looked at ${notes(t.checked)}; nothing to hide.`;
  return `${time}: looked at ${notes(t.checked)}; hid ${notes(hid)} not used ${days ? `for ${days} days` : 'lately'}.`;
}

/** Memory has not been allowed to make its folder (or was told not to): the question, or the way back. */
export function FolderQuestion({ folder, setFolder }: { folder: MemoryFolder; setFolder: (a: FolderAnswer) => void }): ReactNode {
  return folder.answer === 'no' ? (
    <div className="card memp-state">
      <p className="memp-state-title">Memory is off for this project.</p>
      <div className="memp-row"><button type="button" onClick={() => setFolder('yes')}>Use memory here</button></div>
    </div>
  ) : (
    <div className="card memp-state">
      <p className="memp-state-title">{`Memory keeps notes in a new folder ${folder.creates}. Git ignores it.`}</p>
      <div className="memp-row">
        <button type="button" onClick={() => setFolder('yes')}>Keep notes here</button>
        <button type="button" onClick={() => setFolder('no')}>No memory for this project</button>
      </div>
    </div>
  );
}

/** "Recalled 4 times, last 2026-11-02 14:10. Useful 1, not useful 0." (local time) */
function usageWords(u: Usage): string {
  const d = u.lastUsed === undefined ? undefined : new Date(u.lastUsed);
  const last = d ? `, last ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  return `Recalled ${u.recalls} ${u.recalls === 1 ? 'time' : 'times'}${last}. Useful ${u.useful}, not useful ${u.notUseful}.`;
}

const CONFIRM = 'Hide this from recall? It stays in history and you can show it again.';
const TOO_LONG = 'This note is too long to edit here: the page shows only its start. Ask the agent to change it.';
const LIST_MAX = 25;
const POLLS = 30;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "What Reins remembers" (spec 6.1). Every kind, status and store word comes from the served data; none is written here. */
export function MemoryPage({ sessions, onSettings, onOpen, detail, onDetail, onDirty }: {
  sessions: Array<{ id: string; cwd: string }>; onSettings: () => void; onOpen: (sessionId: string) => void; onDirty?: (dirty: boolean) => void;
  /** The open note, held in the address (d=), so a reload and Back keep it. */
  detail: string | null; onDetail: (id: string | null) => void;
}) {
  const folders = [...new Set(sessions.map((s) => s.cwd))];  const [picked, setPicked] = useState('');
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
  const sel = detail ?? undefined;
  const [item,setItem] = useState<Detail>();
  const [again, setAgain] = useState(0);
  const [edit, setEdit] = useState<{ title: string; text: string; kind: string }>();
  const [words, setWords] = useState('');
  const [asking, setAsking] = useState(false);
  const [acted, setActed] = useState('');
  const [listed, setListed] = useState(0);
  const query = `cwd=${encodeURIComponent(cwd)}`;
  // Where focus goes when the control that had it unmounts (Edit, Hide, Cancel, Save): set by the handler, applied once the target is drawn.
  const back = useRef<'edit' | 'hide' | 'note' | 'row' | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const lastOpen = useRef<string>(undefined);
  const editBtn = useRef<HTMLButtonElement>(null);
  const hideBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const to = back.current;
    const el = to === 'edit' ? editBtn.current : to === 'hide' ? hideBtn.current
      : to === 'note' ? noteRef.current?.querySelector<HTMLElement>('.pback button')
      : to === 'row' ? [...(listRef.current?.querySelectorAll<HTMLElement>('[data-id]') ?? [])].find((r) => r.dataset.id === lastOpen.current)?.querySelector<HTMLElement>('.ropen') : null;
    if (el) el.focus();
    if (el || (to === 'row' && listRef.current)) back.current = undefined;   // a row that left the list is not waited for
  });
  const drop = useUnsaved(!!edit && item?.id === sel && !!item && (edit.title !== item.title || edit.text !== item.text || edit.kind !== item.kind), onDirty);
  const openNote = (id: string) => { back.current = 'note'; onDetail(id); };
  const closeNote = () => { if (!drop()) return; back.current = 'row'; lastOpen.current = sel; onDetail(null); };

  const was = useRef(cwd);
  useEffect(() => {
    polls.current = 0; setView(undefined); setRows(undefined);
    if (was.current !== cwd) onDetail(null);   // another folder: its notes are others. The first draw keeps the address's note.
    was.current = cwd;
  }, [cwd]);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    get<MemoryView>(`/api/memory?${cwd ? `${query}&` : ''}lines=0`).then((v) => {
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

  // The tidy line: the last pass, the notes it hid that the ledger holds, and the days a note may sit unused.
  const [tidy, setTidy] = useState<TidyReport>();
  const [hid, setHid] = useState<LedgerRow[]>([]);
  const [tidyTick, setTidyTick] = useState(0);
  const [tidyBusy, setTidyBusy] = useState(false);
  const [tidyWords, setTidyWords] = useState('');
  useEffect(() => {
    if (!ready) { setTidy(undefined); setHid([]); return; }
    let live = true;
    Promise.all([get<{ tidy?: TidyReport }>(`/api/drafts?${query}`), get<{ changes: LedgerRow[] }>(`/api/memory/ledger?${query}&by=curator`)]).then(([d, l]) => {
      if (!live) return;
      setTidy(d.tidy);
      setHid(l.changes.filter((c) => c.op === 'hide' && d.tidy !== undefined && c.at >= d.tidy.at));
    }, (e) => { if (live) setTidyWords(say(e)); });
    return () => { live = false; };
  }, [ready, cwd, tidyTick]);
  const tidyNow = async () => {
    if (tidyBusy) return;
    setTidyBusy(true); setTidyWords('');
    try { await post('/api/memory/tidy', { cwd }); setTidyTick((n) => n + 1); setListed((n) => n + 1); } catch (e) { setTidyWords(say(e)); } finally { setTidyBusy(false); }
  };
  const undoTidy = async () => {
    setTidyWords('');
    try {
      for (const r of hid.filter((c) => c.undone === undefined)) await post(`/api/memory/ledger/${r.seq}/undo`, { cwd });
      setTidyWords('Shown again.');
    } catch (e) { setTidyWords(say(e)); }
    setTidyTick((n) => n + 1); setListed((n) => n + 1);
  };
  // The open note says it itself: after a reload the list has no hidden notes to tell it by.
  const isHidden = (id: string) => moved[id] ?? ((item?.id === id && item.hidden === true) || only.has(id));
  const can = (c: MemoryCan) => view?.health?.can.includes(c) === true;
  const kinds = view?.health?.kinds ?? [];
  const restart = view?.actions.find((a) => a.id === 'restart');

  const onList = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.ropen')];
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
      back.current = 'hide'; setMoved((m) => ({ ...m, [item.id]: hidden })); setItem((i) => (i?.id === item.id ? { ...i, hidden } : i)); setWords('');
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
  /** One compact card row: the served words, then the actions. */
  const state = (title: string, actions?: ReactNode, more?: ReactNode) => (
    <div className="card memp-state">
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
    : !view.backend ? state(view.words ?? 'No memory is available.', <button type="button" onClick={onSettings}>Settings</button>)
    : !view.on ? state('Memory is off. Turn it on in Settings.', <button type="button" onClick={onSettings}>Settings</button>)
    : cwd === '' ? state(OPEN_A_CHAT)
    : undefined;
  const items = rows?.items ?? [];
  if (ready && sel !== undefined) {
    const shown = item?.id === sel ? item : undefined;
    const title = shown?.title ?? items.find((i) => i.id === sel)?.title ?? 'Note';
    const acts = shown?.own && !edit ? (
      <>
        {can('edit') && !shown.cut && <button type="button" className="primary" ref={editBtn} onClick={() => setEdit({ title: shown.title, text: shown.text, kind: shown.kind })}>Edit</button>}
        {can('hide') && !asking && (isHidden(shown.id) ? <button type="button" ref={hideBtn} onClick={() => void hide(false)}>Show again</button> : <button type="button" ref={hideBtn} onClick={() => setAsking(true)}>Hide</button>)}
      </>
    ) : undefined;
    return (
      <Page label="Memory">
        <div ref={noteRef} className="memp-note">
          <PageHeader title={title} back={{ label: 'Memory', onBack: closeNote }} actions={acts} />
          {asking && (
            <div role="group" aria-label="Hide this note" className="memp-confirm">
              <p>{CONFIRM}</p>
              <button type="button" onClick={() => void hide(true)}>Hide</button>
              <button type="button" autoFocus onClick={() => { back.current = 'hide'; setAsking(false); }}>Cancel</button>
            </div>
          )}
          {shown && (
            <section aria-label={shown.title} className="card memp-detail">
              {isHidden(shown.id) && <span className="memp-tag">Hidden</span>}
              {shown.usage && shown.usage.recalls > 0 && <p className="memp-meta">{usageWords(shown.usage)}</p>}
              <p className="memp-meta">
                {[shown.kind, shown.status, shown.updated && `updated ${shown.updated}`, (shown.byReins || shown.agent || shown.runId) && `by ${[shown.byReins ? 'Reins' : '', shown.agent, shown.runId && `run ${shown.runId}`].filter(Boolean).join(', ')}`, shown.source].filter(Boolean).join(', ')}
              </p>
              {edit ? (
                <form className="memp-edit" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                  <label className="memp-field">Title<input autoFocus value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
                  <label className="memp-field">Text<textarea rows={8} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></label>
                  <label className="memp-field">Kind
                    <Dropdown label="Kind" value={edit.kind} onChange={(v) => setEdit({ ...edit, kind: v })}
                      options={(kinds.includes(edit.kind) ? kinds : [edit.kind, ...kinds]).map((k) => ({ value: k, label: k }))} />
                  </label>
                  <div className="memp-row">
                    <button type="submit">Save</button>
                    <button type="button" onClick={() => { if (!drop()) return; back.current = 'edit'; setEdit(undefined); setWords(''); }}>Cancel</button>
                  </div>
                </form>
              ) : <p className="memp-text">{shown.text}{shown.cut && ' (cut short)'}</p>}
              {shown.cut && shown.own && can('edit') && <p className="hint">{TOO_LONG}</p>}
              {shown.paths && shown.paths.length > 0 && <p className="memp-meta">Files: {shown.paths.join(', ')}</p>}
              {shown.session && sessions.some((s) => s.id === shown.session) && <button type="button" onClick={() => onOpen(shown.session!)}>Open chat</button>}
              {can('history') && shown.history && shown.history.length > 0 && (
                <details>
                  <summary>History ({shown.history.length})</summary>
                  <ul className="memp-history">{shown.history.map((h, i) => <li key={i}><b>{h.at}</b> {h.text}</li>)}</ul>
                </details>
              )}
            </section>
          )}
          <p role="status" className={words === 'Saved.' ? 'hint' : 'bad'}>{words}</p>
        </div>
      </Page>
    );
  }

  let body;
  if (gate) body = gate;
  else if (health?.state === 'starting') body = null;
  else if (asked && view?.folder) body =<><FolderQuestion folder={view.folder} setFolder={(a) => void answerFolder(a)} />{acted !== '' && <p role="alert" className="bad">{acted}</p>}</>;
  else if (!ready) body = problem;
  else {
    const filtered = q !== '' || kind !== '' || byReins || hiddenToo;
    body = (
      <>
        <div className="memp-tidy">
          {tidy && <p>{tidyLine(tidy, hid.length, view?.core.staleDays)}</p>}
          {hid.some((c) => c.undone === undefined) && <button type="button" onClick={() => void undoTidy()}>Undo</button>}
          {tidyWords !== '' && <span role="status" className={tidyWords === 'Shown again.' ? 'hint' : 'bad'}>{tidyWords}</span>}
        </div>
        {listWords !== '' && <p role="alert" className="bad">{listWords}</p>}
        {rows && items.length === 0 && <p className="hint">{filtered ? 'No notes match.' : 'Nothing remembered here yet.'}</p>}
        <div ref={listRef} onKeyDown={onList}>
          {items.length > 0 && (
            <Card list label="Notes" upTo={items.findIndex((it) => it.id === lastOpen.current)}>
              {items.map((it) => (
                <ListRow key={it.id} id={it.id} label={it.title} onOpen={() => openNote(it.id)} line={
                  <>
                    <span className="memp-kind" title="Kind of note">{it.kind}</span>
                    <span>{it.own ? 'this project' : `${it.store ?? 'another store'} (read only)`}</span>
                    {it.byReins && <span className="memp-tag" title="Written by Reins">Reins</span>}
                    {isHidden(it.id) && <span className="memp-tag">Hidden</span>}
                  </>
                } />
              ))}
            </Card>
          )}
        </div>
        {rows?.more && <p className="hint">Showing {items.length}. There may be more: search or pick a kind to see others.</p>}
      </>
    );
  }

  return (
    <Page label="Memory">
      <PageHeader title="Memory" line={PAGE_LINE}
        actions={ready ? <button type="button" className="primary" aria-busy={tidyBusy} onClick={() => void tidyNow()}>Tidy now</button> : undefined} />
      <div className="memp-filters">
        <label className="memp-inline">Folder
          <Dropdown label="Folder" value={cwd} onChange={setPicked} options={folders.map((f) => ({ value: f, label: f }))} />
        </label>
        {ready && (
          <Fragment>
            <input type="search" className="memp-search" aria-label="Search notes" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search notes" />
            <label className="memp-inline">Kind
              <Dropdown label="Kind" value={kind} onChange={setKind} options={[{ value: '', label: 'any' }, ...kinds.map((k) => ({ value: k, label: k }))]} />
            </label>
            <span className="memp-inline" title="Show every note, or only the notes Reins wrote itself">Written by
              <span className="seg" role="group" aria-label="Written by">
                <button type="button" aria-pressed={!byReins} onClick={() => setByReins(false)}>Anyone</button>
                <button type="button" aria-pressed={byReins} onClick={() => setByReins(true)}>Reins</button>
              </span>
            </span>
            <label className="memp-inline" title="Also list the notes that were hidden from recall"><input type="checkbox" checked={hiddenToo} onChange={(e) => setHiddenToo(e.target.checked)} /> Hidden too</label>
          </Fragment>
        )}
      </div>
      <div aria-live="polite" className="memp-live">{view?.on && health?.state === 'starting' && state('Starting memory...')}</div>
      {body}
      <LearnedList />
    </Page>
  );
}
