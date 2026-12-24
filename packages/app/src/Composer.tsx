import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Diagnostic, Media } from '@reins/core';
import type { Item, Palette } from '@reins/server/palette.js';
import { ApiError, get, post, sendCard, setGoal, uploadMedia } from './api.js';
import { dictate, hasMic, micControl } from './voice.js';
import { Icon } from './icons.js';
import { ATTACH, attachOf, Thumb } from './Media.js';
import { EDIT_MESSAGE } from './appEvents.js';
import { clearUnsent, flushUnsent, onUnsent, readUnsent, takesUnsent, writeUnsent } from './unsent.js';
import { openMarketplace } from './ModStore.js';
import './chips.css';
import { askPark } from './parkState.js';
import { NEW_CHAT, chipsToSend, grouped, missingArg, openOf, paletteFor, pickText, pushRecent, readRecent, recentKey, rowsOf, walkable, writeRecent, type Chip, type Row } from './palette.js';

/** Where Send goes: the template route while a template chip is set, else the message route. */
export const sendTarget = (template?: { id: string }): 'template' | 'message' => (template ? 'template' : 'message');

/** Start the chat's engine early; no tokens. A failed post is not shown: the first message opens it again. */
export const warmChat = (id: string): Promise<unknown> => post(`/api/sessions/${id}/warm`).catch(() => undefined);

const sigil = (i: Item) => (i.chip === 'tags' ? '#' : '/');

/** The lines of the popup: group heads (a click folds the group), items, and the "N more" of a cut group. `cur` is the highlighted one among the walkable lines; `pick` is left out for the read-only /help list. */
function Rows({ rows, cur, pick, busy, more, fold }: { rows: Row[]; cur?: number; pick?: (i: Item) => void; busy?: boolean; more?: (cat: string) => void; fold?: (cat: string) => void }) {
  let at = -1;
  return <>
    {rows.map((r) => {
      if ('head' in r) {
        return <div key={`h:${r.head}`} className={`dd-group${r.folded ? ' folded' : ''}`} role="presentation" data-n={r.n} aria-expanded={fold ? !r.folded : undefined} title={fold ? `${r.folded ? 'Show' : 'Hide'} ${r.n}` : undefined}
          onMouseDown={(e) => { e.preventDefault(); fold?.(r.head); }}>{r.head}</div>;
      }
      const n = ++at;
      if ('more' in r) {
        return <div key={`m:${r.more}`} role="option" aria-selected={n === cur} ref={n === cur ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} className={`dd-opt more${n === cur ? ' cur' : ''}`}
          onMouseDown={(e) => { e.preventDefault(); more?.(r.more); }}><span className="faint">{r.n} more</span></div>;
      }
      const i = r.item;
      const off = busy && i.chip === 'tags';
      return (
        <div key={`${i.category}:${i.name}`} role="option" ref={n === cur ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} aria-selected={n === cur} aria-disabled={off || undefined} className={`dd-opt${n === cur ? ' cur' : ''}${off ? ' off' : ''}`}
          onMouseDown={(e) => { e.preventDefault(); if (!off) pick?.(i); }}>
          <span>{sigil(i)}{i.name} <span className="faint">{i.line}</span></span>
        </div>
      );
    })}
  </>;
}

/** Chips (model, reasoning, auto-approve) come in as `bar`. `runLine`: the run line shows, so it has the Stop and the words say the run. */
/** The message an Edit is about. With `seq` it is replaced (W57); without, its text only goes in the box and is sent as a new message. */
export interface EditMessage { text: string; seq?: number; media?: Media[]; tags?: Array<{ tag: string; arg?: string }>; skills?: string[] }

/** The detail of an Edit event when it is for chat `id`, else undefined. */
export function editOf(ev: Event, id: string): EditMessage | undefined {
  const d = (ev as CustomEvent<EditMessage & { id: string }>).detail;
  return d.id === id ? d : undefined;
}

