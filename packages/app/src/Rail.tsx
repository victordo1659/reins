import { useState, type ReactNode } from 'react';
import { Icon } from './icons.js';
import { showText } from '../../core/src/display.js';
import { PHASE_BADGE, countWords, groupControls, groupedIds, mergeWords, parallelGroups, type ParallelView } from './parallel.js';
import { railGroups, title, type Sess, type State } from './state.js';

const ago = (ts: number) => {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};

function RenameForm({ s, onRename, onDone }: { s: Sess; onRename: (t: string) => void; onDone: () => void }) {
  const [draft, setDraft] = useState(title(s));
  return (
    <form className="rename" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onRename(draft.trim()); onDone(); }}>
      <input aria-label="Session title" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={onDone} onKeyDown={(e) => e.key === 'Escape' && onDone()} />
    </form>
  );
}

function Item({ s, selected, badge, renaming, onSelect, onRename, onRenaming }: { s: Sess; selected: boolean; badge: boolean; renaming: boolean; onSelect: () => void; onRename: (t: string) => void; onRenaming: (on: boolean) => void }) {
  return (
    <li className={s.status === 'closed' || s.missing ? 'dim' : ''} title={s.missing}>
      {renaming ? <RenameForm s={s} onRename={onRename} onDone={() => onRenaming(false)} /> : (
        <button className="item" aria-current={selected ? 'true' : undefined} onClick={onSelect} onDoubleClick={() => onRenaming(true)}>
          <span className={`dot ${s.status}`} title={s.status} role="img" aria-label={s.status} />
          <span className="ititle">{title(s)}</span>
          {badge && <span className="badge">{s.open.length || 1}</span>}
          <span className="ago">{ago(s.lastTs)}</span>
        </button>
      )}
    </li>
  );
}
const usd = (n: number) => `$${n.toFixed(2)}`;

export function Rail({ state, selected, onSelect, onNew, onPlus, onRename, renaming = null, onRenaming = () => {}, pathBox, parallelStart, parallel = [], onStopAll = () => {}, onResumeAll = () => {}, onCap = () => {}, onMerge = () => {}, onClean = () => {} }: {
  state: State; selected: string | null; onSelect: (id: string) => void; onNew: () => void; onPlus: (cwd: string) => void;
  onRename: (id: string, title: string) => void; renaming?: string | null; onRenaming?: (id: string | null) => void; pathBox: ReactNode;
  parallel?: ParallelView[]; onStopAll?: (id: string) => void; onResumeAll?: (id: string) => void; onCap?: (id: string, usd: number | null) => void;
  parallelStart?: ReactNode; onMerge?: (id: string) => void; onClean?: (id: string) => void;
}) {
  const { waiting, groups } = railGroups(state, groupedIds(parallel));
  const item = (s: Sess) => <Item key={s.id} s={s} selected={s.id === selected} badge={s.status === 'waiting'} renaming={renaming === s.id} onSelect={() => onSelect(s.id)} onRename={(t) => onRename(s.id, t)} onRenaming={(on) => onRenaming(on ? s.id : null)} />;
  return (
    <nav className="rail" aria-label="Sessions">
      <div className="sidehead"><b>Sessions</b><span className="grow" /><button className="ibtn" aria-label="New session" title="New session (Ctrl+O)" onClick={onNew}><Icon name="plus" /></button></div>
      {pathBox}
      {parallelStart}
      {waiting.length === 0 && groups.length === 0 && parallel.length === 0 && <p className="hint">No sessions yet. New session, or Ctrl+O</p>}
      {waiting.length > 0 && <ul className="waiting" aria-label="Waiting for you">{waiting.map(item)}</ul>}
      {parallelGroups(state, parallel).map((g) => {
        const c = groupControls(g.run, g.sessions, g.counts, g.over);
        const counts = countWords(g.counts);
        return (
          <section key={g.run.id} className="group parallel">
            <header title={g.run.title}><span>{g.run.title}</span>{g.run.job && g.run.phase && <span className={`sstate ${PHASE_BADGE[g.run.phase]}`} role="img" aria-label={g.run.phase}>{g.run.phase}</span>}</header>
            {g.run.approve === 'fence' && <p className="approve">auto-approve: fence</p>}
            {g.run.job && g.run.job.words !== '' && <pre className="words">{showText(g.run.job.words, { lines: true })}</pre>}
            {counts !== '' && <p className="counts">{counts}</p>}
            <p className={g.over ? 'cost over' : 'cost'}>{`${g.costUnknown ? 'at least ' : ''}${usd(g.cost)}${g.cap !== undefined ? ` of ${usd(g.cap)}` : ''}`}</p>
            {Object.values(c).some(Boolean) && (
              <div className="actions">
                {c.stop && <button onClick={() => { if (window.confirm(`Stop all ${g.sessions.length} tasks? Their worktrees are kept.`)) onStopAll(g.run.id); }}>Stop all</button>}
                {c.resume && <button onClick={() => onResumeAll(g.run.id)}>Resume all</button>}
                {c.merge && <button onClick={() => { if (window.confirm(mergeWords(g.run, g.sessions))) onMerge(g.run.id); }}>Merge</button>}
                {c.clean && <button onClick={() => { if (window.confirm('Close the tasks and remove their worktrees and branches? Ignored files are deleted with them, except what reports names. A task not merged stays on disk.')) onClean(g.run.id); }}>Clean</button>}
                {c.cap && (
                  <label>Cap USD
                    <input type="number" min="0" step="any" aria-label="Cap in USD" defaultValue={g.cap ?? ''} placeholder="no cap"
                      onBlur={(e) => { const v = e.target.value.trim(); const n = Number(v); if (v === '' ? g.cap !== undefined : n > 0 && n !== g.cap) onCap(g.run.id, v === '' ? null : n); }} />
                  </label>
                )}
              </div>
            )}
            {g.counts.waiting > 0 && <p className="why">Answer the card, or press Stop all.</p>}
            <ul>{g.sessions.map(item)}</ul>
          </section>
        );
      })}
      {groups.map((g) => (
        <section key={g.cwd} className="group">
          <header title={g.cwd}><span>{g.name}</span><button className="plus" aria-label={`New session in ${g.name}`} onClick={() => onPlus(g.cwd)}>+</button></header>
          <ul>{g.sessions.map(item)}</ul>
        </section>
      ))}

    </nav>
  );
}
