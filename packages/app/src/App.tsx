import { useEffect, useRef, useState } from 'react';
import type { StepKind } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import type { TagEntry } from '@reins/server/tags.js';
import { ApiError, cleanRun, get, initToken, mergeRun, parallelRuns, post, readBranch, resumeAll, setCap, stopAll, stream } from './api.js';
import { branchJobs, inPool } from './changes.js';
import { busyPhase, groupedIds, type ParallelView } from './parallel.js';
import { ParallelStart } from './ParallelStart.js';
import { JobPrompt } from './JobPrompt.js';
import { setCards, setKinds } from './canvasKinds.js';
import { setConds } from './condKinds.js';
import { setQuestions } from './questions.js';
import { Chat, type Provider } from './Chat.js';
import { FirstRun } from './FirstRun.js';
import { cardsOf, type ChooserEntry, type PackRow } from './firstRunCards.js';
import { loadEditorState, makeSaver, type EditorState, type Tab } from './editorState.js';
import type { Engines } from './ProviderBanner.js';
import { MemoryPage, projectFirst } from './MemoryPage.js';
import { Providers } from './Providers.js';
import { Rail } from './Rail.js';
import { Agents, AgentsSide } from './AgentBoard.js';
import { ParallelGroup } from './ParallelGroup.js';
import { Pop } from './Pop.js';
import { agentRows, summary, type AgentFilter } from './agents.js';
import { Activity, type Side } from './Activity.js';
import { StatusBar } from './StatusBar.js';
import { CommandBox } from './CommandBox.js';
import { stepHook, type Cmd } from './commandBar.js';
import { KINDS } from './canvasKinds.js';
import { changes, failedNotes, NOTIFY_KEY, shouldNotify, type Note } from './notify.js';
import { applyTheme, readTheme, type Theme } from './theme.js';
import { readView, writeView } from './viewHash.js';
import './folder-wait.css';
import { title as sessionTitle, afterOf, dropSessions, finishReplay, initial, loadSessions, pageTitle, reduceAll, takeRefill, type SessionView, type State } from './state.js';

const loadedAt = Date.now();

const fromHash = () => readView(location.hash).s;
const hashUrl = (s: string | null, v: Side) => `${location.pathname}${location.search}#${writeView(location.hash, s, v)}`;