type Template = { id: string; label: string };
/** An edit in the box: the message it replaces, and what the box held before it (it comes back after Send or Cancel). */
interface Editing { seq: number; keep: { chips: Chip[]; media: Media[]; template?: Template | undefined } }
// An edit goes on while the box is away (another tab or chat). In memory only: a reload gives back the person's own unsent text, never a half edit.
// An entry with no `editing` is the draft of an edit that was sent while the box was away. `text` is the edit's text; the draft's own text is in unsent.ts.
// An entry with a `note` is a draft with files whose Send was still waiting when the box went away: it is all there on the way back, and the note says so.
const edits = new Map<string, Editing['keep'] & { text?: string; editing?: Editing; files?: Upload[]; note?: string }>();
interface Upload { key: number; name: string; job: Promise<Media> }
let fileKey = 0;
const NOT_SENT = 'Not sent yet: you left before the file was uploaded. Press Send to send it.';
// The mounted box of each chat: an edit sent by a box that is gone ends the edit in the one that is there now.
const boxes = new Map<string, { edited: (seq: number) => void; put: (f: (t: string) => string) => void; fail: (e: unknown) => void }>();
function editSent(id: string, seq: number) {
  const box = boxes.get(id);
  if (box) return box.edited(seq);
  const e = edits.get(id);
  if (e?.editing?.seq === seq) edits.set(id, e.editing.keep);
}
/** Changes the text of a chat's box, or what is kept for it while the box is away. */
function changeText(id: string, f: (t: string) => string) {
  const box = boxes.get(id);
  if (box) return box.put(f);
  const e = edits.get(id);
  if (e?.editing) { e.text = f(e.text ?? ''); return; }
  writeUnsent(id, f(readUnsent(id)));
  flushUnsent(id);
}

