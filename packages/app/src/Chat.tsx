import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, checkNow as runCheckNow, choosePoint, post, saveChatDraft } from './api.js';
import { showText } from '../../core/src/display.js';
import { CopyButton } from './copy.js';
import { AutoLinksCtx } from './Links.js';
import { ChatIdCtx } from './Md.js';
import { at as pointer } from './zoom.js';
import { settle, type Pending } from './sending.js';
import { FileViewer } from './FileViewer.js';
import './files.css';
import { RestorePreview } from './RestorePreview.js';
import { ChangesView } from './ChangesView.js';
import { Composer, type EditMessage } from './Composer.js';
import { EditBar, foldsOf } from './replaced.js';
import { inCut, liveRows } from '../../server/src/live-rows.js';
import { modelName } from '../../server/src/model-name.js';
import { knotOf, readFile } from './find.js';
import { jobsOf } from './JobChanges.js';
import type { EditorState, Tab } from './editorState.js';
import { Feed, pastFeed } from './FeedView.js';
import { feed } from './feed.js';
import type { LogRow } from '@reins/server/store.js';
import type { Actions } from './rows.js';
import { Icon } from './icons.js';
import { RunLine, stopSession } from './RunLine.js';
import { RunStrip } from './RunStrip.js';
import { TaskList } from './TaskList.js';
import { EDIT_MESSAGE, say } from './appEvents.js';
import { didNotStart, thinkingHeads, thinkingNow } from './runState.js';
import { runOf } from './agents.js';
import type { ParallelView } from './parallel.js';
import { TextTab } from './TextTab.js';
import { goalOf, mergeOutput, openQuestions, type Sess, type SessionView } from './state.js';
import { writeBox, writeUnsent } from './unsent.js';
import { OptionPicker } from './OptionPicker.js';import { TitleBar } from './TitleBar.js';
import { problemOf } from './shell.js';
import { shareName } from './ShareWorkflow.js';
import { compressBlock, compressBusy, effortBlock, hasReplied, modelGroups, pickerBlock, PRICE_HINT, shownEffort, shownModel, tokens, usableProvider, usageOf } from './usage.js';

export type Provider = { id: string; label: string; ready?: boolean; words?: string; defaultModel: string; defaultEffort: string; efforts: Array<{ id: string; label: string; hint?: string }>; models: Array<{ id: string; label: string; window?: number; price?: { input: number }; released?: string; hint?: string }> };

/** The words right of the pickers: how full the chat is against the model's window, "12k / 1M context"; before the first reply only the window. */
export function pickedWords(m: Provider['models'][number] | undefined, used?: number): string | undefined {
  if (!m?.window) return undefined;
  return used === undefined ? `${tokens(m.window)} context` : `${tokens(used)} / ${tokens(m.window)} context`;
}

/** One file of the chat's folder in the chat's place: its path with Copy path, Back to chat (and Esc), then its numbered lines. A refusal (400) is said and goes back to the chat; any other failure shows in the view. */
function FileView({ sess, file, onBack }: { sess: Sess; file: string; onBack: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], dialog[open], .pane-drag')) return;
      onBack();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onBack]);
  const read = (id: string, f: string) => readFile(id, f).catch((e: unknown) => {
    if (!(e instanceof ApiError) || e.status !== 400) throw e;
    say(e.message);
    onBack();
    return new Promise<never>(() => {});   // the view is going: nothing to draw
  });
  return (
    <main className="chat" aria-label="File">
      <div className="fv-bar">
        <button type="button" onClick={onBack} autoFocus>Back to chat</button>
        <span className="fv-path mono" title={showText(file)}>{showText(file)}</span>
        <CopyButton text={file} name="Copy path" />
      </div>
      <div className="fv-body"><FileViewer sess={sess} file={file} read={read} overWords="This file is larger than 2 MB, so Reins does not show it." /></div>
    </main>
  );
}

