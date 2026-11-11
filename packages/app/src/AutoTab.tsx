import { useEffect, useState, type ReactNode } from 'react';
import type { AutoToday, LedgerRow } from '@reins/server/growth-types.js';
import type { MemoryItem } from '@reins/server/mods/types.js';
import { get, post, put } from './api.js';
import { clock } from './rows/point.js';
import './memory-auto.css';

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));
const KEPT = 'Reins keeps rules and facts you type, and a small note for each job that changes files.';
const OFF = 'Remembering automatically is off. Turn it on in Settings.';
const BY_ITSELF = 'Notes the memory program saved by itself from your chats. Reins sends them like any note. Hide archives one.';
const UNDO_TITLE = 'Hides it. The text stays stored, archived, and is no longer sent.';

/** The line over both lists: what is kept, today's checks and spend, or why it is quiet. */
export function topLine(today: AutoToday, on: boolean): string {
  if (!on) return OFF;
  if (today.pausedUntil !== undefined) return `${KEPT} Paused until ${clock(today.pausedUntil)} after a failed check.`;
  return `${KEPT} Today: ${today.calls} ${today.calls === 1 ? 'check' : 'checks'}, $${today.usd.toFixed(4)} of $${today.usdCap.toFixed(2)}.`;
}

/** One kept item in words: its kind, its text and where it came from. */
export function changeLine(r: LedgerRow): string {
  const kind = r.what === 'told' ? 'Note' : r.what === 'job' ? 'Job note' : 'Preference';
  return `${kind}: "${r.title}", from ${r.what === 'job' ? 'the job' : 'your message'} at ${clock(r.at)}`;
}

export interface AutoData { changes: LedgerRow[]; today: AutoToday; on: boolean }

function Change({ r, replaced, cwd, onOpenNote, onChanged }: { r: LedgerRow; replaced?: string; cwd: string; onOpenNote: (id: string) => void; onChanged: () => void }) {
  const [words, setWords] = useState('');
  const [edit, setEdit] = useState<string>();
  const run = (p: Promise<unknown>) => p.then(() => { setWords(''); setEdit(undefined); onChanged(); }, (e: unknown) => setWords(say(e)));
  const pref = r.what !== 'told' && r.what !== 'job';
  return (
    <li className="auto-change">
      <span>{changeLine(r)}</span>
      {replaced !== undefined && <span className="auto-was">{` replaces "${replaced}"`}</span>}
      {r.undone !== undefined && <span className="memp-tag">Hidden</span>}
      {r.undone === undefined && <button type="button" title={UNDO_TITLE} onClick={() => void run(post(`/api/memory/ledger/${r.seq}/undo`, { cwd }))}>Undo</button>}
      {r.undone === undefined && pref && edit === undefined && <button type="button" onClick={() => setEdit(r.title)}>Edit</button>}
      {!pref && <button type="button" onClick={() => onOpenNote(r.id)}>Open in Notes</button>}
      {edit !== undefined && (
        <form className="auto-edit" onSubmit={(e) => { e.preventDefault(); if (edit.trim() !== '') void run(put(`/api/memory/preferences/${r.id}`, { cwd, text: edit })); }}>
          <input aria-label="Edit preference" maxLength={300} autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} />
          <button type="submit">Save</button>
          <button type="button" onClick={() => setEdit(undefined)}>Cancel</button>
        </form>
      )}
      {words !== '' && <span role="alert" className="bad">{words}</span>}
    </li>
  );
}

function Item({ it, cwd, onChanged }: { it: MemoryItem; cwd: string; onChanged: () => void }) {
  const [words, setWords] = useState('');
  const hide = () => post(`/api/memory/items/${encodeURIComponent(it.id)}/hide`, { cwd, hidden: true }).then(() => { setWords(''); onChanged(); }, (e: unknown) => setWords(say(e)));
  return (
    <li className="auto-change">
      <span className="memp-kind">{it.kind}</span>
      <span>{it.title}</span>
      <button type="button" onClick={() => void hide()}>Hide</button>
      {words !== '' && <span role="alert" className="bad">{words}</span>}
    </li>
  );
}

/** Both lists, drawn from what was read. No effects: AutoTab reads and passes it in. */
export function AutoView({ cwd, data, items, onOpenNote, onChanged }: { cwd: string; data?: AutoData; items: MemoryItem[]; onOpenNote: (id: string) => void; onChanged: () => void }): ReactNode {
  const changes = (data?.changes ?? []).filter((c) => c.op === 'write');
  const titleOf = (id: string | undefined) => (id === undefined ? undefined : (data?.changes ?? []).find((c) => c.id === id)?.title);
  return (
    <div className="auto-tab">
      {data && <p className="hint">{topLine(data.today, data.on)}</p>}
      <h3>Kept by Reins</h3>
      {data && changes.length === 0 && <p className="hint">Nothing kept automatically yet.</p>}
      <ul aria-label="Kept by Reins" className="auto-list">
        {changes.map((r) => <Change key={r.seq} r={r} replaced={titleOf(r.replaced)} cwd={cwd} onOpenNote={onOpenNote} onChanged={onChanged} />)}
      </ul>
      <h3>Kept by the memory itself</h3>
      <p className="hint">{BY_ITSELF}</p>
      <ul aria-label="Kept by the memory itself" className="auto-list">
        {items.map((it) => <Item key={it.id} it={it} cwd={cwd} onChanged={onChanged} />)}
      </ul>
    </div>
  );
}

/** Memory > Added automatically (spec 7.2). */
export function AutoTab({ cwd, onOpenNote }: { cwd: string; onOpenNote: (id: string) => void }): ReactNode {
  const [data, setData] = useState<AutoData>();
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [tick, setTick] = useState(0);
  const [words, setWords] = useState('');
  useEffect(() => {
    let live = true;
    const q = encodeURIComponent(cwd);
    get<AutoData>(`/api/memory/auto?cwd=${q}`).then((r) => { if (live) { setData(r); setWords(''); } }, (e: unknown) => { if (live) setWords(say(e)); });
    get<{ items: MemoryItem[] }>(`/api/memory/items?cwd=${q}&by=memory&limit=25`).then((r) => { if (live) setItems(r.items); }, () => { if (live) setItems([]); });
    return () => { live = false; };
  }, [cwd, tick]);
  return (
    <>
      {words !== '' && <p role="alert" className="bad">{words}</p>}
      <AutoView cwd={cwd} {...(data ? { data } : {})} items={items} onOpenNote={onOpenNote} onChanged={() => setTick((n) => n + 1)} />
    </>
  );
}
