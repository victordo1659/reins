import { useEffect, useState, type ReactNode } from 'react';
import { showText } from '../../core/src/display.js';
import type { ParallelTiming } from '../../server/src/timings.js';
import { get } from './api.js';
import { clock } from './liveLog.js';
import { MONEY_WORDS, moneyFrom } from './money.js';
import { PHASE_BADGE, canRerun, countWords, rerunTask, groupControls, mergeWords, parallelGroups, waveLines, type ParallelView } from './parallel.js';
import type { Sess, State } from './state.js';
import { brief } from './unknown.js';

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Wall time against the work in it, and the wait for free slots. The route spans sessions, so it is fetched again when any task's rows move (`seen`). */
export const timeWords = (t: ParallelTiming): string =>
  [`${clock(t.wallMs)} wall`, `${clock(t.workMs)} of work`, t.queuedMs > 0 ? `waited ${Math.round(t.queuedMs / 1000)} s for a free slot` : ''].filter(Boolean).join(', ');

function GroupTime({ id, seen }: { id: string; seen: number }) {
  const [t, setT] = useState<ParallelTiming>();
  useEffect(() => {
    let live = true;
    get<ParallelTiming>(`/api/parallel/${encodeURIComponent(id)}/timings`).then((r) => { if (live) setT(r); }, () => {});
    return () => { live = false; };
  }, [id, seen]);
  return t && t.started !== undefined ? <p className="counts" title="Wall time and the work in it">{timeWords(t)}</p> : null;
}

/** What a task row says of its model: `[plan: ]<model>, high (why: hard core parser)`. Empty when the task has none of them. */
export const taskNote = (t: { role?: string; model?: string; effort?: string; why?: string }): string => {
  const on = [t.model, t.effort].filter(Boolean).join(', ');
  const head = t.role ? (on ? `${t.role}: ${on}` : t.role) : on;
  return head && t.why ? `${head} (why: ${t.why})` : head;
};

function RerunButton({ runId, name }: { runId: string; name: string }) {
  const [why, setWhy] = useState('');
  return (
    <>
      {' '}<button aria-label={`Run ${name} again`} onClick={() => { void rerunTask(runId, name).then(setWhy); }}>Run again</button>
      {why !== '' && <span className="ferr" role="alert"> {why}</span>}
    </>
  );
}

/** An empty box is no cap; an amount that cannot be read changes nothing and says so. */
function CapBox({ cap, onCap }: { cap?: number; onCap: (usd: number | null) => void }) {
  const [bad, setBad] = useState(false);
  return (
    <>
      <label>Cap USD
        <input type="text" inputMode="decimal" aria-label="Cap in USD" defaultValue={cap ?? ''} placeholder="no cap"
          onBlur={(e) => {
            const empty = e.target.value.trim() === '';
            const n = moneyFrom(e.target.value);
            setBad(!empty && !n);
            if (empty ? cap !== undefined : n && n !== cap) onCap(n || null);
          }} />
      </label>
      {bad && <span className="ferr" role="alert"> {MONEY_WORDS}</span>}
    </>
  );
}

/** The panel of a parallel run, above its tasks on the Agents board: its counts, cost, group controls and cap. `item` (optional) lists the tasks' sessions under it. */
export function ParallelGroup({ state, parallel, item, onStopAll, onResumeAll, onCap, onMerge, onClean }: {
  state: State; parallel: ParallelView[]; item?: (s: Sess) => ReactNode;
  onStopAll: (id: string) => void; onResumeAll: (id: string) => void; onCap: (id: string, usd: number | null) => void; onMerge: (id: string) => void; onClean: (id: string) => void;
}) {
  return (
    <>
      {parallelGroups(state, parallel).map((g) => {
        const c = groupControls(g.run, g.sessions, g.counts, g.over);
        const counts = countWords(g.counts);
        return (
          <section key={g.run.id} className="group parallel">
            <header title={g.run.title}><span>{g.run.title}</span>{g.run.job && g.run.phase && <span className={`sstate ${PHASE_BADGE[g.run.phase]}`} role="img" aria-label={g.run.phase}>{g.run.phase}</span>}</header>
            {g.run.approve === 'fence' && <p className="approve">Approves edits inside the folder</p>}
            {g.run.job && g.run.job.words !== '' && <pre className="words">{showText(g.run.job.words, { lines: true })}</pre>}
            {counts !== '' && <p className="counts">{counts}</p>}
            <GroupTime id={g.run.id} seen={g.sessions.reduce((n, s) => n + s.lastSeq, 0)} />
            {waveLines(g.run).map((l, i) => {
              const name = g.run.job!.tasks[i]!.name;
              const note = taskNote(g.run.job!.tasks[i]!);
              return <p key={l} className="counts">{showText(l)}{note && <span className="trole"> {showText(note)}</span>}{canRerun(g.run, name, g.sessions) && <RerunButton runId={g.run.id} name={name} />}</p>;
            })}
            <p className={g.over ? 'cost over' : 'cost'}>{`${g.costUnknown ? 'at least ' : ''}${brief(g.cost)}${g.cap !== undefined ? ` of ${usd(g.cap)}` : ''}`}</p>
            {Object.values(c).some(Boolean) && (
              <div className="actions">
                {c.stop && <button onClick={() => { if (window.confirm(`Stop all ${g.sessions.length} tasks? Their worktrees are kept.`)) onStopAll(g.run.id); }}>Stop all</button>}
                {c.resume && <button onClick={() => onResumeAll(g.run.id)}>Resume all</button>}
                {c.merge && <button onClick={() => { if (window.confirm(mergeWords(g.run, g.sessions))) onMerge(g.run.id); }}>Merge</button>}
                {c.clean && <button onClick={() => { if (window.confirm('Close the tasks and remove their worktrees and branches? Ignored files are deleted with them, except what reports names. A task not merged stays on disk.')) onClean(g.run.id); }}>Clean</button>}
                {c.cap && (
                  <CapBox cap={g.cap} onCap={(usd) => onCap(g.run.id, usd)} />
                )}
              </div>
            )}
            {g.counts.waiting > 0 && <p className="why">Answer the question, or press Stop all.</p>}
            {item && <ul>{g.sessions.map(item)}</ul>}
          </section>
        );
      })}
    </>
  );
}