/** The Edit event: the message goes to the box of chat `id` only. */
export const editEvent = (id: string, message: EditMessage) => new CustomEvent<EditMessage & { id: string }>(EDIT_MESSAGE, { detail: { id, ...message } });

export function Chat({ sess, runs = [], autoApprove = false,providers, takeRefill, tab, onTab, onRename, restore, onState, onDirty, onError, slot = null, problems = null, onOpenDraft, onBranched, onOpenPlaybook, draft, start, changes, onChanges, file: shownFile, onFile, files, focused = true, jump }: {
  /** The title bar's Files button (the folder's tree beside the chat). */
  files?: { open: boolean; toggle: () => void };
  /** A search hit to show: the row `seq` comes into view and takes the focus; `n` changes on every ask, so the same row shows again. */
  jump?: { seq: number; n: number };
  /** Only the focused pane's chat stops on Esc and takes the focus. */
  focused?: boolean;
  /** The parallel runs the app has read; the strip lists the ones this chat started. */
  runs?: ParallelView[];
  slot?: HTMLElement | null; problems?: HTMLElement | null; sess: Sess; autoApprove?: boolean; providers: Provider[]; takeRefill: Parameters<typeof Composer>[0]['takeRefill']; tab: Tab; onTab: (t: Tab) => void; onRename: () => void;
  restore?: EditorState; onState: (patch: Partial<EditorState>) => void;
  onDirty: (dirty: boolean) => void; onError: (message: string) => void;
  /** A chat was made from a message of this one: show it. */
  onBranched?: (v: SessionView) => void;
  onOpenDraft?: (id: string) => void; onOpenPlaybook?: (file: string) => void;
  /** A draft the Playbooks side should show in its editor; `n` changes on every ask, so the same id opens again. */
  draft?: { id: string; n: number };
  /** Drawn above the message box while the chat has no 'message' row (the start panel). `pick` puts a template chip in the composer. */
  start?: (o: { pick(t: { id: string; label: string }): void }) => ReactNode;
  /** The `c=` part of the address: a point id or 'folder' shows Changes in the chat; null: none. And its writer. */
  changes?: string | null; onChanges?: (c: string | null) => void;
  /** The `f=` part of the address: a path in the chat's folder shows that file in the chat's place; null: none. And its writer. */
  file?: string | null; onFile?: (f: string | null) => void;
}) {
  const base = `/api/sessions/${sess.id}`;
  const log = useRef<HTMLDivElement>(null);
  // Live: the log follows its end. Only the person leaves it (a scroll up, a jump elsewhere in the log), never a height that changes by itself.
  // A ref, not state: the size observer must see the newest value in the same frame.
  const stick = useRef(true);
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  const [fresh, setFresh] = useState(false);
  const [away, setAway] = useState(false); // scrolled more than a screen from the end
  // the Playbook tab comes back to the view it was left on: Visual or Code
  const lastView = useRef<Exclude<Tab, 'chat'>>(restore?.tab && restore.tab !== 'chat' ? restore.tab : 'blocks');
  if (tab !== 'chat') lastView.current = tab;
  // ponytail: Dismiss is in memory; a reload shows the last run's marks again.
  const [dismissed, setDismissed] = useState<string>();
  const [starting, setStarting] = useState<{ seq: number }>(); // a Run was pressed and run_started has not come back; here, so the words outlive the Playbook tab
  const [following, setFollowing] = useState(true); // the Playbook keeps the running block in view; a new Run follows again
  const [dirty, setDirty] = useState(false);
  const [asked, setAsked] = useState(0); // the run line on the Playbook tab asked to go to the question
  const [open, setOpen] = useState<Record<string, boolean>>({}); // the user's open / closed choice per knot, in memory
  const [reveal, setReveal] = useState<{ runId: string; id: string; n: number }>();
  const [focus, setFocus] = useState<{ key: string; n: number }>();
  const [template, setTemplate] = useState<{ id: string; label: string }>();
  const [focusAsk, setFocusAsk] = useState(0);
  const [restoring, setRestoring] = useState<{ point: string; to: 'before' | 'undo' }>();
  const [revise, setRevise] = useState<{ after: number }>(); // Revise was pressed: the box asks what should change until the next message
  const noMessage = !sess.rows.some((r) => r.type === 'message'); // no message yet: the start panel and the job placeholder show
  const untouched = noMessage && !sess.rows.some((r) => r.type === 'run_started'); // nothing has happened yet: the start suggestions show
  const jobs = useMemo(() => jobsOf(sess.rows), [sess.rows]);
  const rows = useMemo(() => mergeOutput(liveRows(sess.rows)), [sess.rows]);
  const folds = useMemo(() => foldsOf(sess.rows), [sess.rows]);
  const busy = sess.status === 'running' || sess.status === 'waiting';
  const usage = useMemo(() => usageOf(sess.rows), [sess.rows, sess.lastSeq]);
  const models = providers.find((p) => p.id === sess.engine)?.models ?? [];
  const shown = shownModel(sess, usage, providers) ?? '';
  const sessionModel = { id: shown, label: `${models.find((m) => m.id === shown)?.label ?? modelName(shown, models)} (this chat)` };
  const efforts = providers.find((p) => p.id === sess.engine)?.efforts ?? [];
  const level = shownEffort(sess, providers) ?? '';
  const picked = pickedWords(models.find((m) => m.id === shown), usage && !usage.unknown ? usage.used : undefined);
  const reviseOn = revise !== undefined && !sess.rows.some((r) => r.type === 'message' && r.seq > revise.after);
  const sessionEffort = { id: level, label: `${efforts.find((e) => e.id === level)?.label ?? level} (this chat)` };
  const asking = openQuestions(sess).some((r) => (r.data as { kind?: string }).kind === 'switch');
  // every working provider's models, the session's first: `provider:model` here; the Blocks tab keeps the session's own models as plain ids
  const usable = (id: string) => usableProvider(id, sess.installed, providers);
  const modelList = modelGroups(providers, sess.engine, usable);
  const stepModels = modelGroups(providers, sess.engine, usable, true);
  const block = sess.missing ?? pickerBlock({ busy, detached: sess.detached.length, asking });
  // the one model picker: the Chat bar and Start's inspector row draw this same element, so the list, the value and the way the session's model changes are one
  const picker = (
    <OptionPicker label="Model" options={modelList} value={sess.engine ? `${sess.engine}:${shown}` : shown} disabled={block !== undefined} other={{ ...(sess.engine ? { own: sess.engine } : {}) }}
      title={block ?? [usage ? `In use: ${usage.model}` : '', PRICE_HINT].filter(Boolean).join('. ')}
      onChange={(v) => post(`${base}/settings`, { model: v }).catch((err) => onError(err.message))} />
  );
  const effortOff = effortBlock(busy);
  // the server accepts Compress while only a switch card waits (it closes the card)
  const cb = compressBlock({
    busy: compressBusy(sess.status, openQuestions(sess).map((r) => (r.data as { kind?: string }).kind)),
    replied: hasReplied(sess.rows),
  });
  const run = runOf(sess);
  const f = useMemo(() => feed(rows, run, new Set(sess.open), busy), [rows, run, sess.open, busy]);
  // Send was pressed and nothing has come back yet: the working line shows now. ponytail: a 10 s cap, not a request id; fine while one Send is in flight (Composer `sending`).
  const [sent, setSent] = useState<{ seq: number; at: number }>();
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(undefined), 10_000);
    return () => clearTimeout(t);
  }, [sent]);
  // Send was pressed and no server row stands for it yet: it shows as the person's own message at once. It goes when its row comes, or the post fails, or the turn ends after an OK post (sending.ts).
  const [pending, setPending] = useState<Pending[]>([]);
  const sendId = useRef(0);
  useEffect(() => { setPending((ps) => { const left = settle(ps, sess.rows, sess.lastSeq, !busy); return left.length === ps.length ? ps : left; }); }, [sess.rows, sess.lastSeq, busy, pending]);
  // the Auto-approve switch shows the wanted value until the server says otherwise (any change of the server value, or a failed save, clears it)
  const [want, setWant] = useState<boolean>();
  useEffect(() => setWant(undefined), [autoApprove]);
  // worked out in this draw too: the effect above runs after the paint, which would show a message both as its row and as "Sending"
  const waiting = settle(pending, sess.rows, sess.lastSeq, !busy);
  const sentAt = waiting.length && !run.live ? waiting[0]!.at :sent && sess.lastSeq === sent.seq && !run.live ? sent.at : undefined;
  // only the head of a thinking burst draws; it says "thinking…" while it is the newest engine row of a busy session
  const thinking = useMemo(() => { const now = thinkingNow(sess.rows); return { heads: thinkingHeads(sess.rows), ...(busy && now ? { now: now.seq } : {}) }; }, [sess]);

  useEffect(() => {
    if (starting && sess.rows.some((r) => r.seq > starting.seq && r.type === 'run_started')) setStarting(undefined);
  }, [sess.rows, starting]);
  const refused = starting && didNotStart(sess.rows, starting.seq);
  const startWords = refused ? refused === 'The run did not start.' ? refused : `The run did not start: ${refused}` : starting ? 'Starting the run…' : undefined;
  // one Run for both tabs: the open playbook's file, hidden (not disabled) while a run or a chat turn is going or the buffer is unsaved
  const file = restore?.workflow;
  const runFile = file && !busy && !dirty && (!starting || refused) ? {
    name: shareName(file),
    go: () => {
      setStarting({ seq: sess.lastSeq });
      setFollowing(true);
      return post(`${base}/run`, { path: file }).then(() => { if (tab === 'text') onTab('chat'); }).catch((e) => { setStarting(undefined); onError(e.message); });
    },
  } : undefined;

  const act: Actions = {
    answer: async (questionId, answer) => { await post(`${base}/answer`, { questionId, answer }); },
    resume: (runId) => { post(`${base}/resume`, { runId }).catch((e) => onError(e.message)); },
    saveRun: (runId) => { post<{ draft: { id: string } }>('/api/drafts', { cwd: sess.cwd, sessionId: sess.id, runId }).then((r) => onOpenDraft?.(r.draft.id)).catch((e) => onError(e.message)); },
    openDraft: (id) => onOpenDraft?.(id),
    changesOf: (point) => onChanges?.(point),
    choose: (point, to) => {
      choosePoint(sess.id, point, to).then(() => { if (to === 'revised') { setRevise({ after: sess.lastSeq }); setFocusAsk((n) => n + 1); } }).catch((e) => onError(e.message));
    },
    restore: (point, to) => setRestoring({ point, to }),
    saveChat: (upTo) => { saveChatDraft(sess.cwd, sess.id, upTo).then((r) => onOpenDraft?.(r.draft.id)).catch((e) => onError(e.message)); },
    openPlaybook: (file) => onOpenPlaybook?.(file),
    checkNow: (point) => { runCheckNow(sess.id, point).catch((e) => onError(e.message)); },
    // Retry posts the newest message before the failed turn again; Resend posts the one it sits on. The same body Composer sends: text, media refs, tags.
    retry: (seq) => again(liveRows(sess.rows).filter((r) => r.type === 'message' && r.seq < seq).at(-1)),
    resend: (seq) => again(sess.rows.find((r) => r.type === 'message' && r.seq === seq)),
    branch: (seq) => {
      const at = sess.rows.find((r) => r.seq === seq);
      const d = at?.type === 'message' ? at.data as EditMessage : undefined;
      post<SessionView>(`${base}/branch`, { seq }).then((v) => {
        if (d?.text) writeUnsent(v.id, d.text);
        if (d?.media?.length) writeBox(v.id, { chips: [], media: d.media });
        onBranched?.(v);
      }).catch((e) => onError(e.message));
    },
    edit: (seq) => {
      const d = sess.rows.find((r) => r.type === 'message' && r.seq === seq)?.data as (EditMessage & { mark?: true }) | undefined;
      if (!d) return;
      // a message without `mark` (from before W57, a command, a template) cannot be replaced: only its text goes in the box
      window.dispatchEvent(editEvent(sess.id, d.mark ? { text: d.text ?? '', seq, ...(d.media ? { media: d.media } : {}), ...(d.tags ? { tags: d.tags } : {}), ...(d.skills ? { skills: d.skills } : {}) } : { text: d.text ?? '' }));
    },
  };
  function again(row?: LogRow) {
    if (!row) return;
    const d = row.data as { text?: string; media?: Array<{ sha: string; name: string }>; tags?: unknown[]; skills?: string[] };
    setSent({ seq: sess.lastSeq, at: Date.now() });
    post(`${base}/message`, { text: d.text ?? '', ...(d.media?.length ? { media: d.media.map((m) => ({ sha: m.sha, name: m.name })) } : {}), ...(d.tags?.length ? { tags: d.tags } : {}), ...(d.skills?.length ? { skills: d.skills } : {}) }).catch((e) => onError(e.message));
  }

  // Esc stops a busy chat. Capture phase and a target check, because the other Escape handlers (rename box, pickers, popups) do not call preventDefault;
  // and React closes a popup in a microtask, so a check after the fact would miss it.
  useEffect(() => {
    if (!busy || tab !== 'chat' || !focused || shownFile != null) return;   // with a file in view Esc closes the file, never the chat's run
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      const t = e.target as Element | null;
      if (!(t === document.body || t?.id === 'chat-input' || t?.closest?.('.sx-feed'))) return;
      if (t?.closest?.('.pane:not(.on)')) return;   // the keyboard is still in another pane (after a refused confirm)
      if (t !== document.body && t?.id !== 'chat-input' && t?.closest?.('input, textarea, select, [contenteditable]')) return;   // typing an answer in the log
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], dialog[open], .composer .dd-menu, .pane-drag')) return;
      void stopSession(sess, onError);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, tab, sess, focused, shownFile]);

  // Blocks ↗ on a knot: the Blocks tab shows that step of that run (TextTab checks the run is still the newest and the file still matches)
  const toBlock = (runId: string, step: string) => {
    setReveal((p) => ({ runId, id: step, n: (p?.n ?? 0) + 1 }));
    onTab('blocks');
  };
  // Show in Chat: the newest run's last knot of that step opens and takes the focus
  const onChat = (step?: string) => {
    if (step === undefined) setStick(true);
    const strand = f.pieces.find((p) => p.type === 'run' && p.newest);
    const k = step === undefined || strand?.type !== 'run' ? undefined : strand.items.flatMap((i) => ('knot' in i ? [i.knot] : [])).filter((x) => x.step === step).at(-1);
    if (k) {
      setOpen((o) => ({ ...o, [k.key]: true }));
      setFocus((p) => ({ key: k.key, n: (p?.n ?? 0) + 1 }));
    }
    onTab('chat');
  };

  // Show in Chat: the knot's toggle comes into view and takes the focus, once. Here, not in Feed: the Composer (a later child) focuses itself on mount and would win.
  useEffect(() => {
    if (!focus || tab !== 'chat') return;
    const el = log.current?.querySelector<HTMLElement>(`[data-knot="${CSS.escape(focus.key)}"] .sx-kbtn`);
    showAt(el, 'start');
    el?.focus({ preventScroll: true });
    setFocus(undefined);
  }, [focus?.n, tab]);

  // Go to the question from the Playbook tab: Chat opens and the question's first button takes the focus, once. Here for the same reason.
  useEffect(() => {
    if (!asked || tab !== 'chat') return;
    const q = run.open[0]?.data as { id?: string } | undefined;
    const el = q?.id === undefined ? undefined : log.current?.querySelector<HTMLElement>(`[data-qid="${CSS.escape(q.id)}"] button`);
    showAt(el, 'nearest');
    el?.focus({ preventScroll: true });
    setAsked(0);
  }, [asked, tab]);

  // A search hit: its knot or folded turn opens; once that is drawn, on the next frame the row comes to the middle, takes the focus and shows the outline for 2 s.
  const [hit, setHit] = useState<{ seq: number }>(); // set with `open`, so its effect runs with the row already in the page
  useEffect(() => {
    if (!jump || tab !== 'chat') return;
    const fold = folds.find((x) => inCut([x], jump.seq));   // a hit in an earlier version opens its fold
    const k = knotOf(fold ? pastFeed(sess, fold.rows) : f, jump.seq);
    if (k || fold) setOpen((o) => ({ ...o, ...(k ? { [k.key]: true } : {}), ...(fold ? { [`cut:${fold.from}`]: true } : {}) }));
    setHit({ seq: jump.seq });
  }, [jump?.n, tab]);
  useEffect(() => {
    if (!hit) return;
    let off: ReturnType<typeof setTimeout> | undefined;
    let el: HTMLElement | null | undefined;
    const frame = requestAnimationFrame(() => {
      el = log.current?.querySelector<HTMLElement>(`[data-seq="${hit.seq}"]`);
      if (!el) return;
      showAt(el, 'center');
      el.tabIndex = -1;
      el.focus({ preventScroll: true });
      el.classList.add('sx-hit');
      off = setTimeout(() => el?.classList.remove('sx-hit'), 2000);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(off); };
  }, [hit]);

  // While live the browser's scroll anchoring is off: it would move the log up when a block above takes its real size
  // (a part of the feed is a guess until it is drawn), and the log would no longer be at its end.
  function setStick(on: boolean) {
    stick.current = on;
    if (log.current) log.current.style.overflowAnchor = on ? 'none' : '';
    if (on) { setFresh(false); setAway(false); }
  }
  function toEnd() {
    const el = log.current;
    if (!el) return;
    setStick(true);
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
  }
  /** A row the person asked for comes into view: that leaves live, unless it is at the very end. */
  function showAt(row: HTMLElement | null | undefined, block: ScrollLogicalPosition) {
    const el = log.current;
    if (!el || !row) return;
    setStick(false);
    hand.current = false;
    row.scrollIntoView({ block });
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 2) setStick(true);
  }
  const inLog = tab === 'chat' && changes == null && shownFile == null;
  useLayoutEffect(() => {
    if (stick.current) toEnd();
    else setFresh(true);
  }, [sess.rows.length, inLog]);

  // A scroll position can rise without the person: a turn above takes its real size. So a rise counts as "scrolled down" only after
  // their own move down: the wheel, a key, a finger, or a press on the scroll bar.
  const hand = useRef(false);
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    let y = 0;
    const wheel = (e: WheelEvent) => { if (e.deltaY) hand.current = e.deltaY > 0; };
    const key = (e: KeyboardEvent) => {
      if (e.target !== document.body && !el.contains(e.target as Node)) return;
      if (['ArrowDown', 'PageDown', 'End'].includes(e.key) || (e.key === ' ' && !e.shiftKey)) hand.current = true;
      else if (['ArrowUp', 'PageUp', 'Home', ' '].includes(e.key)) hand.current = false;
    };
    const touch = (e: TouchEvent) => { y = e.touches[0]!.clientY; };
    const drag = (e: TouchEvent) => { const at = e.touches[0]!.clientY; if (at !== y) hand.current = at < y; y = at; };
    const bar = (e: PointerEvent) => { if (e.target === el && pointer({ clientX: e.offsetX, clientY: 0 }).x >= el.clientWidth) hand.current = true; };   // offsetX is in window pixels
    el.addEventListener('wheel', wheel, { passive: true });
    el.addEventListener('touchstart', touch, { passive: true });
    el.addEventListener('touchmove', drag, { passive: true });
    el.addEventListener('pointerdown', bar);
    window.addEventListener('keydown', key);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', touch);
      el.removeEventListener('touchmove', drag);
      el.removeEventListener('pointerdown', bar);
      window.removeEventListener('keydown', key);
    };
  }, [inLog, tab]);

  // A fold the person opened may fit at the end: then the log stays live.
  useLayoutEffect(() => {
    const el = log.current;
    if (el && !stick.current && el.scrollHeight - el.scrollTop - el.clientHeight < 2) setStick(true);
  }, [open]);

  useLayoutEffect(() => {
    const el = log.current;
    const content = el?.querySelector('.sx-rein');
    if (!el || !content) return;
    const observer = new ResizeObserver(() => { if (stick.current) toEnd(); });
    for (const c of el.children) observer.observe(c);   // the content and the now bar above it: either one changing moves the bottom
    observer.observe(el);
    return () => observer.disconnect();
  }, [inLog, sess.rows.length]);   // the content node may not exist until the rows arrive (a reload), so look again when they do

  if (changes != null && tab === 'chat') return <ChangesView sess={sess} jobs={jobs} pick={changes} onPick={(c) => onChanges?.(c)} onBack={() => onChanges?.(null)} />;
  if (shownFile != null && tab === 'chat') return <FileView sess={sess} file={shownFile} onBack={() => onFile?.(null)} />;
  return (
    <main className="chat">
      <TitleBar sess={sess} tab={tab} onTab={(t) => onTab(t === 'chat' ? t : lastView.current)} {...(files ? { files } : {})} run={runFile} compress={cb} onRename={onRename}
        onCompress={() => { post(`${base}/compress`).catch((e) => onError(e.message)); }} />
      {tab === 'chat' ? (
        <>
          <RunLine run={run} sess={sess} live={false} />
          <AutoLinksCtx.Provider value={autoApprove}><ChatIdCtx.Provider value={sess.id}><Feed show={{ seq: hit?.seq, knot: focus?.key }} folds={folds} pending={waiting}{...(sentAt !== undefined ? { sentAt } : {})} f={f} sess={sess} run={run} act={act} thinking={thinking} calm={problemOf(providers, sess.engine) === undefined ? undefined : 'The provider is not ready. The status bar says why.'} open={open} logRef={log}
            onToggle={(key, next) => { if (next) setStick(false); setOpen((o) => ({ ...o, [key]: next })); }} onBlock={toBlock}
            onScroll={(e) => {
              const el = e.currentTarget;
              const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
              const shrank = stick.current && el.scrollHeight < lastHeight.current - 1;   // the browser pulled the position back, not the person
              const up = el.scrollTop < lastTop.current - 1, down = el.scrollTop > lastTop.current;
              // A scroll down also reaches live at the end as it was at the last scroll: while text grows, the end runs away from the hand.
              const reached = down && hand.current && (gap < 40|| el.scrollTop + el.clientHeight >= lastHeight.current - 40);
              lastTop.current = el.scrollTop;
              lastHeight.current = el.scrollHeight;
              if (gap < 2) setStick(true);
              else if (reached || shrank) toEnd();
              else if (up) setStick(false);
              setAway(!stick.current && gap > el.clientHeight);
            }} /></ChatIdCtx.Provider></AutoLinksCtx.Provider>
          {(fresh || away) && <button className="pill" onClick={toEnd}>{fresh ? 'Jump to live ↓' : 'Go to the end ↓'}</button>}
          {sess.missing && <div className="banner bad" role="alert">{sess.missing}</div>}
          {restoring && <div className="rp-dock"><RestorePreview key={`${restoring.point}:${restoring.to}`} sessionId={sess.id} point={restoring.point} to={restoring.to} onClose={() => setRestoring(undefined)} /></div>}
          {untouched && pending.length === 0 && start?.({ pick: (t) => { setTemplate(t); setFocusAsk((n) => n + 1); } })}
          <TaskList items={sess.tasks?.items ?? []} busy={busy} />
          <RunStrip sess={sess} run={run} runs={runs} onPlaybook={() => onTab(lastView.current)} />
          <Composer key={sess.id} id={sess.id} focused={focused} cwd={sess.cwd} busy={busy} locked={sess.missing !== undefined} takeRefill={takeRefill} runLine={run.live || run.open.length > 0} {...(goalOf(sess) ? { goal: goalOf(sess)! } : {})}
            {...(template ? { template } : {})} onTemplate={setTemplate} focusAsk={focusAsk}
            editBar={(seq, cancel) => <EditBar sess={sess} runs={runs} seq={seq} onCancel={cancel} onRestore={(point) => setRestoring({ point, to: 'before' })} />}
            onSend={(text, media) => {
              const id = ++sendId.current;
              setPending((ps) => [...ps, { id, text, media, after: sess.lastSeq, at: Date.now() }]);
              return (ok) => setPending((ps) => ok ? ps.map((p) => (p.id === id ? { ...p, ok: true } : p)) : ps.filter((p) => p.id !== id));
            }}
            {...(reviseOn ? { placeholder: 'What should change?' } : noMessage && !busy && !(run.live || run.open.length > 0) ? { placeholder: 'Describe the job, for example: the discount in cart.js is wrong, fix it so the tests pass.' } : {})}
            bar={<>
              <span className="cchip pick">
                {picker}
                <Icon name="down" />
              </span>
              <span className="cchip pick">
                <OptionPicker label="Reasoning" options={efforts} value={level} disabled={effortOff !== undefined || sess.missing !== undefined} title={sess.missing ?? effortOff ?? 'How hard the AI thinks before it answers'}
                  onChange={(v) => post(`${base}/settings`, { effort: v }).catch((err) => onError(err.message))} />
                <Icon name="down" />
              </span>
              <label className="cchip sw" title="Edits inside this folder are always allowed: you can put them back with Restore. Auto-approve answers the other questions.">
                <input type="checkbox" role="switch" checked={want ?? autoApprove} onChange={(e) => {
                  const on = e.target.checked;
                  setWant(on);
                  post(`${base}/settings`, { autoApprove: on }).then(() => say('Saved.', { calm: true })).catch((err: Error) => { setWant(undefined); say(err.message); });
                }} />
                <span className="knob" aria-hidden="true" />
                Auto-approve
              </label>
              {picked && <span className="hint chat-picked">{picked}</span>}
            </>} />
        </>
      ) : (
        <>
          <RunLine run={run} sess={sess} live onError={onError} onQuestion={() => { setAsked((n) => n + 1); onChat(); }} />
          {restore === undefined ? <p className="hint">Loading…</p>
            : <TextTab slot={slot} problems={problems} view={tab} onView={onTab} sess={sess} models={stepModels} efforts={efforts} sessionModel={sessionModel} sessionEffort={sessionEffort} modelPicker={picker} run={run} act={act} {...(draft ? { draft } : {})} restore={restore} onState={onState} onDirty={(d) => { setDirty(d); onDirty(d); }}
              reveal={reveal} onRevealed={() => setReveal(undefined)} onChat={onChat} starting={startWords} following={following} setFollowing={setFollowing} dismissed={dismissed} onDismiss={(id) => { setStarting(undefined); setDismissed(id); }} />}
        </>
      )}
    </main>
  );
}
