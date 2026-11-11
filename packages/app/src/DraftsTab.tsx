import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { JSX } from 'react';
import type { Draft, DraftPatch, HideDraft, LedgerOp, LedgerRow, NoteDraft, TidyReport } from '@reins/server/growth-types.js';
import { get, post, put } from './api.js';
import { ago, decide, DraftPlaybook, say, useAutosave, useFrame } from './DraftPlaybook.js';
import './memory-drafts.css';

const OFF = 'Memory is off. Turn it on in Settings.';
const ASK = 'Put back the text from before this change? A later change to this note is replaced.';
const KIND: Record<Draft['body']['what'], string> = { workflow: 'Playbook', note: 'Note', hide: 'Hide' };
const OP: Record<LedgerOp, string> = { write: 'saved', edit: 'edited', hide: 'hidden', show: 'shown' };
const BY: Record<LedgerRow['by'], string> = { user: 'you', reins: 'Reins', draft: 'an approved draft', curator: 'tidy pass', auto: 'Reins, automatically' };
const pad = (n: number) => String(n).padStart(2, '0');
const clock = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const GROUP: Record<LedgerRow['by'], string> = { user: 'Your changes', draft: 'Your changes', reins: 'By Reins', curator: 'By the tidy pass', auto: 'Added automatically' };
const GROUPS = ['Your changes', 'By Reins', 'By the tidy pass', 'Added automatically'];
/** A control that cannot work now: dimmed and marked, with the reason as its title. Pressing it still says why. */
const unavailable = (on: boolean) => (on ? {} : { 'aria-disabled': true, title: OFF });
export const CHANGES_EMPTY = 'No note or playbook has been changed here yet.';
const notes = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;
/** What the last tidy pass did, in words (spec 8.3). `days`: the "not used" age in days, when the view has it. */
export function tidyLine(t: TidyReport, days?: number): string {
  const time = `Last tidy ${pad(new Date(t.at).getHours())}:${pad(new Date(t.at).getMinutes())}`;
  if (t.skipped) return `${time} did not run: ${t.skipped}`;
  if (t.proposed === 0) return `${time}: looked at ${notes(t.checked)}; nothing to hide.`;
  const them = t.proposed === t.stale ? (t.stale === 1 ? 'it is' : 'they are') : `${t.proposed} ${t.proposed === 1 ? 'is' : 'are'}`;
  return `${time}: looked at ${notes(t.checked)}; ${t.stale} ${t.stale === 1 ? 'was' : 'were'} not used ${days ? `for ${days} days` : 'lately'}, so ${them} proposed for hiding above.`;
}
const fit = (s: string, max: number) => s.trim().length >= 1 && s.trim().length <= max;

type View = { cwd: string; id: string; on: boolean; onLeave: (how: 'back' | 'discarded') => void; onChanged: () => void };
type Reply = { draft: Draft };

