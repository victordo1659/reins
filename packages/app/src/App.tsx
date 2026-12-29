import { useEffect, useRef, useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import type { LogRow } from '@reins/server/store.js';
import { ApiError, cleanRun, get, initToken, mergeRun, parallelRuns, post, put, readBranch, resumeAll, setCap, stopAll, stream } from './api.js';
import { branchJobs, inPool } from './changes.js';
import { linkNext, setGone, type Link } from './link.js';
import { busyPhase, groupedIds, type ParallelView } from './parallel.js';
import { ParallelStart } from './ParallelStart.js';
import { JobPrompt } from './JobPrompt.js';
import { setCards, setKinds } from './canvasKinds.js';
import { setConds } from './condKinds.js';
import { setQuestions } from './questions.js';
import { Chat, type Provider } from './Chat.js';
import { FrontDoor, PickFolder, newestChatIn, recentFolders } from './FrontDoor.js';
import { isLoginRow, LOGIN_EVENT } from './LogIn.js';
import { StartPanel } from './StartPanel.js';
import { loadEditorState, makeSaver, type EditorState, type Tab } from './editorState.js';
import { MemoryPage } from './MemoryPage.js';
import { SchedulePage } from './SchedulePage.js';
import { RunningPage } from './RunningPage.js';
import { UsagePage } from './UsagePage.js';
import { Settings } from './settings/Settings.js';
import { SECTIONS } from './settings/index.js';
import { changesPick } from './JobChanges.js';
import { Rail } from './Rail.js';
import { Agents } from './AgentBoard.js';
import { ParallelGroup } from './ParallelGroup.js';
import { Pop } from './Pop.js';
import { agentRows, stateOf, summary, type AgentFilter } from './agents.js';
import { SIDE_TOGGLE, Sidebar, useNarrow, type Side } from './Sidebar.js';
import { InboxPage } from './InboxPage.js';
import { ModsPage } from './ModsPage.js';
import { Empty, Page, PageHeader, type PageTabs } from './parts.js';
import { FilesSide } from './FilesSide.js';
import { StatusBar } from './StatusBar.js';
import { CommandBox } from './CommandBox.js';
import { OPEN_MARKETPLACE, openMarketplace } from './ModStore.js';
import { NEW_CHAT } from './palette.js';
import { Welcome } from './Welcome.js';
import { appCommands, type Cmd } from './commandBar.js';
import { hitCmds, searchChats } from './find.js';
import { CHAT_GONE, OPEN_RUN, say, SAY, type Say } from './appEvents.js';
import { matchShortcut, useShortcut } from './shortcuts.js';
import { ChatTabs } from './ChatTabs.js';
import { archiveWithUndo, togglePin, type MenuItem } from './ContextMenu.js';
import { pruneUnsent } from './unsent.js';
import { next, nth } from './tabs.js';
import { closeIn, join as joinPanes, MAX_PANES, move as moveTo, openIn, order, paneOf, prune, readLayout, resize, split as splitAt, windowStore, writeLayout, type Layout } from './layout.js';
import { Panes } from './Panes.js';
import { changes, failedNotes, holdFocus, isDesktop, noteTag, NOTIFY_KEY, notifyChosen, otherFocused, shouldNotify, type Note } from './notify.js';
import { applyTheme, readTheme, shownTheme, THEME_EVENT, type Theme } from './theme.js';
import { rect } from './zoom.js';
import { newEntry, readView, writeView } from './viewHash.js';
import './folder-wait.css';
import { afterOf, dropSessions, finishReplay, initial, loadSessions, openQuestions, pageTitle, reduceAll, takeRefill, title as sessionTitle, type SessionView, type State } from './state.js';
import { KeysDialog } from './KeysDialog.js';
import { usePanel } from './panels.js';
import { SideGrip } from './Grip.js';
import { downloadChat } from './chat-export.js';
import { stopSession } from './RunLine.js';
import { compressBlock, compressBusy, hasReplied } from './usage.js';
import { dismissAllPark, park as parkNow, parkItem, parkState, unpark, type ParkView } from './api.js';
import { PARK_ASK, setPark, setResume, usePark } from './parkState.js';
import { ResumeCard } from './ResumeCard.js';

const loadedAt = Date.now();
/** W48: reads the park state into parkState (at connect and on the stream's park event). */
const readParkNow = () => { parkState().then(setPark, (e: Error) => say(`Could not read the park state: ${e.message}`)); };

const fromHash = () => readView(location.hash).s;
/** The parts of the address beyond the side and the chat: the front door, the Changes view, the editor tab of a playbook (only with a chat), the open Settings section. */
const moreOf = (v: { door: boolean; changed: string | null; file: string | null; tab: Tab; selected: string | null; settings: string | null; detail: string | null }) => ({ ...(v.door ? { start: true as const } : {}), ...(v.changed ? { c: v.changed } : {}), ...(v.file ? { f: v.file } : {}), ...(v.selected && v.tab !== 'chat' ? { t: v.tab } : {}), ...(v.settings !== null ? { set: v.settings } : {}), ...(v.detail ? { d: v.detail } : {}) });
const hashUrl = (s: string | null, v: Side, more: ReturnType<typeof moreOf>) => `${location.pathname}${location.search}#${writeView(location.hash, s, v, more)}`;

export function App() {
  const [token, setToken] = useState(() => initToken());
  const [st, setSt] = useState<State>(initial);
  const stRef = useRef<State>(st);
  // Which provider new chats use, as the server says (/api/state); the app never works it out.
  const [defaultProvider, setDefaultProvider] = useState('');
  const [plainFolder, setPlainFolder] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [ready, setReady] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  // W49 T9: the time of the last word from the server (a row or the stream's beat), and the bar made from it.
  const lastWord = useRef(Date.now());
  const down = useRef(false);   // the last try to connect found nothing at the server's address
  const [link, setLink] = useState<Link>({ gone: false });
  useEffect(() => {
    const t = setInterval(() => setLink((p) => linkNext(p, Date.now(), lastWord.current, down.current)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setGone(link.gone), [link.gone]);
  const [selected, setSelected] = useState<string | null>(fromHash);
  // The panes and the open chats in each (reins-layout). Changed through setLayout, which keeps layoutRef current at once, so a handler never reads a stale layout.
  // Each window has its own copy (W59). Made once: `w=1` in the address marks a window opened for one chat.
  const [store] = useState(() => windowStore(sessionStorage, localStorage, new URLSearchParams(location.hash.slice(1)).get('w') === '1' ? (fromHash() ?? '') : null));
  const [layout, setLayoutState] = useState(() => readLayout(store));
  const [onePane, setOnePane] = useState(false); // the window is too small for all panes
  useEffect(() => holdFocus(), []);
  const layoutRef = useRef(layout);
  const setLayout = (f: (l: Layout) => Layout) => { const n = f(layoutRef.current); if (n !== layoutRef.current) { layoutRef.current = n; setLayoutState(n); } };
  const tabs = layout.panes[layout.focus]!.tabs; // the focused pane's open chats, in order
  const [tab, setTab] = useState<Tab>(() => readView(location.hash).t ?? 'chat');
  const [toast, setToast] = useState<Say | null>(null); // the red or calm toast say asked for
  const [hold, setHold] = useState(false); // the pointer or focus is on it: its timer waits
  const [settings, setSettings] = useState<string | null>(() => readView(location.hash).set); // the open Settings section (set=<id> in the address, `all` for the list), or null
  const [detail, setDetail] = useState<string | null>(() => readView(location.hash).d ?? null); // a page's open job or mod (d=<id>)
  const [side, setSide] = useState<Side>(() => readView(location.hash).v ?? (fromHash() ? 'sessions' : 'agents')); // no side in the address: the session's, else the board
  const [agentFilter, setAgentFilter] = useState<AgentFilter>({ show: 'all' });
  const [panel, setPanel] = useState<string | null>(null); // the row whose detail is open on the board
  const [probSlot, setProbSlot] = useState<HTMLElement | null>(null); // the status bar's place for the open playbook's problem count
  const [slot, setSlot] = useState<HTMLElement | null>(null); // the Playbooks sidebar, where the open session's list is drawn
  const [renaming, setRenaming] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(() => shownTheme(readTheme(localStorage)));
  useEffect(() => {
    const on = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener(THEME_EVENT, on);
    return () => window.removeEventListener(THEME_EVENT, on);
  }, []);
  const [pathBox, setPathBox] = useState(false);
  const [path, setPath] = useState('');
  const dirty = useRef(false);
  // a new number draws a page's form anew: a yes to "Discard unsaved changes?" on the page's own side button empties it
  const [pageKey, setPageKey] = useState(0);
  const [door, setDoor] = useState(() => readView(location.hash).start); // the front door asked for (v=start); it also shows by itself while no chat is open
  const [changed, setChanged] = useState<string | null>(() => readView(location.hash).c); // the Changes view the address names (a point id, 'folder' or a board row key)
  const [file, setFile] = useState<string | null>(() => readView(location.hash).f); // the file the address names (f=<path>), shown in the focused pane in place of its chat

  // The faces of the blocks (core's and the mods'), asked once. The workspace waits for the answer, so a saved block of a mod's kind is not read as unknown.
  // Asked again on leaving Settings (a block may have been imported, trusted, disabled or removed there); the bump draws the new lists.
  const [kindsReady, setKindsReady] = useState(false);
  const [, drawKinds] = useState(0);
  const blocksWarned = useRef(false); // a failed read is said once, not on every read after Settings
  const readKinds = () => get<{ kinds: unknown; conds: unknown; cards: unknown; questions: unknown }>('/api/kinds')
    .then((r) => { setKinds(r.kinds); setConds(r.conds); setCards(r.cards); setQuestions(r.questions); drawKinds((n) => n + 1); })
    .catch((e: Error) => { if (!blocksWarned.current) { blocksWarned.current = true; say(`Could not read the blocks: ${e.message}`); } });
  useEffect(() => {
    if (!token) return;
    void readKinds().finally(() => setKindsReady(true));
  }, [token]);

  // Notifications: opt-in, asked for on the click only. Where the browser has none, or the page is not a secure context, the bell is not drawn.
  const canNotify = typeof Notification !== 'undefined' && window.isSecureContext;
  // On when chosen; the desktop app is on by default (stored is null) once the permission is granted.
  const chosen = () => canNotify && Notification.permission === 'granted' && notifyChosen(localStorage.getItem(NOTIFY_KEY), navigator.userAgent);
  const [notifyOn, setNotifyOn] = useState(chosen);
  const [offer, setOffer] = useState(false);   // the one-line ask for the browser, shown at the first send
  const offered = useRef(false);
  const selectRef = useRef<(id: string) => void>(() => {});   // the latest select, for a click on a notification
  const showRef = useRef<(id: string) => void>(() => {});     // the latest show, for the effects that were set up once
  const tell = (notes: () => Note[]) => {
    // the choice is read now, not at load: another window may have changed it
    if (!shouldNotify({ enabled: chosen(), supported: canNotify, granted: canNotify && Notification.permission === 'granted', focused: document.hasFocus() })) return;
    const list = notes(); // read now: the caller changes the state right after
    if (!list.length) return;
    void otherFocused().then((other) => {
      if (other) return; // the person looks at another window of Reins
      for (const n of list) {
        const note = new Notification(n.title, { body: n.body, tag: noteTag(n), silent: true });
        note.onclick = () => { window.focus(); selectRef.current(n.sessionId); note.close(); };
      }
    });
  };
  // The first message the user sends in this page load, with nothing decided yet: offer the alert once (the browser only; the desktop app has it on).
  const firstSend = (prev: State, next: State) => next.replayed && Object.values(next.sessions).some((s) => { const was = prev.sessions[s.id]; return !!was && s.rows.some((r) => r.seq > was.lastSeq && r.type === 'message' && (r.data as { role?: string } | undefined)?.role === 'user'); });
  const commit = (next: State) => {
    tell(() => changes(stRef.current, next));
    if (!offered.current && canNotify && localStorage.getItem(NOTIFY_KEY) === null && !isDesktop(navigator.userAgent) && firstSend(stRef.current, next)) { offered.current = true; setOffer(true); }
    stRef.current = next; setSt(next);
  };
  const toggleNotify = async () => {
    if (notifyOn) { localStorage.setItem(NOTIFY_KEY, '0'); setNotifyOn(false); return; }
    const ok = (Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission) === 'granted';
    if (!ok) return say('Notifications are blocked in this browser.');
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
        const r = await get<{ sessions: SessionView[]; autoApprove?: boolean; plainFolder?: string; defaultProvider?: string; providers?: Provider[] }>('/api/state');
        if (stopped) return;
        down.current = false;
        setPlainFolder(r.plainFolder ?? '');
        commit(dropSessions(loadSessions(stRef.current, r.sessions, r.autoApprove),Object.keys(stRef.current.sessions).filter((id) => !r.sessions.some((v) => v.id === id))));
        setDefaultProvider(r.defaultProvider ?? '');
        setProviders(r.providers ?? []);
        setReady(true);
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 401) return setToken(null);
        down.current = e instanceof ApiError && e.status === 0;
        setReconnecting(true);
        setTimeout(() => void connect(), 1000);
        return;
      }
      void refreshParallel();
      readParkNow();
      flush();
      const { panes } = layoutRef.current;
      es = stream(afterOf(stRef.current), [view.current.selected, ...Object.values(panes).map((p) => p.active)].filter((id): id is string => !!id));
      es.addEventListener('park', readParkNow);   // W48: the park state changed
      es.addEventListener('chats', () => window.dispatchEvent(new CustomEvent<string>(CHAT_GONE, { detail: '' })));   // W57: a pin changed, here or in another window
      es.addEventListener('models', () => window.dispatchEvent(new Event(LOGIN_EVENT)));   // a provider's own model list changed: the pickers read it
      es.onopen = () => { lastWord.current = Date.now(); setReconnecting(false); };
      es.addEventListener('beat', () => { lastWord.current = Date.now(); });
      es.addEventListener('replay_done', () => {
        clearTimeout(timer);
        flush();
        commit(finishReplay(stRef.current));
      });
      es.onmessage = (m) => {
        const row: LogRow = JSON.parse(m.data);
        lastWord.current = Date.now();
        buffer.push(row);
        if (isLoginRow(row)) window.dispatchEvent(new Event(LOGIN_EVENT));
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
    return () => { stopped = true; es?.close(); clearTimeout(timer); };
  }, [token]);

  // A login was saved, or a row says one is needed: the status bar and the pickers show the provider's state as the server has it now.
  useEffect(() => {
    const reread = () => void get<{ sessions: SessionView[]; defaultProvider?: string; providers?: Provider[] }>('/api/state').then((r) => {
      setDefaultProvider(r.defaultProvider ?? '');
      setProviders(r.providers ?? []);
    }).catch(() => {});
    // A window open for days: coming back to it asks again, so a model that came out meanwhile shows with no restart. The server asks a provider once per 10 minutes at most.
    let at = Date.now();
    const back = () => { if (Date.now() - at > 10 * 60_000) { at = Date.now(); reread(); } };
    window.addEventListener(LOGIN_EVENT, reread);
    window.addEventListener('focus', back);
    return () => { window.removeEventListener(LOGIN_EVENT, reread); window.removeEventListener('focus', back); };
  }, []);

  // Every chat's provider status, the providers and the default, as the server has them now.
  const rereadState = () => get<{ sessions: SessionView[]; autoApprove?: boolean; defaultProvider?: string; providers?: Provider[] }>('/api/state').then((r) => {
    commit(loadSessions(stRef.current, r.sessions, r.autoApprove));
    setDefaultProvider(r.defaultProvider ?? '');
    setProviders(r.providers ?? []);
  }).catch(() => {});

  // Leaving Settings: a provider may have been installed, disabled or removed, so the lists, the probes and each session's provider status are read again.
  useEffect(() => {
    if (settings || !ready) return;
    void readKinds();
    void rereadState();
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
    const s = makeSaver(cwd, undefined, undefined, (e) => say(`Could not save the workspace layout: ${e.message}`));
    saver.current = { cwd, s };
    const known = editorRef.current[cwd];
    if (known) return s.ready(known);
    let off = false;
    void loadEditorState(cwd, (n) => say(`${n} loose block${n === 1 ? '' : 's'} could not be read and ${n === 1 ? 'was' : 'were'} dropped.`)).then((state) => {
      if (off) return;
      // the page's address keeps the open view over a reload; a chat picked or made always opens on its chat, wherever another chat of the folder was left
      editorRef.current = { ...editorRef.current, [cwd]: state };
      setEditor(editorRef.current);
      s.ready(state);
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

  // A chat was archived, unarchived or deleted (the title bar, T9, T10), or pinned (W57, no id): read the chats again. One that the server no longer has is dropped, and the front door shows if it was open.
  useEffect(() => {
    const on = () => {
      get<{ sessions: SessionView[] }>('/api/state').then((r) => {
        const gone = Object.keys(stRef.current.sessions).filter((x) => !r.sessions.some((v) => v.id === x));
        commit(dropSessions(loadSessions(stRef.current, r.sessions), gone));
        // Asked of the open chat, not of `id` (W59): the `chats` event, which has no id, may be read first.
        const id = view.current.selected;
        if (id && gone.includes(id)) {
          // its tab goes; the focused pane shows its next chat, or the front door when none is left
          const l = layoutRef.current;
          const p = paneOf(l, id);
          const r = p ? closeIn(l, p, id) : undefined;
          if (r) setLayout(() => r.layout);
          if (r?.show) showRef.current(r.show); else { setSelected(null); setDoor(true); }
          if (r && order(r.layout).length < order(l).length) refocus(r.layout.panes[r.layout.focus]?.active); // its pane went with it
        }
      }).catch((e) => say((e as Error).message));
    };
    window.addEventListener(CHAT_GONE, on);
    return () => window.removeEventListener(CHAT_GONE, on);
  }, []);
  useEffect(() => { const on = (e: Event) => { setHold(false); setToast((e as CustomEvent<Say>).detail); }; window.addEventListener(SAY, on); return () => window.removeEventListener(SAY, on); }, []);
  useEffect(() => { if (!toast || hold) return; const t = setTimeout(() => setToast(null), toast.action ? 8000 : 4000); return () => clearTimeout(t); }, [toast, hold]);
  // The parallel runs (spec 5B): read at connect, after each group action, and when the number of sessions changes. A failed read only flashes.
  const [parallel, setParallel] = useState<ParallelView[]>([]);
  const parallelRef = useRef<ParallelView[]>([]);
  const refreshParallel = () => parallelRuns().then((next) => { const prev = parallelRef.current; parallelRef.current = next; tell(() => failedNotes(prev, next)); setParallel(next); }).catch((e) => say(`Could not read the parallel runs: ${(e as Error).message}`));
  const sessionCount = Object.keys(st.sessions).length;
  useEffect(() => { if (ready) void refreshParallel(); }, [sessionCount]);
  const busy = parallel.some(busyPhase);
  useEffect(() => { if (!busy) return; const t = setInterval(() => void refreshParallel(), 3000); return () => clearInterval(t); }, [busy]);
  // The branch of each folder on the board: one call per folder, four at a time, again when a session's status changes. A parallel task names its own.
  const [folderBranch, setFolderBranch] = useState<Record<string, string>>({});
  const branchKey = side === 'agents' && st.replayed ? `${Object.values(st.sessions).map((s) => `${s.id}:${s.status}`).join()}|${[...groupedIds(parallel)].join()}` : '';
  useEffect(() => {
    if (!branchKey) return;
    let on = true;
    void inPool(branchJobs(st, parallel).map(({ cwd, id }) => async () => {
      if (!on) return;   // a newer round runs, or the page was left: every request here holds up the ones behind it
      const b = await readBranch(id);
      if (on) setFolderBranch((m) => (m[cwd] === (b ?? '') ? m : { ...m, [cwd]: b ?? '' }));
    }), 4);
    return () => { on = false; };
  }, [branchKey]);
  // W48: park and resume. The card and the note rows read the state from parkState; a failed call only flashes.
  const parked = usePark();
  const parkCall = (p: Promise<ParkView>) => p.then(setPark, (e: Error) => say(e.message));
  const askPark = () => {
    if (parkedRef.current) { void parkCall(unpark()); return; }
    if (!window.confirm('Park ALL chats? The running work of every chat stops at a safe point. To stop one chat only, use Park at the top of that chat.')) return;
    const open = [...new Set(order(layoutRef.current).flatMap((p) => layoutRef.current.panes[p]!.tabs))];
    void parkCall(parkNow(open));
  };
  const parkedRef = useRef(parked.parked);
  parkedRef.current = parked.parked;
  // Resume opens the item's chat in its pane (the layout stays), then asks the server.
  const resumeItemNow = (key: string) => {
    const item = parked.items.find((i) => i.key === key);
    if (item && stRef.current.sessions[item.sessionId] && !select(item.sessionId)) return;
    void parkCall(parkItem(key, 'resume'));
  };
  setResume(resumeItemNow);
  useEffect(() => { window.addEventListener(PARK_ASK, askPark); return () => window.removeEventListener(PARK_ASK, askPark); }, []);
  // The card sits above the panes; with no open item the main area is as it was (no wrapper in the shell grid).
  const card = <ResumeCard view={parked} name={(id) => { const s = st.sessions[id]; return s && sessionTitle(s); }} busy={(id) => ['running', 'waiting'].includes(st.sessions[id]?.status ?? '')} waiting={(id) => st.sessions[id]?.status === 'waiting'} onResume={(key) => resumeItemNow(key)} onDismiss={(key) => void parkCall(parkItem(key, 'dismiss'))} onDismissAll={() => void parkCall(dismissAllPark())} />;
  const withCard = (main: ReactElement) => (parked.items.length || parked.missed.length || parked.stopped ?<div className="parkwrap">{card}{main}</div> : main);
  const groupAction = (act: () => Promise<unknown>) => act().catch((e) => say((e as Error).message)).then(() => refreshParallel());
  const resumeAllFlash = (id: string) => groupAction(async () => {
    const r = await resumeAll(id);
    const list = Array.isArray(r.results) ? (r.results as Array<{ name?: string; result?: string; words?: string }>) : [];
    if (list.length) say(list.map((t) => `${t.name ?? '?'}: ${t.result ?? '?'}${t.words ? ` (${t.words})` : ''}`).join('; '));
  });
  const cleanGroup = (id: string) => void groupAction(async () => {
    const r = await cleanRun(id);
    // A removed task's session is gone from the server too (loadSessions only adds).
    if (r.forgotten) commit(dropSessions(stRef.current, (parallel.find((p) => p.id === id)?.tasks ?? []).filter((t) => r.removed.includes(t.name)).map((t) => t.sessionId)));
    if (r.kept.length) say(`Kept: ${r.kept.map((k) => `${k.name} (${k.why})`).join(', ')}.`);
  });
  const [jump, setJump] = useState<{ id: string; seq: number; n: number }>();   // a search hit the focused chat shows
  const jumpN = useRef(0);
  const openAt = (id: string, seq: number) => { if (select(id)) setJump({ id, seq, n: ++jumpN.current }); };
  const find = (q: string): Promise<Cmd[] | string> => searchChats(q).then((h) => hitCmds(h, openAt, (id) => (st.sessions[id] ? sessionTitle(st.sessions[id]!) : '')), (e: Error) => {
    if (e instanceof ApiError && e.status === 404) return 'Search inside chats is off.';
    say(`Could not search the chats: ${e.message}`);
    return '';
  });
  const leave = () => !dirty.current || window.confirm('Discard unsaved changes?');
  // A page (Schedule, Mods, Memory) tells its unsaved text to `dirty` as the playbook editor does; leaving it loses the text even for the chat already chosen.
  const onPage = side !== 'sessions' && side !== 'playbooks' && side !== 'files';
  const pageDirty = (d: boolean) => { dirty.current = d; };
  // Shows chat `id` in its pane (the focused one, or the one that already holds it), once the caller has asked leave().
  const show = (id: string) => {
    setSettings(null);
    setDetail(null);
    setDoor(false);
    setChanged(null);
    setFile(null);
    setJump(undefined);
    setSide('sessions');
    if (!stRef.current.sessions[id]?.archived) setLayout((l) => openIn(l, id, view.current.selected)); // an archived chat opened from its fold gets no tab
    setSelected(id);
    setTab('chat');
  };
  showRef.current = show;
  // Asked for the chat already chosen too: show() puts its chat tab up, which closes the Playbook view and its unsaved text.
  const select = (id: string): boolean => {
    if (!leave()) return false;
    show(id);
    return true;
  };
  // Focus pane `p`: its active chat becomes the selected one (so the address, the status bar and the keys follow).
  const focusPane = (p: string): boolean => {
    const a = layoutRef.current.panes[p]?.active;
    return !!a && (p === layoutRef.current.focus || select(a));
  };
  // The mouse over a pane focuses it and its text box. Not when that would close something (a file, the changes, the Files panel, a playbook),
  // take the keyboard from a menu, a dialog, a question card or another field, or drop a text selection. An archived chat being read has no tab, so
  // a switch of panes would put it away.
  // False = refused for now, so Panes asks again on the next move. It runs on moves: nothing here may measure the page.
  const hoverPane = (p: string, el: HTMLElement): boolean => {
    const a = document.activeElement;
    if (a?.matches('input, select, textarea:not([aria-label="Message"]), [contenteditable]') || a?.closest('.qcard, .rp-dock, .resume-card, .toast') || document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]') || getSelection()?.isCollapsed === false) return false;
    // drawn at once: a click right after (a tab's close button) must see the new focus, or the late one opens the closed tab again
    if (p !== layoutRef.current.focus && (dirty.current || side !== 'sessions' || tab !== 'chat' || changed || file || (selected && st.sessions[selected]?.archived) || !flushSync(() => focusPane(p)))) return false;
    el.querySelector<HTMLElement>('textarea[aria-label="Message"]')?.focus({ preventScroll: true });
    return true;
  };
  // A drop gave a new layout: the chat it focuses is shown, and a refused "Discard unsaved changes?" cancels the drop.
  const refocus = (id: string | null | undefined) => { if (id) setTimeout(() => document.getElementById(`ctab-${id}`)?.focus(), 0); };
  const dragRef = useRef<((id: string, e: PointerEvent) => void) | null>(null);   // Panes' way to start a drag, for the side list and the search hits
  const dropLayout = (n: Layout) => {
    const a = n.panes[n.focus]?.active;
    if (!a || !leave()) return;
    setLayout(() => n);
    show(a);
    refocus(a); // the pressed tab was redrawn elsewhere: the keyboard follows it
  };

  // The address follows the side and the session. A new side or Settings section is a new history entry (Back returns to the one before); the first write and a change of session only replace.
  const wrote = useRef(false);
  useEffect(() => {
    const first = !wrote.current;
    wrote.current = true;
    const at = readView(location.hash);
    const next = writeView(location.hash, selected, side, moreOf({ door, changed, file, tab, selected, settings, detail }));
    if (next === location.hash.replace(/^#/, '')) return;
    const to = readView(`#${next}`);
    const url = `${location.pathname}${location.search}#${next}`;
    if (first || !newEntry(at, to)) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
  }, [side, selected, door, changed, file, tab, settings, detail]);
  // Back and Forward: the side and the session come from the address again. Unsaved changes ask first, and a refusal puts the address back.
  const here = useRef({ side, selected, door, changed, file, tab, settings, detail });
  here.current = { side, selected, door, changed, file, tab, settings, detail };
  useEffect(() => {
    const on = () => {
      const at = readView(location.hash);
      const h = here.current;
      const v = at.v ?? (at.start ? h.side : at.s ? 'sessions' : 'agents');
      if (v === h.side && at.start === h.door && at.c === h.changed && at.f === h.file && (at.t ?? 'chat') === h.tab && at.set === h.settings && (at.d ?? null) === h.detail && (at.s === null || at.s === h.selected)) return;
      if (!leave()) { history.pushState(null, '', hashUrl(h.selected, h.side, moreOf(h))); return; }
      // a yes over a page's unsaved text empties its form, as the page's side button does: the page may stay mounted
      if (dirty.current && h.side !== 'sessions' && h.side !== 'playbooks' && h.side !== 'files') { setPageKey((k) => k + 1); dirty.current = false; }
      setSettings(at.set);
      setDetail(at.d ?? null);
      setDoor(at.start);
      setChanged(at.c);
      setFile(at.f);
      setSide(v);
      setTab(at.t ?? 'chat');
      if (at.s && at.s !== h.selected) setSelected(at.s);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // The session of the folder that holds `file` (any open session for the user's own playbooks), the Playbooks side, the Code tab on that file.
  const openPlaybook = (file: string) => {
    const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
    const live = Object.values(st.sessions).filter((s) => s.status !== 'closed');
    const owner = live.find((s) => norm(file).startsWith(`${norm(s.cwd).replace(/\/$/, '')}/`)) ?? live.find((s) => s.id === selected) ?? live[0];
    if (!owner) { say('Open a chat first.'); return; }
    if (!select(owner.id)) return;
    setSide('playbooks');
    if (editorRef.current[owner.cwd]) { onState(owner.cwd, { workflow: file, tab: 'text' }); setTab('text'); } else pendingOpen.current = { cwd: owner.cwd, path: file };
  };

  // The welcome (spec 4.3): once per page load, when the state and the list have loaded, if the first-run marker is missing or no provider is ready.
  // Start and Not now write the marker (first run only); it stays up until one of them, even when a provider turns ready meanwhile.
  const [firstRun, setFirstRun] = useState<boolean | null>(null);
  const [welcome, setWelcome] = useState(false);
  const judged = useRef(false);
  useEffect(() => {
    if (!token) return;
    get<{ firstRun?: boolean }>('/api/mods/first-run').then((r) => setFirstRun(!!r.firstRun)).catch(() => {});
  }, [token]);
  useEffect(() => {
    if (!ready || firstRun === null || judged.current) return;
    judged.current = true;
    if (firstRun || !providers.some((p) => p.ready)) setWelcome(true);
  }, [ready, firstRun, providers]);
  const welcomed = () => {
    setWelcome(false);
    if (firstRun) { setFirstRun(false); post('/api/mods/first-run/done').catch(() => {}); }
  };
  // A mod was added or removed on the Mods page: the pickers, each chat's provider status and the block faces are read again.
  const marketChanged = () => { window.dispatchEvent(new Event(LOGIN_EVENT)); void readKinds(); void rereadState(); };

  // `inline`: the caller shows the server's words itself (the front door's box), so no toast.
  const start = (cwd: string, inline = false) => open({ cwd }, inline);
  const startPlain = () => void open({ plain: true });
  const open = async (where: { cwd: string } | { plain: true }, inline = false): Promise<string | undefined> => {
    // asked before the chat is made: a refusal must not leave an empty chat in the list. '' = not started, with nothing to say.
    if (!leave()) return '';
    try {
      const v = await post<SessionView>('/api/sessions', { ...where, sameAsLast: true });
      commit(loadSessions(stRef.current, [v]));
      show(v.id);
      return undefined;
    } catch (e) {
      if (!inline) say((e as Error).message);
      return (e as Error).message;
    }
  };
  // The folder chooser is a window of the computer, outside the page: while the request waits, the page says so (the button, the + and Ctrl+O all come here).
  // The line stays only on the side it was opened from: moving to another side takes it away.
  const [choosing, setChoosing] = useState<Side | null>(null);
  // After 5 s with no answer the window may be lost behind others: the line turns into a hint to type the path instead.
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (choosing === null) return;
    const t = setTimeout(() => setLate(true), 5000);
    return () => clearTimeout(t);
  }, [choosing]);
  const newSession = async () => {
    setChoosing(side);
    setPathBox(false);   // asked for again: a small window's panel opens on the change (what was typed stays in `path`)
    try {
      const r = await post<{ path?: string; cancelled?: boolean }>('/api/pick-folder');
      setChoosing(null);
      if (r.path) await start(r.path);
    } catch (e) {
      setChoosing(null);
      if (e instanceof ApiError && e.status === 501) setPathBox(true);
      else say((e as Error).message);
    }
  };
  // A folder pick with no chat open: select the folder's newest chat, else start one. `after` runs once a chat is selected.
  const recentList = recentFolders(Object.values(st.sessions), Date.now());
  const pickFolder = async (cwd: string, liveOnly: boolean, after?: () => void) => {
    const c = newestChatIn(Object.values(st.sessions), cwd, liveOnly);
    if (c) select(c.id); else if (await start(cwd) !== undefined) return;
    after?.();
  };
  // above the early returns: a token-less or loading page keeps the title of the last state, never a hook-order change
  const title = pageTitle(st);
  useEffect(() => { document.title = title; }, [title]);
  selectRef.current = select;
  const newRef = useRef(newSession);
  newRef.current = newSession;
  // Ctrl+K: the command bar. The playbooks of the open session are read when it opens.
  const [bar, setBar] = useState<Array<{ path: string; name: string }> | null>(null);
  const [keys, setKeys] = useState(false); // the Keyboard shortcuts dialog
  const [panelOpen] = usePanel('side');
  const narrow = useNarrow();
  const togglePanel = () => { window.dispatchEvent(new Event(SIDE_TOGGLE)); };
  const openBar = () => {
    setBar((b) => b ?? []);
    const open = view.current.selected ? stRef.current.sessions[view.current.selected] : undefined;
    if (open) get<{ workflows: Array<{ path: string; name: string }> }>(`/api/workflows?cwd=${encodeURIComponent(open.cwd)}`).then((r) => setBar((b) => (b ? r.workflows : b))).catch((e: Error) => say(`Could not read the playbooks: ${e.message}`));
  };
  const barRef = useRef(openBar);
  barRef.current = openBar;
  // The open chats: kept in storage, and pruned to the live chats once they are known (an archived or deleted chat loses its tab).
  const liveIds = Object.values(st.sessions).filter((s) => !s.archived).map((s) => s.id).join();
  useEffect(() => {
    if (!ready) return;
    const before = layoutRef.current;
    const live = liveIds.split(',');
    const l = prune(before, live);
    if (l === before) return;
    setLayout(() => l);
    if (order(l).length < order(before).length) refocus(l.panes[l.focus]?.active); // a pane went: the keyboard goes to a tab
    // the chat on show lost its tab because its pane went or the chat is gone: the focused pane's chat takes its place (or the front door, with none left).
    // An archived chat in a pane that stays remains on show without a tab, as one opened from the fold does.
    const was = view.current.selected;
    if (was && paneOf(before, was) && !live.includes(was) && (l.focus !== before.focus || !st.sessions[was])) { const a = l.panes[l.focus]!.active; if (a) showRef.current(a); else { setSelected(null); setDoor(true); } }
  }, [liveIds, ready]);
  useEffect(() => { if (ready && selected && st.sessions[selected] && !st.sessions[selected]!.archived) setLayout((l) => openIn(l, selected)); }, [selected, ready]);
  useEffect(() => { if (ready) pruneUnsent(Object.keys(stRef.current.sessions)); }, [ready]); // text of chats the server no longer has
  const saidLayout = useRef(false);
  useEffect(() => {
    const e = writeLayout(store, layout);
    if (e && !saidLayout.current) { saidLayout.current = true; say(`Could not keep the panes: ${e.message}`); }
  }, [layout]);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  // Close other tabs: in the tab's own pane only. The caller has already shown the tab it keeps.
  const keepOnly = (keep: string) => setLayout((l) => { const p = paneOf(l, keep); return p ? { ...l, panes: { ...l.panes, [p]: { tabs: [keep], active: keep } } } : l; });
  const closeTab = (id: string) => {
    const l = layoutRef.current;
    const p = paneOf(l, id);
    if (!p) return;
    const r = closeIn(l, p, id);
    const went = order(r.layout).length < order(l).length;
    if (p !== l.focus || id !== selected) {
      setLayout(() => r.layout);
      // the pane went: the keyboard goes to the focused pane's tab; a focus that moved takes its chat with it (the chat on show had no tab)
      if (r.layout.focus !== l.focus && r.show) show(r.show);
      if (went) refocus(r.layout.panes[r.layout.focus]?.active);
      return;
    }
    if (!leave()) return;
    setLayout(() => r.layout);
    if (r.show) {
      show(r.show);
      if (went) refocus(r.show); // the pane went: focus lands on its neighbour's tab
    } else { setSelected(null); setDoor(true); }
  };
  const closeRef = useRef(closeTab);
  closeRef.current = closeTab;
  const go = (id: string | null) => { if (id) selectRef.current(id); };
  useShortcut('new-other', () => void newRef.current());
  const newHere = () => { const cur = view.current.selected ? stRef.current.sessions[view.current.selected] : undefined; if (cur) void start(cur.cwd); else void newRef.current(); };
  useShortcut('new', newHere);
  useShortcut('help', () => setKeys(true), true, false);
  useShortcut('tab-next', () => go(next(tabsRef.current, view.current.selected, 1)));
  useShortcut('tab-prev', () => go(next(tabsRef.current, view.current.selected, -1)));
  useShortcut('focus-box', () => document.getElementById('chat-input')?.focus());
  const nextPane = () => {
    const l = layoutRef.current;
    const o = order(l);
    const to = o[(o.indexOf(l.focus) + 1) % o.length]!;
    if (o.length > 1 && focusPane(to)) document.getElementById(`ctab-${layoutRef.current.panes[to]!.active}`)?.focus();
  };
  useShortcut('pane-next', nextPane);
  // The menu and the bar split or move a chat without dragging. The layout goes through dropLayout (focus, the shown chat, a refused leave); the chat's tab gets the keyboard focus after.
  const splitChat = (id: string, side: 'right' | 'bottom') => {
    const l = layoutRef.current;
    const p = paneOf(l, id);
    const el = p && document.querySelector<HTMLElement>(`.pane[data-pane="${p}"]`);
    if (!p || !el) return;
    const box = rect(el);
    if (side === 'right' ? box.width < 560 : box.height < 400) return say('No room for another pane here.', { calm: true });
    const n = splitAt(l, p, side, id);
    if (n === l) return;
    dropLayout(n);
  };
  const moveChat = (id: string, n: number) => {
    const l = layoutRef.current;
    const to = order(l)[n - 1];
    if (!to) return;
    dropLayout(moveTo(l, id, to));
  };
  const joinAll = () => { const l = layoutRef.current; if (order(l).length > 1) { dropLayout(joinPanes(l)); if (selected) refocus(selected); } };
  const othersOf = (p: string) => order(layoutRef.current).flatMap((q, i) => (q === p ? [] : [i + 1]));
  const more = (p: string, id: string): MenuItem[] => {
    const l = layoutRef.current;
    const o = othersOf(p);
    const stuck = l.panes[p]!.tabs.length < 2 || order(l).length >= MAX_PANES;
    return [
      { label: 'Split right', go: () => splitChat(id, 'right'), disabled: stuck },
      { label: 'Split down', go: () => splitChat(id, 'bottom'), disabled: stuck },
      ...o.map((n): MenuItem => ({ label: o.length === 1 ? 'Move to other pane' : `Move to pane ${n}`, go: () => moveChat(id, n) })),
      '-',
    ];
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const n = /^tab-([1-9])$/.exec(matchShortcut(e) ?? '')?.[1];
      if (e.defaultPrevented || !n) return;
      e.preventDefault();
      go(nth(tabsRef.current, Number(n)));
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useShortcut('bar', () => barRef.current());
  // Under the command bar or the shortcuts list the app's keys rest: one would move the keyboard behind it. Capture, so this runs before every useShortcut.
  const covering = bar !== null || keys;
  useEffect(() => {
    if (!covering) return;
    const rest = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey || e.altKey) && matchShortcut(e)) e.preventDefault(); };
    window.addEventListener('keydown', rest, true);
    return () => window.removeEventListener('keydown', rest, true);
  }, [covering]);
  useEffect(() => {
    const fresh = () => void newRef.current();
    window.addEventListener(NEW_CHAT, fresh);
    return () => window.removeEventListener(NEW_CHAT, fresh);
  }, []);

  // openMarketplace() (the composer's /marketplace, the command bar) opens the Mods page.
  const goRef = useRef<(s: Side) => void>(() => {});
  useEffect(() => {
    const on = () => goRef.current('mods');
    window.addEventListener(OPEN_MARKETPLACE, on);
    return () => window.removeEventListener(OPEN_MARKETPLACE, on);
  }, []);

  // A parallel run's chip above the message box shows that run on the Agents board.
  useEffect(() => {
    const on = (e: Event) => { goRef.current('agents'); setAgentFilter({ group: (e as CustomEvent<string>).detail }); };
    window.addEventListener(OPEN_RUN, on);
    return () => window.removeEventListener(OPEN_RUN, on);
  }, []);
  // The job queue's open question (JobPrompt polls it): the sidebar's badge and the Inbox count it.
  const [queueAsk, setQueueAsk] = useState(false);

  // A chat row's button opens one draft in the editor on the Playbooks side; `n` makes the same draft open again.
  const [draftAsk, setDraftAsk] = useState<{ id: string; n: number }>();

  if (!token) return <div className="center"><h1>Reins</h1><p>Open the address <code>reins</code> printed.</p></div>;
  if (!ready) return <div className="center"><p>{reconnecting ? 'Reconnecting…' : 'Loading…'}</p></div>;

  const sess = selected ? st.sessions[selected] : undefined;
  // The open chats' folders: the Memory page picks among them, and Settings shows the preferences of one. The selected chat's first.
  const openSessions = Object.values(st.sessions).filter((s) => s.status !== 'closed').map((s) => ({ id: s.id, cwd: s.cwd })).sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  const front = door || (!sess && !Object.values(st.sessions).some((s) => s.status !== 'closed') && (side === 'agents' || side === 'sessions'));
  const board = side === 'agents' ? agentRows(st, parallel, Object.fromEntries(Object.values(st.sessions).filter((s) => folderBranch[s.cwd]).map((s) => [s.id, folderBranch[s.cwd]!]))) : [];
  // Chat goes with the Sessions list; the Playbook goes with the Playbooks list (the Playbook tab itself leaves the list alone)
  const toTab = (t: Tab) => {
    if (!sess || (t !== tab && t === 'chat' && !leave())) return;
    if (t === 'chat') setSide('sessions');
    setTab(t);
    if (t !== tab) onState(sess.cwd, { tab: t });
  };

  const openSettings = (id?: string) => { if (leave()) setSettings(id ?? 'all'); };
  const goSide = (s: Side) => { if (onPage || (s !== 'sessions' && s !== 'playbooks' && s !== 'files')) { if (!leave()) return; if (dirty.current && s === side) setPageKey((k) => k + 1); dirty.current = false; } setSettings(null); setDetail(null); setDoor(false); setChanged(null); setFile(null); setSide(s); if (s === 'playbooks' && sess && tab === 'chat') toTab('blocks'); };
  const onOpenDraft = (id: string) => { goSide('playbooks'); setDraftAsk((a) => ({ id, n: (a?.n ?? 0) + 1 })); };
  goRef.current = goSide;
  const flip = () => { const next = theme === 'dark' ? 'light' : 'dark'; applyTheme(next); };
  const commands = () => appCommands({
    sessions: Object.values(st.sessions), sess, playbooks: bar ?? [], theme, settings: settings !== null, side, desktop: isDesktop(navigator.userAgent), panelOpen: panelOpen && !narrow, tabs,
    compressWords: sess ? compressBlock({ busy: compressBusy(sess.status, openQuestions(sess).map((r) => (r.data as { kind?: string }).kind)), replied: hasReplied(sess.rows) }) : undefined,
    sections: SECTIONS.map(({ id, label }) => ({ id, label })),
    newChat: () => void newSession(), newHere, newPlain: startPlain, open: select, runPlaybook: (p) => { post(`/api/sessions/${sess?.id}/run`, { path: p }).catch((e) => say(e.message)); }, flip, goSide, openMods: openMarketplace, openSettings,
    stop: () => { if (sess) void stopSession(sess, say); }, rename: () => { goSide('sessions'); if (sess) setRenaming(sess.id); }, archive: () => { if (sess) archiveWithUndo(sess.id); },
    pin: () => { if (sess) togglePin(sess); },
    exportChat: () => { if (sess) downloadChat(sess.id, sessionTitle(sess)).catch((e) => say(`Could not export the chat: ${(e as Error).message}`)); },
    compress: () => { if (sess) post(`/api/sessions/${sess.id}/compress`).catch((e) => say(e.message)); },
    togglePanel, closeTab: () => { if (selected) closeTab(selected); }, stepTab: (by) => go(next(tabsRef.current, selected, by)), openShortcuts: () => setKeys(true),
    panes: order(layout).length, paneTabs: tabs.length, others: othersOf(layout.focus),
    split: (side) => { if (selected) splitChat(selected, side); }, moveTo: (n) => { if (selected) moveChat(selected, n); }, nextPane, join: joinAll,
  });

  // the chat the frame shows: none while a page or Settings is open
  const chatShown = !settings && !front && (side === 'sessions' || side === 'playbooks' || side === 'files');
  // Changes or a file over the chat hide its question card and run line: the focused chat is not on screen then.
  const covered = tab === 'chat' && (changed !== null || file !== null);
  // the chats on screen: the one in front in each pane (in a small window, the focused pane only). The Inbox badge counts the others.
  const onScreen = new Set(chatShown && sess ? order(layout).flatMap((p) => (p !== layout.focus ? (onePane ? [] : [layout.panes[p]!.active]) : covered ? [] : [sess.id])) : []);
  const needs = Object.values(st.sessions).filter((s) => !s.archived && !onScreen.has(s.id) && stateOf(s) === 'need').length + (queueAsk ? 1 : 0);
  const agentTabs: PageTabs = { label: 'Agents and running', items: [{ id: 'agents', label: 'All agents' }, { id: 'running', label: 'Running now' }], value: side, onPick: (id) => goSide(id as Side) };
  const parallelStart = <Pop icon="plus" label="Run in parallel" title="Split one job into tasks and run them at the same time" text="Run in parallel" role="dialog">{(close) => <ParallelStart cwd={'cwd' in agentFilter ? agentFilter.cwd : cwd} inPop={close} onStarted={() => void refreshParallel()} onError={say} />}</Pop>;
  // only Playbooks and Files keep a list inside the frame
  const list = settings || front ? null : side === 'files' ? <FilesSide sess={sess} onOpen={setFile} /> : side === 'playbooks' && sess ? (
    <aside className="inlist" aria-label="Playbooks" ref={setSlot}><div className="sidehead"><b>Playbooks</b></div></aside>
  ) : null;

  return (
    <div className="shell">
      {link.text && <div className={link.gone ? 'toast linkbar' : 'toast linkbar calm'} role="status">{link.text}</div>}
      <Sidebar side={settings ? undefined : side} settings={settings !== null} needs={needs} theme={theme} asking={renaming ?? pathBox} at={`${side}|${selected}|${settings}|${door}`}
        onSide={goSide} onSettings={() => openSettings()} onTheme={flip} onNew={() => void newSession()} onSearch={openBar}>
        <Rail
          state={st} selected={chatShown ? selected : null} onSelect={select} onNew={() => void newSession()} onPlus={(cwd) => void start(cwd)} onSearch={openBar} recent={recentList} plain={plainFolder} onPlain={startPlain}
          onStartPage={() => { if (!leave()) return; dirty.current = false; setSettings(null); setDetail(null); setDoor(true); }}
          onRename={(id, title) => { post(`/api/sessions/${id}/settings`, { title }).catch((e) => say(e.message)); }}
          renaming={renaming} onRenaming={setRenaming}
          parallel={parallel} onDrag={(id, e) => dragRef.current?.(id, e)}
          pathBox={pathBox && (
            <form className="pathbox" onSubmit={(e) => { e.preventDefault(); void start(path.trim()).then((failed) => { if (failed === undefined) { setPath(''); setPathBox(false); } }); }}>
              <label>No folder picker here. Absolute folder path
                <input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/home/me/project" />
              </label>
              <button type="submit" disabled={!path.trim()}>Start</button>
            </form>
          )}
        />
      </Sidebar>
      <SideGrip />
      <div className="frame">
      {list}
      {settings ? <Settings open={settings} onOpen={setSettings} onUsage={() => goSide('usage')} folders={[...new Set(openSessions.map((s) => s.cwd))]} /> : front ? (
        <FrontDoor recent={recentFolders(Object.values(st.sessions), Date.now())} defaultProvider={defaultProvider} providers={providers}
          onOpen={() => void newSession()} onPlain={startPlain} onStart={(c) => start(c, true)} focusBox={late && choosing !== null}
          suggest={(t) => get<{ folders: string[] }>(`/api/folders?path=${encodeURIComponent(t)}`).then((r) => r.folders)}
          onSettings={() => openSettings('providers')}
          onUse={async (id) => { await put('/api/providers/default', { id }); setDefaultProvider((await get<{ defaultProvider?: string }>('/api/state')).defaultProvider ?? ''); }} />
      ) : side === 'agents' ? withCard(
        <Agents st={st} rows={board} runs={parallel} filter={agentFilter} onFilter={setAgentFilter} tabs={agentTabs} start={parallelStart} panel={panel} onPanel={setPanel} onChat={select} onError={say} changes={changed} onChanges={setChanged} onChatChanges={(id) => { if (select(id)) setChanged(changesPick(st.sessions[id]?.rows ?? [])); }}
          group={'group' in agentFilter ? <ParallelGroup state={st} parallel={parallel.filter((r) => r.id === agentFilter.group)}
            onStopAll={(id) => void groupAction(() => stopAll(id))} onResumeAll={(id) => void resumeAllFlash(id)} onCap={(id, usd) => void groupAction(() => setCap(id, usd))} onMerge={(id) => void groupAction(() => mergeRun(id))} onClean={cleanGroup} /> : undefined} />
      ) : side === 'schedule' ? (
        <SchedulePage key={pageKey} onDirty={pageDirty} folders={[...new Set(openSessions.map((s) => s.cwd))]} providers={providers} onOpen={select} detail={detail} onDetail={setDetail} />
      ) : side === 'running' ? (
        <RunningPage tabs={agentTabs} start={parallelStart} onOpen={select} onAgents={(id) => { goSide('agents'); setAgentFilter({ group: id }); }} known={new Set(Object.keys(st.sessions))} />
      ) : side === 'inbox' ? withCard(
        <InboxPage st={st} onOpen={select} onSchedule={() => goSide('schedule')} />
      ) : side === 'mods' ? (
        <ModsPage key={pageKey} onDirty={pageDirty} detail={detail} onDetail={setDetail} onChanged={marketChanged} />
      ) : side === 'usage' ? (
        <UsagePage chats={st.sessions} onOpen={select} onBack={() => openSettings()} />
      ) : side === 'memory' ? (
        openSessions.length === 0
          ? <Page label="Memory"><PageHeader title="Memory" /><PickFolder recent={recentList} lead="Pick a folder to see what Reins remembers there." onPick={(c) => void pickFolder(c, true, () => setSide('memory'))} onOpen={() => void newSession()} /></Page>
          : <MemoryPage key={pageKey} onDirty={pageDirty} detail={detail} onDetail={setDetail} sessions={openSessions}onSettings={() => openSettings('memory')} onOpen={select} />
      ) : sess ? withCard(
        <Panes layout={layout} title={(p) => { const a = st.sessions[layout.panes[p]!.active ?? '']; return a ? sessionTitle(a) : ''; }}
          nameOf={(id) => { const s = st.sessions[id]; return s ? sessionTitle(s) : ''; }}
          onResize={(path, at) => setLayout((l) => resize(l, path, at))} onFocus={focusPane} onHover={hoverPane} onDrop={dropLayout} onOne={setOnePane} dragRef={dragRef}
          render={(p, n, drag) => {
            // Only the focused pane has the Playbook views, the Changes view and the editor state; the others show Chat.
            const pane = layout.panes[p]!;
            const on = p === layout.focus;
            // the chat the address names may sit in another pane for a frame (Back, a load): only its own pane draws it
            const cur = on && (!selected || (paneOf(layout, selected) ?? p) === p) ? sess : st.sessions[pane.active ?? ''];
            return (
              <>
                {/* the Playbook view has its own Visual / Code row, the only one */}
                {on && tab !== 'chat' ? null : <ChatTabs name={order(layout).length > 1 ? `Open chats, pane ${n}` : 'Open chats'} list={pane.tabs} sessions={st.sessions} selected={on ? selected : pane.active} covered={on && covered}
                  onSelect={select} onClose={closeTab} onDrag={drag} more={(id) => more(p, id)} onCloseOthers={(keep) => { if (keep === selected || select(keep)) keepOnly(keep); }} />}
                {cur ? (
                  <Chat
                    key={cur.id} sess={cur} runs={parallel} focused={on}files={{ open: side === 'files', toggle: () => goSide(side === 'files' ? 'sessions' : 'files') }} autoApprove={st.autoApprove === true} providers={providers} tab={on ? tab : 'chat'} onRename={() => { setSide('sessions'); setRenaming(cur.id); }}
                    onTab={toTab} slot={on ? slot : null} problems={on ? probSlot : null} changes={on ? changed : null} onChanges={setChanged} file={on ? file : null} onFile={setFile}
                    start={(o) => <StartPanel cwd={cur.cwd} sessionId={cur.id} pick={o.pick} />}
                    restore={on ? editor[cur.cwd] : undefined} onState={(patch) => { if (on) onState(cur.cwd, patch); }}
                    onDirty={(d) => { if (on) dirty.current = d; }} onError={say}
                    onBranched={(v) => { commit(loadSessions(stRef.current, [v])); select(v.id); }}
                    onOpenDraft={onOpenDraft} onOpenPlaybook={openPlaybook} {...(on && draftAsk ? { draft: draftAsk } : {})} {...(on && jump?.id === cur.id ? { jump } : {})}
                    takeRefill={(input) => {
                      const r = takeRefill(stRef.current, cur.id, input);
                      if (r.state !== stRef.current) queueMicrotask(() => commit(r.state));
                      return r;
                    }}
                  />
                ) : <main className="chat empty"><p className="hint">Select a chat.</p></main>}
              </>
            );
          }} />,
      ) : side === 'playbooks' ? (
        <Page label="Playbooks"><PageHeader title="Playbooks" line="Jobs with steps and checks that the AI follows, saved in a project." /><PickFolder recent={recentList} lead="Pick a folder to see its playbooks." onPick={(c) => void pickFolder(c, false, () => { setSide('playbooks'); setTab('blocks'); })} onOpen={() => void newSession()} /></Page>
      ) : withCard(
        <main className="chat empty"><Empty words="Pick a chat on the left, or start a new one." /></main>,
      )}
      </div>
      <StatusBar onScreen={chatShown && !covered}parked={parked.parked} onPark={askPark} sess={side === 'agents' && !settings ? undefined : sess} {...(side === 'agents' && !settings ? { totals: summary(st, Date.now()) } : {})} problems={setProbSlot} providers={providers} reconnecting={reconnecting} {...(canNotify ? { bell: { on: notifyOn, toggle: () => void toggleNotify() } } : {})} {...(offer ? { offer: { on: () => { setOffer(false); void toggleNotify(); }, no: () => { localStorage.setItem(NOTIFY_KEY, '0'); setOffer(false); } } } : {})} />
      {bar && <CommandBox items={commands()} find={find} onClose={() => setBar(null)} onDrag={(id, e) => dragRef.current?.(id, e)} />}
      {keys && <KeysDialog onClose={() => setKeys(false)} />}
      {choosing !== null && choosing === side && <p className="toast calm" role="status">{late && front ? 'Not seeing the folder window? Type the path in the box.' : 'A folder window opened on your computer. Choose your project folder there.'}</p>}
      {toast && <div className={toast.calm ? 'toast calm' : 'toast'} role={toast.calm ? 'status' : 'alert'} onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>{toast.text}{toast.action && <button type="button" onClick={() => { toast.action!.run(); setToast(null); }}>{toast.action.label}</button>}</div>}
      {welcome && <Welcome onDone={welcomed} onChanged={marketChanged} />}
      <JobPrompt onAsk={setQueueAsk} />
    </div>
  );
}