export function App() {
  const [token, setToken] = useState(() => initToken());
  const [st, setSt] = useState<State>(initial);
  const stRef = useRef<State>(st);
  const [engines, setEngines] = useState<Engines>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [catalogue, setCatalogue] = useState<TagEntry[]>([]);
  const [ready, setReady] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [selected, setSelected] = useState<string | null>(fromHash);
  const [tab, setTab] = useState<Tab>('chat');
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState(false);
  const [side, setSide] = useState<Side>(() => readView(location.hash).v ?? (fromHash() ? 'sessions' : 'agents')); // no side in the address: the session's, else the board
  const [agentFilter, setAgentFilter] = useState<AgentFilter>({ show: 'all' });
  const [panel, setPanel] = useState<string | null>(null); // the row whose detail is open on the board
  const [probSlot, setProbSlot] = useState<HTMLElement | null>(null); // the status bar's place for the open playbook's problem count
  const [slot, setSlot] = useState<HTMLElement | null>(null); // the Playbooks sidebar, where the open session's list is drawn
  const [renaming, setRenaming] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(() => readTheme(localStorage));
  const [pathBox, setPathBox] = useState(false);
  const [path, setPath] = useState('');
  const dirty = useRef(false);
  // The first-run screen (spec 7.3): the chooser entries while it is showing. Asked once; a failed or empty answer never holds the app back.
  const [firstRun, setFirstRun] = useState<ChooserEntry[] | undefined>();
  const [pack, setPack] = useState<PackRow[]>([]);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!token) return;
    get<{ firstRun: boolean; chooser: ChooserEntry[]; pack?: PackRow[]; mods: Array<{ id: string; kind: string; bundled: boolean }> }>('/api/mods')
      .then((r) => {
        const cards = cardsOf(r.chooser, r.mods.filter((m) => m.kind === 'provider' && m.bundled).map((m) => m.id));
        if (r.firstRun && cards.length) { setPack(r.pack ?? []); setFirstRun(cards); }
      })
      .catch(() => {})
      .finally(() => setAsked(true));
  }, [token]);

  // The faces of the blocks (core's and the mods'), asked once. The workspace waits for the answer, so a saved block of a mod's kind is not read as unknown.
  // Asked again on leaving Settings (a block may have been imported, trusted, disabled or removed there); the bump draws the new lists.
  const [kindsReady, setKindsReady] = useState(false);
  const [, drawKinds] = useState(0);
  const readKinds = () => get<{ kinds: unknown; conds: unknown; cards: unknown; questions: unknown }>('/api/kinds')
    .then((r) => { setKinds(r.kinds); setConds(r.conds); setCards(r.cards); setQuestions(r.questions); drawKinds((n) => n + 1); })
    .catch(() => {});
  useEffect(() => {
    if (!token) return;
    void readKinds().finally(() => setKindsReady(true));
  }, [token]);

  // Notifications: opt-in, asked for on the click only. Where the browser has none, or the page is not a secure context, the bell is not drawn.
  const canNotify = typeof Notification !== 'undefined' && window.isSecureContext;
  const [notifyOn, setNotifyOn] = useState(() => canNotify && localStorage.getItem(NOTIFY_KEY) === '1' && Notification.permission === 'granted');
  const notifyRef = useRef(notifyOn);
  notifyRef.current = notifyOn;
  const selectRef = useRef<(id: string) => void>(() => {});   // the latest select, for a click on a notification
  const tell = (notes: () => Note[]) => {
    if (!shouldNotify({ enabled: notifyRef.current, supported: canNotify, granted: canNotify && Notification.permission === 'granted', focused: document.hasFocus() })) return;
    for (const n of notes()) {
      const note = new Notification(n.title, { body: n.body, tag: n.sessionId });
      note.onclick = () => { window.focus(); selectRef.current(n.sessionId); note.close(); };
    }
  };
  const commit = (next: State) => { tell(() => changes(stRef.current, next)); stRef.current = next; setSt(next); };
  const toggleNotify = async () => {
    if (notifyOn) { localStorage.setItem(NOTIFY_KEY, '0'); setNotifyOn(false); return; }
    const ok = (Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission) === 'granted';
    if (!ok) return flash('Notifications are blocked in this browser.');
    localStorage.setItem(NOTIFY_KEY, '1');
    setNotifyOn(true);
  };

  useEffect(() => {
    if (!token) return;
    let es: EventSource | undefined;
    let stopped = false;
    const buffer: LogRow[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const rows = buffer.splice(0);
      if (rows.length) commit(reduceAll(stRef.current, rows, loadedAt));
    };

    async function connect() {
      try {
        const r = await get<{ sessions: SessionView[]; engines: Engines; providers?: Provider[] }>('/api/state');
        if (stopped) return;
        commit(dropSessions(loadSessions(stRef.current, r.sessions), Object.keys(stRef.current.sessions).filter((id) => !r.sessions.some((v) => v.id === id))));
        setEngines(r.engines);
        setProviders(r.providers ?? []);
        setReady(true);
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 401) return setToken(null);
        setReconnecting(true);
        setTimeout(() => void connect(), 1000);
        return;
      }
      void refreshParallel();
      flush();
      es = stream(afterOf(stRef.current));
      es.onopen = () => setReconnecting(false);
      es.addEventListener('replay_done', () => {
        clearTimeout(timer);
        flush();
        commit(finishReplay(stRef.current));
      });
      es.onmessage = (m) => {
        buffer.push(JSON.parse(m.data));
        // A timer, not requestAnimationFrame: rAF never fires in a background tab, so a waiting badge would never show.
        timer ??= setTimeout(flush, 16);
      };
      es.onerror = () => {
        es?.close();
        setReconnecting(true);
        setTimeout(() => void connect(), 1000);
      };
    }
    void connect();
    get<{ tags: TagEntry[] }>('/api/tags').then((r) => setCatalogue(r.tags)).catch(() => {});
    return () => { stopped = true; es?.close(); clearTimeout(timer); };
  }, [token]);

  // Leaving Settings: a provider may have been installed, disabled or removed, so the lists, the probes and each session's provider status are read again.
  useEffect(() => {
    if (settings || !ready) return;
    void readKinds();
    get<{ sessions: SessionView[]; engines: Engines; providers?: Provider[] }>('/api/state').then((r) => {
      commit(loadSessions(stRef.current, r.sessions));
      setEngines(r.engines);
      setProviders(r.providers ?? []);
    }).catch(() => {});
  }, [settings]);

  // Editor state per cwd. The saver stays silent until the stored state has loaded, so an early change can't overwrite it.
  const [editor, setEditor] = useState<Record<string, EditorState>>({});
  const editorRef = useRef(editor);
  editorRef.current = editor;
  // Memory > Drafts > [Open in editor] on a folder whose editor state has not loaded yet: applied by the load effect below.
  const pendingOpen = useRef<{ cwd: string; path: string } | undefined>(undefined);
  const saver = useRef<{ cwd: string; s: ReturnType<typeof makeSaver> } | undefined>(undefined);
  useEffect(() => {
    const flush = () => saver.current?.s.flush();
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);
  const view = useRef({ selected, tab });
  view.current = { selected, tab };
  const cwd = selected ? st.sessions[selected]?.cwd : undefined;

  useEffect(() => {
    if (!cwd || !kindsReady) return;
    saver.current?.s.flush();
    const s = makeSaver(cwd, undefined, undefined, (e) => flash(`Could not save the workspace layout: ${e.message}`));
    saver.current = { cwd, s };
    const known = editorRef.current[cwd];
    if (known) return s.ready(known);
    const at = view.current;
    let off = false;
    void loadEditorState(cwd, (n) => flash(`${n} loose block${n === 1 ? '' : 's'} could not be read and ${n === 1 ? 'was' : 'were'} dropped.`)).then((state) => {
      if (off) return;
      const same = view.current.selected === at.selected && view.current.tab === at.tab;
      const merged = same ? state : { ...state, tab: view.current.tab };
      if (same && state.tab) setTab(state.tab);
      editorRef.current = { ...editorRef.current, [cwd]: merged };
      setEditor(editorRef.current);
      s.ready(merged);
      if (pendingOpen.current?.cwd === cwd) { const file = pendingOpen.current.path; pendingOpen.current = undefined; onState(cwd, { workflow: file, tab: 'text' }); setTab('text'); }
    });
    return () => { off = true; };
  }, [cwd, kindsReady]);

  const onState = (c: string, patch: Partial<EditorState>) => {
    const cur = editorRef.current[c];
    if (!cur) return;
    editorRef.current = { ...editorRef.current, [c]: { ...cur, ...patch } };
    setEditor(editorRef.current);
    if (saver.current?.cwd === c) saver.current.s.set(patch);
  };

  const flash = (m: string) => { setNotice(m); setTimeout(() => setNotice(''), 4000); };
  // The parallel runs (spec 5B): read at connect, after each group action, and when the number of sessions changes. A failed read only flashes.
  const [parallel, setParallel] = useState<ParallelView[]>([]);
  const parallelRef = useRef<ParallelView[]>([]);
  const refreshParallel = () => parallelRuns().then((next) => { const prev = parallelRef.current; parallelRef.current = next; tell(() => failedNotes(prev, next)); setParallel(next); }).catch((e) => flash(`Could not read the parallel runs: ${(e as Error).message}`));
  const sessionCount = Object.keys(st.sessions).length;
  useEffect(() => { if (ready) void refreshParallel(); }, [sessionCount]);
  const busy = parallel.some(busyPhase);
  useEffect(() => { if (!busy) return; const t = setInterval(() => void refreshParallel(), 3000); return () => clearInterval(t); }, [busy]);
  // The branch of each folder on the board: one call per folder, four at a time, again when a session's status changes. A parallel task names its own.
  const [folderBranch, setFolderBranch] = useState<Record<string, string>>({});
  const branchKey = side === 'agents' ? `${Object.values(st.sessions).map((s) => `${s.id}:${s.status}`).join()}|${[...groupedIds(parallel)].join()}` : '';
  useEffect(() => {
    if (!branchKey) return;
    let on = true;
    void inPool(branchJobs(st, parallel).map(({ cwd, id }) => async () => {
      const b = await readBranch(id);
      if (on) setFolderBranch((m) => (m[cwd] === (b ?? '') ? m : { ...m, [cwd]: b ?? '' }));
    }), 4);
    return () => { on = false; };
  }, [branchKey]);
  const groupAction = (act: () => Promise<unknown>) => act().catch((e) => flash((e as Error).message)).then(() => refreshParallel());
  const resumeAllFlash = (id: string) => groupAction(async () => {
    const r = await resumeAll(id);
    const list = Array.isArray(r.results) ? (r.results as Array<{ name?: string; result?: string; words?: string }>) : [];
    if (list.length) flash(list.map((t) => `${t.name ?? '?'}: ${t.result ?? '?'}${t.words ? ` (${t.words})` : ''}`).join('; '));
  });
  const cleanGroup = (id: string) => void groupAction(async () => {
    const r = await cleanRun(id);
    // A removed task's session is gone from the server too (loadSessions only adds).
    if (r.forgotten) commit(dropSessions(stRef.current, (parallel.find((p) => p.id === id)?.tasks ?? []).filter((t) => r.removed.includes(t.name)).map((t) => t.sessionId)));
    if (r.kept.length) flash(`Kept: ${r.kept.map((k) => `${k.name} (${k.why})`).join(', ')}.`);
  });
  const leave = () => !dirty.current || window.confirm('Discard unsaved changes?');
  const select = (id: string) => {
    if (id !== selected && !leave()) return;
    setSettings(false);
    setSide('sessions');
    setSelected(id);
    setTab('chat');
  };

  // The address follows the side and the session. A new side is a new history entry (Back returns to the one before); the first write and a change of session alone only replace.
  const wrote = useRef(false);
  useEffect(() => {
    const first = !wrote.current;
    wrote.current = true;
    const at = readView(location.hash);
    if (at.v === side && (selected === null || at.s === selected)) return;
    const url = hashUrl(selected, side);
    if (first || at.v === side) history.replaceState(null, '', url); else history.pushState(null, '', url);
  }, [side, selected]);
  // Back and Forward: the side and the session come from the address again. Unsaved changes ask first, and a refusal puts the address back.
  const here = useRef({ side, selected });
  here.current = { side, selected };
  useEffect(() => {
    const on = () => {
      const at = readView(location.hash);
      const v = at.v ?? (at.s ? 'sessions' : 'agents');
      if (v === here.current.side && (at.s === null || at.s === here.current.selected)) return;
      if (!leave()) { history.pushState(null, '', hashUrl(here.current.selected, here.current.side)); return; }
      setSettings(false);
      setGrow(undefined);
      setSide(v);
      if (at.s && at.s !== here.current.selected) { setSelected(at.s); setTab('chat'); }
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // The session of the folder that holds `file` (any open session for the user's own playbooks), the Playbooks side, the Code tab on that file.
  const openPlaybook = (file: string) => {
    const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
    const live = Object.values(st.sessions).filter((s) => s.status !== 'closed');
    const owner = live.find((s) => norm(file).startsWith(`${norm(s.cwd).replace(/\/$/, '')}/`)) ?? live.find((s) => s.id === selected) ?? live[0];
    if (!owner) { flash('Open a session first.'); return; }
    select(owner.id);
    setSide('playbooks');
    if (editorRef.current[owner.cwd]) { onState(owner.cwd, { workflow: file, tab: 'text' }); setTab('text'); } else pendingOpen.current = { cwd: owner.cwd, path: file };
  };

  const start = async (cwd: string) => {
    try {
      const v = await post<SessionView>('/api/sessions', { cwd });
      commit(loadSessions(stRef.current, [v]));
      select(v.id);
    } catch (e) {
      flash((e as Error).message);
    }
  };
  // The folder chooser is a window of the computer, outside the page: while the request waits, the page says so (the button, the + and Ctrl+O all come here).
  const [choosing, setChoosing] = useState(false);
  const newSession = async () => {
    setChoosing(true);
    try {
      const r = await post<{ path?: string; cancelled?: boolean }>('/api/pick-folder');
      setChoosing(false);
      if (r.path) await start(r.path);
    } catch (e) {
      setChoosing(false);
      if (e instanceof ApiError && e.status === 501) setPathBox(true);
      else flash((e as Error).message);
    }
  };
  // above the early returns: a token-less or loading page keeps the title of the last state, never a hook-order change
  const title = pageTitle(st);
  useEffect(() => { document.title = title; }, [title]);
  selectRef.current = select;
  const newRef = useRef(newSession);
  newRef.current = newSession;
  // Ctrl+K: the command bar. The playbooks of the open session are read when it opens.
  const [bar, setBar] = useState<Array<{ path: string; name: string }> | null>(null);
  const openBar = () => {
    setBar((b) => b ?? []);
    const open = view.current.selected ? stRef.current.sessions[view.current.selected] : undefined;
    if (open) get<{ workflows: Array<{ path: string; name: string }> }>(`/api/workflows?cwd=${encodeURIComponent(open.cwd)}`).then((r) => setBar((b) => (b ? r.workflows : b))).catch(() => {});
  };
  const barRef = useRef(openBar);
  barRef.current = openBar;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void newRef.current();
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        barRef.current();
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // Memory on or off, read at start and when Settings closes (a failure means off): the chat rows show their memory buttons only while it is on.
  const [memoryOn, setMemoryOn] = useState(false);
  useEffect(() => {
    if (!token || settings) return;
    get<{ on: boolean }>('/api/memory/on').then((r) => setMemoryOn(r.on === true)).catch(() => setMemoryOn(false));
  }, [token, settings]);
  // A chat row's button opens the Memory page on a tab: Preferences filled in, or one draft. `back` remembers the button; once the chat shows again it takes the focus back.
  const [grow, setGrow] = useState<{ sessionId: string; tab: 'preferences' | 'drafts'; fill?: { text: string; from: { sessionId: string; seq: number } }; draft?: string }>();
  const back = useRef<{ sessionId: string; seq: string; which: string } | undefined>(undefined);
  useEffect(() => {
    const b = back.current;
    if (!b || side !== 'sessions' || selected !== b.sessionId || tab !== 'chat' || settings) return;
    const h = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`button[data-grow="${b.which}"][data-seq="${b.seq}"]`);
      if (el) { el.focus(); back.current = undefined; }
    });
    return () => cancelAnimationFrame(h);
  }, [side, selected, tab, settings]);

  if (!token) return <div className="center"><h1>Reins</h1><p>Open the address <code>reins</code> printed.</p></div>;
  if (!ready || !asked) return <div className="center"><p>{reconnecting ? 'Reconnecting…' : 'Loading…'}</p></div>;
  if (firstRun) return <div className="app"><FirstRun cards={firstRun} pack={pack} onLeave={() => setFirstRun(undefined)} /></div>;

  const sess = selected ? st.sessions[selected] : undefined;
  const board = side === 'agents' ? agentRows(st, parallel, Object.fromEntries(Object.values(st.sessions).filter((s) => folderBranch[s.cwd]).map((s) => [s.id, folderBranch[s.cwd]!]))) : [];
  // Chat goes with the Sessions list; the Playbook goes with the Playbooks list (the Playbook tab itself leaves the list alone)
  const toTab = (t: Tab) => {
    if (!sess || (t !== tab && t === 'chat' && !leave())) return;
    if (t === 'chat') setSide('sessions');
    setTab(t);
    if (t !== tab) onState(sess.cwd, { tab: t });
  };

  const goSide = (s: Side) => { if (s === 'agents' || s === 'memory') { if (!leave()) return; dirty.current = false; } setSettings(false); setGrow(undefined); if (s !== 'sessions') back.current = undefined; setSide(s); if (s === 'playbooks' && sess && tab === 'chat') toTab('blocks'); };
  const openGrow = (g: NonNullable<typeof grow>, key: { seq: string; which: string } | undefined) => {
    if (!leave()) return;
    dirty.current = false;
    back.current = key ? { sessionId: g.sessionId, ...key } : undefined;
    setSettings(false); setGrow(g); setSide('memory');
  };
  // The button that was pressed carries its own place (D3a's data-grow and data-seq); a Review or Save button does not tell the action its row.
  const pressed = () => {
    const b = document.activeElement?.closest<HTMLElement>('button[data-grow]');
    const seq = b?.getAttribute('data-seq'), which = b?.getAttribute('data-grow');
    return seq && which ? { seq, which } : undefined;
  };
  const flip = () => { const next = theme === 'dark' ? 'light' : 'dark'; applyTheme(next); setTheme(next); };
  // What the command bar offers. What does not apply is left out: a playbook needs an idle session, a step needs the Playbook open.
  const commands = (): Cmd[] => {
    const list = bar ?? [];
    const cmds: Cmd[] = [{ id: 'new', group: 'Actions', label: 'New session', hint: 'Ctrl O', run: () => void newSession() }];
    for (const s of Object.values(st.sessions)) cmds.push({ id: `s:${s.id}`, group: 'Sessions', label: sessionTitle(s), hint: s.cwd.split(/[\\/]/).filter(Boolean).pop(), run: () => select(s.id) });
    if (sess?.status === 'idle') for (const w of list) cmds.push({ id: `p:${w.path}`, group: 'Playbooks', label: `Run ${w.name}`, run: () => { post(`/api/sessions/${sess.id}/run`, { path: w.path }).catch((e) => flash(e.message)); } });
    if (stepHook.add) for (const k of Object.keys(KINDS) as StepKind[]) { const label = KINDS[k]?.card?.label; if (label) cmds.push({ id: `k:${k}`, group: 'Steps', label: `Add ${label}`, run: () => stepHook.add?.(k) }); }
    cmds.push({ id: 'theme', group: 'Actions', label: theme === 'dark' ? 'Use the light theme' : 'Use the dark theme', run: flip });
    for (const [s, label] of [['sessions', 'Sessions'], ['playbooks', 'Playbooks'], ['agents', 'Agents']] as const) if (settings || side !== s) cmds.push({ id: `v:${s}`, group: 'Views', label, run: () => goSide(s) });
    return cmds;
  };

  return (
    <div className="shell">
      <Activity side={settings ? undefined : side} settings={settings} theme={theme}
        needs={Object.values(st.sessions).some((s) => s.status === 'waiting' || s.open.length > 0)}
        onSide={goSide}
        onSettings={() => { if (leave()) setSettings(true); }}
        onTheme={flip} />
      {side === 'agents' ? <AgentsSide rows={board} runs={parallel} filter={agentFilter} onFilter={setAgentFilter}
        start={<Pop icon="plus" label="Run in parallel" text="Run in parallel" role="dialog">{(close) => <ParallelStart cwd={'cwd' in agentFilter ? agentFilter.cwd : cwd} inPop={close} onStarted={() => void refreshParallel()} onError={flash} />}</Pop>}
      /> : side === 'playbooks' ? <aside className="rail" aria-label="Playbooks" ref={setSlot}><div className="sidehead"><b>Playbooks</b></div>{!sess && <p className="hint">Select a session first.</p>}</aside> : (
        <Rail
          state={st} selected={selected} onSelect={select} onNew={() => void newSession()} onPlus={(cwd) => void start(cwd)} onSearch={openBar}
          onRename={(id, title) => { post(`/api/sessions/${id}/settings`, { title }).catch((e) => flash(e.message)); }}
          renaming={renaming} onRenaming={setRenaming}
          parallel={parallel}
          pathBox={pathBox && (
            <form className="pathbox" onSubmit={(e) => { e.preventDefault(); void start(path.trim()).then(() => setPath('')); }}>
              <label>No folder picker here. Absolute folder path
                <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/home/me/project" />
              </label>
              <button type="submit" disabled={!path.trim()}>Start</button>
            </form>
          )}
        />
      )}
      {settings ? <Providers onClose={() => setSettings(false)} /> : side === 'agents' ? (
        <Agents st={st} rows={board} runs={parallel} filter={agentFilter} panel={panel} onPanel={setPanel} onChat={select} onNew={() => void newSession()} onError={flash}
          group={'group' in agentFilter ? <ParallelGroup state={st} parallel={parallel.filter((r) => r.id === agentFilter.group)}
            onStopAll={(id) => void groupAction(() => stopAll(id))} onResumeAll={(id) => void resumeAllFlash(id)} onCap={(id, usd) => void groupAction(() => setCap(id, usd))} onMerge={(id) => void groupAction(() => mergeRun(id))} onClean={cleanGroup} /> : undefined} />
      ) : side === 'memory' ? (
        <MemoryPage sessions={((l) => (grow?.tab === 'drafts' ? projectFirst(l, parallel.flatMap((r) => r.job?.tasks.map((x) => x.dir) ?? [])) : l))(Object.values(st.sessions).filter((s) => s.status !== 'closed').map((s) => ({ id: s.id, cwd: s.cwd })).sort((a, b) => Number(b.id === grow?.sessionId) - Number(a.id === grow?.sessionId)))}
          {...(grow ? { tab: grow.tab, ...(grow.fill ? { fill: grow.fill } : {}), ...(grow.draft ? { draft: grow.draft } : {}) } : {})} onSettings={() => { if (leave()) setSettings(true); }} onOpen={select} onOpenPlaybook={openPlaybook} />
      ) : sess ? (
        <Chat
          key={sess.id} sess={sess} catalogue={catalogue} providers={providers} engines={engines} tab={tab} onRename={() => { setSide('sessions'); setRenaming(sess.id); }}
          onTab={toTab} slot={slot} problems={probSlot}
          restore={editor[sess.cwd]} onState={(p) => onState(sess.cwd, p)}
          onDirty={(d) => { dirty.current = d; }} onError={flash}
          memoryOn={memoryOn}
          onPrefer={(text, from) => openGrow({ sessionId: from.sessionId, tab: 'preferences', fill: { text, from } }, { seq: String(from.seq), which: 'prefer' })}
          onOpenDraft={(id) => openGrow({ sessionId: sess.id, tab: 'drafts', draft: id }, pressed())}
          takeRefill={(input) => {
            const r = takeRefill(stRef.current, sess.id, input);
            if (r.state !== stRef.current) queueMicrotask(() => commit(r.state));
            return r.text;
          }}
        />
      ) : (
        <main className="chat empty"><p className="hint">{Object.keys(st.sessions).length ? 'Select a session.' : 'No sessions yet. New session, or Ctrl+O'}</p></main>
      )}
      <StatusBar sess={side === 'agents' && !settings ? undefined : sess} {...(side === 'agents' && !settings ? { totals: summary(st, Date.now()) } : {})} problems={setProbSlot} providers={providers} engines={engines} reconnecting={reconnecting} {...(canNotify ? { bell: { on: notifyOn, toggle: () => void toggleNotify() } } : {})} />
      {bar && <CommandBox items={commands()} onClose={() => setBar(null)} />}
      {choosing && <p className="toast calm" role="status">A folder window opened on your computer. Choose your project folder there.</p>}
      {notice && <div className="toast" role="alert">{notice}</div>}
      <JobPrompt />
    </div>
  );
}