/** A note an agent proposed: title and text are editable, Approve writes it to memory. */
function NoteView({ cwd, id, on, onLeave, onChanged }: View): JSX.Element {
  const f = useFrame(cwd, id);
  const note = f.reply?.draft.body.what === 'note' ? f.reply.draft.body : undefined;
  const open = f.reply?.draft.state === 'open';
  const [form, setForm] = useState<Pick<NoteDraft, 'title' | 'text'>>();
  useEffect(() => { if (note && !form) setForm({ title: note.title, text: note.text }); }, [note]);
  const auto = useAutosave<DraftPatch>(async (p) => {
    const patch = { ...p };
    if (patch.title !== undefined && !fit(patch.title, 200)) delete patch.title;
    if (patch.text !== undefined && !fit(patch.text, 8000)) delete patch.text;
    if (Object.keys(patch).length === 0) return undefined;
    try { await put<Reply>(`/api/drafts/${id}`, { cwd, ...patch }); return true; } catch (e) { f.setWords(say(e)); return false; }
  });
  const edit = (p: Partial<NoteDraft>) => { setForm({ ...form!, ...p }); auto.add(p); };
  const leave = (how: 'back' | 'discarded') => { void auto.flush().then(() => onLeave(how)); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); leave('back'); } };
  const approve = async () => {
    f.focus('status');
    if (!on) { f.setWords(OFF); return; }
    if ((await auto.flush()) === false) return;
    try {
      const d = await decide(cwd, id, 'approved');
      f.setReply((r) => r && { ...r, draft: d });
      f.setWords(d.words ?? '');
      onChanged();
    } catch (e) { f.setWords(say(e)); }
  };
  const discard = async () => {
    if (!on) { f.focus('status'); f.setWords(OFF); return; }
    auto.drop();
    try { await decide(cwd, id, 'discarded'); onChanged(); onLeave('discarded'); } catch (e) { f.focus('status'); f.setWords(say(e)); }
  };
  const bad = form !== undefined && (!fit(form.title, 200) || !fit(form.text, 8000));
  return (
    <div className="memd-draft" onKeyDown={esc}>
      <h3 ref={f.head} tabIndex={-1}>Proposed note</h3>
      {f.lost !== '' && <p role="alert" className="bad">{f.lost}</p>}
      {f.reply && note && form && (
        <>
          <p className="memd-meta">{`from ${note.agent ?? 'the agent'}, ${ago(f.reply.draft.createdAt)}`}</p>
          <label className="memp-field">Title<input value={form.title} readOnly={!open} maxLength={200} onChange={(e) => edit({ title: e.target.value })} /></label>
          <label className="memp-field">Text<textarea rows={6} value={form.text} readOnly={!open} maxLength={8000} onChange={(e) => edit({ text: e.target.value })} /></label>
          {bad && <p className="bad">A note needs a title (up to 200 characters) and text (up to 8,000).</p>}
          <div className="memd-actions">
            <span className="memd-grow" />
            {open && <button type="button" disabled={bad} {...unavailable(on)} onClick={() => void approve()}>Approve</button>}
            {open && <button type="button" {...unavailable(on)} onClick={() => void discard()}>Discard</button>}
          </div>
          <p role="status" tabIndex={-1} ref={f.statusEl} className="memd-status">{f.words}</p>
        </>
      )}
    </div>
  );
}

/** The tidy pass's proposal: notes to hide, each ticked by default; unticked ones are kept. */
function HideView({ cwd, id, on, onLeave, onChanged }: View): JSX.Element {
  const f = useFrame(cwd, id);
  const hide = f.reply?.draft.body.what === 'hide' ? f.reply.draft.body : undefined;
  const open = f.reply?.draft.state === 'open';
  const [items, setItems] = useState<HideDraft['items']>();
  useEffect(() => { if (hide && !items) setItems(hide.items); }, [hide]);
  const auto = useAutosave<DraftPatch>(async (p) => {
    try { await put(`/api/drafts/${id}`, { cwd, ...p }); return true; } catch (e) { f.focus('status'); f.setWords(say(e)); return false; }
  });
  const toggle = (itemId: string) => {
    const next = items!.map((x) => (x.id === itemId ? { ...x, pick: !x.pick } : x));
    setItems(next);
    auto.add({ picks: next.filter((x) => x.pick).map((x) => x.id) });
  };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onLeave('back'); } };
  const approve = async () => {
    f.focus('status');
    if (!on) { f.setWords(OFF); return; }
    if ((await auto.flush()) === false) return;
    try {
      const d = await decide(cwd, id, 'approved');
      f.setReply((r) => r && { ...r, draft: d });
      f.setWords(d.words ?? '');
      onChanged();
    } catch (e) { f.setWords(say(e)); }
  };
  const discard = async () => {
    if (!on) { f.focus('status'); f.setWords(OFF); return; }
    auto.drop();
    try { await decide(cwd, id, 'discarded'); onChanged(); onLeave('discarded'); } catch (e) { f.focus('status'); f.setWords(say(e)); }
  };
  return (
    <div className="memd-draft" onKeyDown={esc}>
      <h3 ref={f.head} tabIndex={-1}>Notes to hide</h3>
      {f.lost !== '' && <p role="alert" className="bad">{f.lost}</p>}
      {f.reply && hide && items && (
        <>
          <p className="memd-meta">{`from the tidy pass, ${ago(f.reply.draft.createdAt)}. Ticked notes are hidden from recall; you can show them again.`}</p>
          <div role="group" aria-label="Notes to hide" className="memd-picks">
            {items.map((it) => (
              <label key={it.id} className="memd-pick">
                <input type="checkbox" checked={it.pick} disabled={!open} onChange={() => toggle(it.id)} />
                <span className="memp-kind">{it.kind}</span>
                <span className="memp-title">{it.title}</span>
                <span className="memp-where">{it.why}</span>
              </label>
            ))}
          </div>
          <div className="memd-actions">
            <span className="memd-grow" />
            {open && <button type="button" {...unavailable(on)} onClick={() => void approve()}>Hide ticked</button>}
            {open && <button type="button" {...unavailable(on)} onClick={() => void discard()}>Discard</button>}
          </div>
          <p role="status" tabIndex={-1} ref={f.statusEl} className="memd-status">{f.words}</p>
        </>
      )}
    </div>
  );
}