export function Composer({ id, cwd, busy, locked, takeRefill, bar, runLine, template, onTemplate, placeholder, focusAsk, goal, onSend, editBar, focused = true }: {
  /** The bar over the box while an earlier message is edited. */
  editBar?: (seq: number, cancel: () => void) => ReactNode;
  /** The focused pane's box takes the focus on mount and owns id="chat-input". */
  focused?: boolean;
  /** Called just before a message is posted (not a template, a card or a command). */
  onSend?: (body: string, media: Array<{ sha: string; name: string }>) => ((ok: boolean) => void) | void; id: string; cwd: string; busy: boolean; locked?: boolean; takeRefill: (input: string) => { text: string; media?: Media[] }; bar?: ReactNode; runLine?: boolean;
  /** The chat's goal (the newest `goal` row): a chip "Goal: <text>" with a clear button. */
  goal?: string;
  /** A chip "Template: <label> [x]"; Send posts /template instead of /message. `focusAsk`: a new value focuses the box. */
  template?: Template; onTemplate?: (t: Template | undefined) => void; placeholder?: string; focusAsk?: number }) {
  const [editing, setEditing] = useState(() => edits.get(id)?.editing);
  const [text, setText] = useState(() => { const e = edits.get(id); return e?.editing ? e.text ?? '' : readUnsent(id); });
  const [chips, setChips] = useState<Chip[]>(() => edits.get(id)?.chips ?? []);
  const [caret, setCaret] = useState(0);
  const [idx, setIdx] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [notice, setNotice] = useState<{ error: string; diagnostics?: Diagnostic[] } | null>(() => { const error = edits.get(id)?.note; return error ? { error } : null; });
  const held = useRef((() => { const e = edits.get(id); return !!e?.note && !!(e.media.length || e.files?.length); })());   // files that came back with a note: kept over the next switch too, until they are sent
  const [pal, setPal] = useState<Palette | null>(null);   // this folder's / and # items, read when the popup first opens and when the box gets focus
  const [help, setHelp] = useState(false);
  const [recent, setRecent] = useState(readRecent);   // the last picks, newest first
  const [open, setOpen] = useState<Set<string>>(new Set());   // groups shown whole, not cut at 5
  const [folded, setFolded] = useState<Set<string>>(new Set());   // groups folded to their head
  const [sending, setSending] = useState(false); // one request at a time: Enter twice is one card
  const [media, setMedia] = useState<Media[]>(() => edits.get(id)?.media ?? []);   // stored at once when picked; Send names them by sha
  const [files, setFiles] = useState<Upload[]>(() => edits.get(id)?.files ?? []);   // uploads in flight
  const uploading = files.length;
  // Send pressed while a file still uploads: it goes when the last upload ends, not never. If the box goes away first, the draft waits with a note.
  const [sendAfter, setSendAfter] = useState(false);
  const pickFile = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const reading = useRef<Promise<Palette | null> | null>(null);

  const load = (): Promise<Palette | null> => {
    reading.current ??= get<Palette>(`/api/palette?cwd=${encodeURIComponent(cwd)}`).then((p) => { setPal(p); return p; }, () => null).finally(() => { reading.current = null; });
    return reading.current;
  };

  useEffect(() => { if (focused) box.current?.focus(); }, [id]);
  // a drop that misses the composer would open the file in the tab
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);
  useEffect(() => { if (focusAsk) box.current?.focus(); }, [focusAsk]);
  // unsent text: every change is kept for this chat; the pending write goes out when the box goes away
  useEffect(() => { if (editing) return; if (text) writeUnsent(id, text); else clearUnsent(id); }, [text, id, editing]);
  const now = useRef({ editing, text, chips, media, files, template, sendAfter });
  now.current = { editing, text, chips, media, files, template, sendAfter };
  useEffect(() => () => {
    flushUnsent(id);
    const { editing: e, sendAfter: waits, ...box } = now.current;
    const note = (waits || held.current) && (box.media.length || box.files.length) ? { note: NOT_SENT } : undefined;
    if (e) edits.set(id, { editing: e, ...box, ...note }); else if (note) edits.set(id, { ...box, ...note }); else edits.delete(id);
  }, [id]);
  // W59: another window typed or sent: its text is taken over (takesUnsent). Writing the same value back sends no event, so no loop.
  // Files that came back with unsent text came back in every window: once the text is sent in one, they go from the others with it.
  const back = useRef(new Set<string>());
  useEffect(() => onUnsent(id, (t, old) => {
    if (!takesUnsent({ box: now.current.text, old, focused: document.hasFocus(), editing: !!now.current.editing })) return;
    setText(t);
    if (!t && back.current.size) { const gone = back.current; back.current = new Set(); setMedia((m) => m.filter((x) => !gone.has(x.sha))); }
  }), [id]);
  /** Ends the edit: what the box held before comes back. */
  const endEdit = () => {
    const keep = now.current.editing?.keep;
    if (!keep) return;
    setEditing(undefined);
    // the draft as it is now, not as it was when the edit began: another window may have typed or sent it since
    const draft = readUnsent(id);
    setText(draft);
    setCaret(draft.length);
    setChips(keep.chips);
    setMedia(keep.media);
    onTemplate?.(keep.template);
    setNotice(null);
  };
  useEffect(() => {
    boxes.set(id, { edited: (seq) => { if (now.current.editing?.seq === seq) endEdit(); }, put: setText, fail });
    const away = edits.get(id);
    if (away && !away.editing && away.template) onTemplate?.(away.template);
    return () => { boxes.delete(id); };
  }, [id]);
  // Edit on a sent message: it replaces what is in the box
  const startEdit = useRef((_m: EditMessage) => {});
  startEdit.current = (m) => {
    // whatever is on its way would end up in the edit, or be sent as it by itself
    if (uploading || sending || rec !== undefined || transcribing) return flash('Wait until the file, the recording or the message is done, then edit.');
    if (m.seq === undefined) { endEdit(); } else {
      flushUnsent(id);
      setEditing({ seq: m.seq, keep: editing?.keep ?? { chips, media, template } });
      setChips([...(m.tags ?? []).map((t): Chip => ({ name: t.tag, kind: 'tags', ...(t.arg !== undefined ? { arg: t.arg } : {}) })), ...(m.skills ?? []).map((name): Chip => ({ name, kind: 'skills' }))]);
      setMedia(m.media ?? []);
      onTemplate?.(undefined);
      setNotice(null);
    }
    setText(m.text);
    setCaret(m.text.length);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(m.text.length, m.text.length); });
  };
  useEffect(() => {
    const on = (ev: Event) => { const m = editOf(ev, id); if (m) startEdit.current(m); };
    window.addEventListener(EDIT_MESSAGE, on);
    return () => window.removeEventListener(EDIT_MESSAGE, on);
  }, [id]);
  useEffect(() => { if (sendAfter && !uploading) { now.current.sendAfter = false; setSendAfter(false); void send(); } }, [sendAfter, uploading]);
  useEffect(() => {
    if (editing) return;
    const r = takeRefill(text);
    if (r.text !== text) setText(r.text);
    if (r.media?.length) for (const x of r.media) back.current.add(x.sha);
    if (r.media?.length) setMedia((m) => [...m, ...r.media!.filter((x) => !m.some((y) => y.sha === x.sha))]);
  });

  const flash = (error: string, diagnostics?: Diagnostic[]) => {
    clearTimeout(timer.current);
    setNotice({ error, ...(diagnostics ? { diagnostics } : {}) });
    if (!diagnostics) timer.current = setTimeout(() => setNotice(null), 4000);
  };
  const fail = (e: unknown) => (e instanceof ApiError ? flash(e.message, e.body?.diagnostics) : flash(String(e)));

  const items = pal?.items ?? [];
  const picker = dismissed || help ? null : paletteFor(text, caret, items, recent);
  const rows = picker ? rowsOf(picker.matches, open, folded) : [];
  const nav = walkable(rows);
  const wanted = !pal && !dismissed && /(?:^|\s)[/#][a-z0-9-]*$/i.test(text.slice(0, caret));
  useEffect(() => { if (wanted) void load(); }, [wanted]);
  const toggle = (set: Set<string>, put: (s: Set<string>) => void) => (cat: string) => { const s = new Set(set); if (!s.delete(cat)) s.add(cat); put(s); };
  const expand = toggle(open, setOpen);
  const fold = toggle(folded, setFolded);

  const pick = (i: Item) => {
    // a "Recent" line is a copy: remember the item it stands for
    const orig = items.find((x) => x.name === i.name && x.chip === i.chip && x.line === i.line && x.category !== 'Recent') ?? i;
    const next = pushRecent(recent, recentKey(orig));
    setRecent(next);
    writeRecent(next);
    const r = pickText(text, picker!, i);
    if (r.chip) setChips([...chips, { name: i.name, kind: i.chip!, ...(i.arg ? { arg: '' } : {}) }]);
    setText(r.text);
    setCaret(r.caret);
    setIdx(0);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(r.caret, r.caret); });
  };

  const noAttach = template ? 'Attachments cannot go with a template.' : chips.some((c) => c.kind === 'tags') ? 'Attachments cannot go with tags.' : undefined;
  const attach = (files: FileList | File[] | null | undefined) => {
    if (noAttach || !files?.length) return;
    for (const f of Array.from(files)) {
      const up: Upload = { key: ++fileKey, name: f.name, job: uploadMedia(f) };
      setFiles((all) => [...all, up]);
      follow(up);
    }
  };
  // A failed upload takes a waiting Send back: the words would go without their file, and the send would wipe the reason.
  const follow = ({ key, job }: Upload) => void job.then((m) => setMedia((all) => (all.includes(m) ? all : [...all, m])), (e) => { setSendAfter(false); fail(e); }).finally(() => setFiles((all) => all.filter((x) => x.key !== key)));
  useEffect(() => { files.forEach(follow); }, []);   // uploads that were in flight when the box went away

  // a shown media's Attach button: the ref joins the chips, or the refusal shows
  useEffect(() => {
    const on = (ev: Event) => {
      const r = attachOf(noAttach, (ev as CustomEvent<Media>).detail);
      if ('error' in r) flash(r.error); else setMedia((all) => [...all, r.media]);
    };
    window.addEventListener(ATTACH, on);
    return () => window.removeEventListener(ATTACH, on);
  }, [noAttach]);

  // Voice input: press to record, press again to stop; the text lands in the box at the cursor and waits for Send.
  const [rec, setRec] = useState<number>();   // seconds recorded; undefined when not recording
  const [transcribing, setTranscribing] = useState(false);
  const tick = useRef<ReturnType<typeof setInterval>>(undefined);
  const hear = async (blob: Blob) => {
    setTranscribing(true);
    try {
      const said = await dictate(id, blob);
      if (!said) return;
      // the box went away meanwhile: the words go to the end of this chat's text
      if (boxes.get(id)?.put !== setText) return changeText(id, (t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${said}`);
      const at = box.current?.selectionStart ?? text.length;
      setText((t) => `${t.slice(0, at)}${said}${t.slice(at)}`);
      setCaret(at + said.length);
    } catch (e) {
      const there = boxes.get(id);   // this box, or the one that came after it
      if (there) there.fail(e); else edits.set(id, { chips: [], media: [], ...edits.get(id), note: `Could not write out the recording: ${(e as Error).message}` });
    } finally { setTranscribing(false); }
  };
  const hearNow = useRef(hear);
  hearNow.current = hear;
  // a new control on every mount (StrictMode mounts twice); the start race and the close while recording are its (voice.ts)
  const mic = useRef<ReturnType<typeof micControl>>(undefined);
  useEffect(() => {
    mic.current = micControl({ getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c), Recorder: MediaRecorder }, {
      start: () => { let secs = 0; setRec(0); tick.current = setInterval(() => setRec(++secs), 1000); },
      end: () => { clearInterval(tick.current); setRec(undefined); },
      blob: (b) => { void hearNow.current(b); },
    });
    const mine = mic.current;
    return () => mine.close();
  }, []);
  const toggleMic = () => mic.current?.toggle().catch((e: unknown) => fail(e));
  // text typed since the send stays; a box that went away meanwhile must not come back with text that was sent
  const sent = (body: string) => { changeText(id, (t) => (t.trim() === body ? '' : t)); };
  /** The views a `/name` item with `open` shows; the rest of the app listens for the event. */
  const views: Record<string, () => void> = { 'new-chat': () => { window.dispatchEvent(new Event(NEW_CHAT)); }, marketplace: openMarketplace, help: () => { setHelp(true); void load(); }, park: askPark };
  async function send() {
    const body = text.trim();
    if (uploading) { setSendAfter(true); return; }
    if ((!body && !media.length) || sending) return;
    setNotice(null);
    held.current = false;   // on its way: a switch now must not bring it back as "not sent"
    setSending(true);
    try {
      const opens = body.startsWith('/') ? openOf(body, (pal ?? await load())?.items ?? []) : undefined;
      if (opens !== undefined && views[opens] && !editing) {   // in an edit the server refuses a command
        views[opens]!();
        setText('');
        return;
      }
      if (chips.some((c) => c.kind === 'tags') && busy) return flash('Tags start a new run; wait until the chat is idle.');
      const missing = missingArg(chips, items);
      if (missing) return flash(`#${missing} needs an argument`);
      if (sendTarget(template) === 'template') {
        if (!body) return;
        await post(`/api/sessions/${id}/template`, { template: template!.id, task: body });
        onTemplate?.(undefined);
      } else {
        const end = onSend?.(body, media.map((m) => ({ sha: m.sha, name: m.name })));
        await post(`/api/sessions/${id}/message`, { text: body, ...(media.length ? { media: media.map((m) => ({ sha: m.sha, name: m.name })) } : {}), ...chipsToSend(chips), ...(editing ? { replaces: editing.seq } : {}) })
          .then(() => end?.(true), (e: unknown) => { end?.(false); throw e; });
      }
      if (editing) return editSent(id, editing.seq);
      sent(body);
      setChips([]);
      setMedia([]);
    } catch (e) {
      held.current = media.length > 0;   // not sent after all: the files stay with the text over a switch
      if (boxes.get(id)?.put === setText) fail(e);
      else {   // the box went away meanwhile: the files and the reason wait for the person in this chat
        edits.set(id, { chips, media, ...edits.get(id), note: (e as Error).message });
        boxes.get(id)?.fail(e);
      }
    } finally {
      setSending(false);
    }
  }

  const card = (kind: 'now' | 'stop') => {
    if (sending) return;
    const body = kind === 'stop' ? '' : text.trim();
    setSending(true);
    sendCard(id, kind, body).then(() => { if (kind === 'now') sent(body); }).catch(fail).finally(() => setSending(false));
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (picker) {
      const cur = nav.length ? nav[idx % nav.length] : undefined;
      if (nav.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + nav.length) % nav.length); return; }
      if (e.key === 'ArrowRight' && cur && 'more' in cur) { e.preventDefault(); expand(cur.more); return; }
      if (cur && ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab')) {
        e.preventDefault();
        if ('more' in cur) { expand(cur.more); return; }
        if (busy && cur.item.chip === 'tags') { void send(); return; }
        pick(cur.item);
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); setDismissed(true); return; }
    }
    if (help && e.key === 'Escape') { e.preventDefault(); setHelp(false); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
  };

  const typed = /^\/([^\s/]+)\s*$/.exec(text)?.[1];
  const hint = typed ? items.find((i) => i.name === typed && !i.chip)?.arg : undefined;

  return (
    <div className="composer" onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); attach(e.dataTransfer.files); } }}>
      {help && (
        <div className="dd-menu pal" role="region" aria-label="Commands, skills and playbooks">
          <Rows rows={rowsOf(grouped(items), new Set(), new Set(), Infinity)} />
          {pal?.shadowed.map((s) => <div key={`${s.category}:${s.name}`} className="dd-opt off"><span>/{s.name} is hidden by the {s.by} of the same name</span></div>)}
          {pal?.problems.map((p, n) => <div key={n} className="dd-opt off"><span>{p.mod ? `${p.mod}: ` : ''}/{p.name}: {p.problem}</span></div>)}
        </div>
      )}
      {picker && (
        <div className="dd-menu pal" role="listbox" aria-label="Commands and skills">
          {busy && picker.matches.some((i) => i.chip === 'tags') && <div className="dd-opt off hint" role="presentation">Tags start a new run; wait until the chat is idle.</div>}
          <Rows rows={rows} cur={nav.length ? idx % nav.length : -1} pick={pick} busy={busy} more={expand} fold={fold} />
        </div>
      )}
      {editing && editBar?.(editing.seq, () => { endEdit(); box.current?.focus(); })}
      {goal && (
        <div className="chips">
          <span className="chip tag" title={goal} style={{ display: 'inline-flex', maxWidth: '100%' }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Goal: {goal}</span>
            <button aria-label="Clear the goal" onClick={() => void setGoal(id, 'clear').catch(fail)}>x</button>
          </span>
        </div>
      )}
      {template && (
        <div className="chips">
          <span className="chip tag">Template: {template.label} <button aria-label="Remove the template" onClick={() => onTemplate?.(undefined)}>x</button></span>
        </div>
      )}
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c, i) => {
            const t = items.find((x) => x.name === c.name && x.chip === c.kind);
            const mark = c.kind === 'tags' ? '#' : '/';
            return (
              <span className="chip tag" key={i}>
                {mark}{c.name} <span className="faint">{c.kind === 'skills' ? 'skill' : t?.tag?.enforced ? 'always' : 'suggested'}</span>
                {c.kind === 'tags' && t?.arg && (
                  <input aria-label={`Argument of #${c.name}`} placeholder={t.arg === 'until' ? 'condition, e.g. tests pass' : t.arg} value={c.arg ?? ''}
                    onChange={(e) => setChips(chips.map((x, j) => (j === i ? { ...x, arg: e.target.value } : x)))} />
                )}
                <button aria-label={`Remove ${mark}${c.name}`} onClick={() => setChips(chips.filter((_, j) => j !== i))}>×</button>
              </span>
            );
          })}
        </div>
      )}
      {(media.length > 0 || files.length > 0) && (
        <div className="chips mchips">
          {media.map((m, i) => (
            <span className="chip mchip" key={`${m.sha}${i}`} title={`about ${m.tokens.toLocaleString('en-US')} tokens`}>
              <Thumb media={m} />
              <button aria-label={`Remove ${m.name}`} onClick={() => setMedia(media.filter((_, j) => j !== i))}>x</button>
            </span>
          ))}
          {files.map((f) => (
            <span className="chip mchip uploading" key={`u${f.key}`} role="img" aria-busy="true" aria-label={`Uploading ${f.name}`}>
              <span className="spin" aria-hidden="true" />
              <span className="mname">{f.name}</span>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={box} id={focused ? 'chat-input' : undefined} aria-label="Message" rows={1} value={text} disabled={locked}
        placeholder={hint ?? (runLine ? 'Steer the run: it reads this at its next step' : busy ? 'Steer the agent: it reads this at its next step' : 'Message, or / for commands and skills')}
        {...(placeholder === undefined ? {} : { placeholder })}
        onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setIdx(0); setDismissed(false); setHelp(false); }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKey}
        onPaste={(e) => { if (!noAttach && e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); } }}
        onFocus={() => { warmChat(id); if (pal) void load(); }}
      />
      <div className="cfoot">
        <input ref={pickFile} type="file" multiple hidden onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
        <button className="cchip" aria-label="Attach files" title={noAttach ?? 'Attach files'} disabled={locked || !!noAttach} onClick={() => pickFile.current?.click()}><Icon name="plus" /></button>
        {bar}
        <span className="grow" />
        {busy && !editing && text.trim() && <button className="cchip" disabled={sending} onClick={() => void card('now')}>Now</button>}
        {busy && !runLine && <button className="cchip stop" title="Stop (Esc)" disabled={sending} onClick={() => void card('stop')}><Icon name="stop" />Stop</button>}
        {typeof navigator !== 'undefined' && hasMic(navigator) && (
          <button className={`cchip mic${rec !== undefined ? ' rec' : ''}`} aria-label={rec !== undefined ? 'Stop recording' : 'Record a voice message'} title={rec !== undefined ? 'Stop recording' : 'Voice input'} disabled={locked || transcribing} onClick={() => void toggleMic()}>
            {rec !== undefined ? `● ${rec}s` : transcribing ? '…' : '🎤'}
          </button>
        )}
        <button className="send" aria-label="Send" title="Send" disabled={locked || sending || (!uploading && !text.trim() && !media.length)} onClick={() => void send()}><Icon name="up" /></button>
      </div>
      {notice && (
        <div className="bad" role="alert">
          {notice.error}
          {notice.diagnostics?.map((d, i) => <div key={i}>line {d.pos.line}: {d.message}</div>)}
        </div>
      )}
    </div>
  );
}