type Listed = { at: number; drafts: Draft[]; tidy?: TidyReport };

/** The Drafts tab (spec 11.3): what is waiting, the tidy pass, Recent changes with Undo, and what was decided. */
export function DraftsTab({ cwd, open, onOpenPlaybook, onDone }: { cwd: string; open?: string; onOpenPlaybook?: (path: string) => void; onDone?: () => void }): JSX.Element {
  const [list, setList] = useState<Listed>();
  const [reload, setReload] = useState(0);
  const [openId, setOpenId] = useState(open);
  const [view, setView] = useState<{ on: boolean; staleDays?: number }>();
  const [changes, setChanges] = useState<LedgerRow[]>();
  const [asking, setAsking] = useState<number>();
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  // Where focus goes when the control that had it is gone: 'open:<id>', 'undo:<seq>', 'changes' or 'list'. Applied once the list has been read again.
  const back = useRef<string | undefined>(undefined);
  const listHead = useRef<HTMLHeadingElement>(null);
  const changesHead = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (open) setOpenId(open); }, [open]);
  useEffect(() => {
    const t = back.current;
    if (!t || openId !== undefined || list?.at !== reload) return;
    const [what, which] = t.split(':');
    const el = what === 'list' ? listHead.current : what === 'changes' ? changesHead.current : document.querySelector<HTMLElement>(`button[data-${what}="${which}"]`);
    (el && el.getClientRects().length > 0 ? el : listHead.current)?.focus();
    back.current = undefined;
  });

  useEffect(() => {
    let live = true;
    get<{ drafts: Draft[]; tidy?: TidyReport }>(`/api/drafts?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (live) { setList({ at: reload, drafts: r.drafts, ...(r.tidy ? { tidy: r.tidy } : {}) }); setWords(''); } }, (e) => { if (live) setWords(say(e)); });
    return () => { live = false; };
  }, [cwd, reload]);
  useEffect(() => {
    let live = true;
    get<{ on: boolean; core?: { staleDays: number } }>('/api/memory').then((v) => { if (live) setView({ on: v.on === true, ...(v.core ? { staleDays: v.core.staleDays } : {}) }); }, () => { if (live) setView({ on: false }); });
    return () => { live = false; };
  }, []);
  const on = view?.on === true;
  useEffect(() => {
    if (!on) { setChanges(undefined); return; }
    let live = true;
    get<{ changes: LedgerRow[] }>(`/api/memory/ledger?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (live) setChanges(r.changes); }, (e) => { if (live) setWords(say(e)); });
    return () => { live = false; };
  }, [on, cwd, reload]);

  const changed = () => { setReload((n) => n + 1); onDone?.(); };
  const waits = (list?.drafts ?? []).filter((d) => d.state === 'open' || d.state === 'applying');
  const decided = (list?.drafts ?? []).filter((d) => d.state === 'approved' || d.state === 'discarded');
  const leave = (how: 'back' | 'discarded') => {
    const id = openId!;
    const next = waits[waits.findIndex((d) => d.id === id) + 1];
    back.current = how === 'back' ? `open:${id}` : next ? `open:${next.id}` : 'list';
    setOpenId(undefined);
    changed();
  };
  const tidyNow = async () => {
    if (busy) return;
    setBusy(true);
    setWords('');
    try { await post('/api/memory/tidy', { cwd }); changed(); } catch (e) { setWords(say(e)); } finally { setBusy(false); }
  };
  const undo = async (row: LedgerRow) => {
    setAsking(undefined);
    try { await post(`/api/memory/ledger/${row.seq}/undo`, { cwd }); back.current = 'changes'; changed(); } catch (e) { back.current = `undo:${row.seq}`; setWords(say(e)); }
  };

  const off = view !== undefined && !view.on ? <p className="memd-off">{OFF}</p> : null;
  if (openId !== undefined) {
    const cur = list?.drafts.find((d) => d.id === openId);
    if (!cur) return list ? <p role="alert" className="bad">No such draft.</p> : <p className="hint">Loading drafts...</p>;
    const p = { cwd, id: openId, on: view === undefined || view.on, onLeave: leave, onChanged: changed };
    const one = cur.body.what === 'workflow' ? <DraftPlaybook key={openId} {...p} {...(onOpenPlaybook ? { onOpenPlaybook } : {})} /> : cur.body.what === 'note' ? <NoteView key={openId} {...p} /> : <HideView key={openId} {...p} />;
    return <>{off}{one}</>;
  }

  const rowOf = (d: Draft) => {
    const when = d.body.what === 'workflow' ? `from ${'chat' in d.body.from ? 'a chat' : 'a run'}, ${ago(d.createdAt)}` : d.body.what === 'note' ? `from ${d.body.agent ?? 'the agent'}, ${ago(d.createdAt)}` : `from the tidy pass, ${ago(d.createdAt)}`;
    return (
      <li key={d.id} className="memd-item">
        <span className="memp-kind">{KIND[d.body.what]}</span>
        <span className="memp-title">{d.title}</span>
        <span className="memd-when">{d.state === 'approved' ? 'saved' : d.state === 'discarded' ? 'discarded' : when}</span>
        <button type="button" data-open={d.id} onClick={() => { setOpenId(d.id); }}>Open</button>
      </li>
    );
  };
  const t = list?.tidy;
  const days = view?.staleDays;
  return (
    <div className="memd">
      {off}
      <h3 ref={listHead} tabIndex={-1}>Waiting for you</h3>
      {list && waits.length === 0 && <p className="hint">Nothing is waiting for you.</p>}
      {waits.length > 0 && <ul aria-label="Waiting for you" className="memd-list">{waits.map(rowOf)}</ul>}
      {words !== '' && <p role="alert" className="bad">{words}</p>}
      <div className="memd-tidy">
        {t && <p>{tidyLine(t, days)}</p>}
        {on && <button type="button" aria-busy={busy} onClick={() => void tidyNow()}>Tidy now</button>}
      </div>
      {on && (
        <>
          <h3 ref={changesHead} tabIndex={-1}>Recent changes</h3>
          {changes && changes.length === 0 && <p className="hint">{CHANGES_EMPTY}</p>}
          {changes && changes.length > 0 && (
            <ul aria-label="Recent changes" className="memd-list memd-changes">
              {GROUPS.filter((g) => changes.some((c) => GROUP[c.by] === g)).map((g, _, all) => (
                <Fragment key={g}>
                  {all.length > 1 && <li role="presentation" className="memd-subhead">{g}</li>}
                  {changes.filter((c) => GROUP[c.by] === g).map((c) => (
                <li key={c.seq} className="memd-item">
                  <span className="memd-when">{clock(c.at)}</span>
                  <span className="memp-kind">{OP[c.op]}</span>
                  <span className="memp-title">{`"${c.title}"`}</span>
                  <span className="memd-when">{`by ${BY[c.by]}`}</span>
                  {c.undone ? <span className="memp-tag">undone</span>
                    : asking === c.seq ? (
                      <div role="group" aria-label="Undo this change" className="memd-ask">
                        <p>{ASK}</p>
                        <button type="button" onClick={() => void undo(c)}>Put back</button>
                        <button type="button" autoFocus onClick={() => { back.current = `undo:${c.seq}`; setAsking(undefined); }}>Cancel</button>
                      </div>
                    ) : <button type="button" data-undo={c.seq} onClick={() => (c.op === 'edit' ? setAsking(c.seq) : void undo(c))}>Undo</button>}
                </li>
                  ))}
                </Fragment>
              ))}
            </ul>
          )}
        </>
      )}
      {decided.length > 0 && (
        <details className="memd-decided">
          <summary>{`Decided ${decided.length}`}</summary>
          <ul aria-label="Decided" className="memd-list">{decided.map(rowOf)}</ul>
        </details>
      )}
    </div>
  );
}
