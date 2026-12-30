// One scheduled job: what it does, its settings and its past runs (W53 T2).
import type { ReactNode } from 'react';
import { Card, Facts, ListRow, PageHeader, PageSection } from './parts.js';
import { whenWords } from './elapsed.js';
import { spentWords } from './unknown.js';
import { plural } from './feedGroups.js';
import { approvalLabel, MissedChoice, scheduleWords, statusWords, took, toneOf, lastWords, type CronJob, type CronRun } from './SchedulePage.js';

type Delivery = { id: string; label: string };

/** Where a job sends its result: an entry is `<id>` or `<id>:<target>`. */
const sendsTo = (deliver: string[], known: Delivery[]): string =>
  deliver.map((e) => {
    const [id = '', ...rest] = e.split(':');
    const label = known.find((d) => d.id === id)?.label ?? (id === 'discord' ? 'Discord' : id);
    return rest.length ? `${label} (${rest.join(':')})` : label;
  }).join(', ') || 'Nowhere';

export function jobFacts(j: CronJob, deliveries: Delivery[], onMissed: (catchUp: boolean) => void): Array<[string, ReactNode]> {
  return [
    ['Repeats', scheduleWords(j.schedule, j.nextAt)],
    ['Last ran', j.last ? `${whenWords(j.last.at, Date.now())}, ${lastWords(j)}` : lastWords(j)],
    ['Next run', j.ended ? 'ended' : j.paused ? 'paused' : whenWords(j.nextAt, Date.now())],
    ['Send results to', sendsTo(j.deliver ?? [], deliveries)],
    ['Folder', j.cwd],
    ...(j.script !== undefined ? [['Stopped after', plural(j.maxMinutes ?? 10, 'minute')]] : [
      ['Model and reasoning', [j.model ?? 'Chat default', j.effort].filter(Boolean).join(', ')],
      ['Approvals', approvalLabel(j)],
      ['Most to spend', j.capUsd !== undefined ? `$${j.capUsd.toFixed(2)} per run` : 'No limit'],
    ]) as Array<[string, ReactNode]>,
    ['If missed', <MissedChoice j={j} onPick={onMissed} />],
  ];
}

/** The past runs, newest first. A run that goes can be watched; a finished one opens; a deleted chat says so. */
export function RunHistory({ runs, onOpen }: { runs: CronRun[]; onOpen: (id: string) => void }) {
  return (
    <PageSection title="Run history" count={runs.length}>
      {runs.length === 0 ? <p className="hint">This job has not run yet.</p> : (
        <Card list label="Runs">
          {[...runs].reverse().map((r) => (
            <ListRow key={r.at} label={whenWords(r.at, Date.now())} line={[r.why, r.said].filter(Boolean).join(' ') || undefined} tone={toneOf(r.status)}
              end={[statusWords(r), took(r), r.costUsd !== undefined ? spentWords(r.costUsd) : ''].filter(Boolean).join(', ')}
              actions={r.sessionId ? (r.gone ? <span className="hint">chat deleted</span>
                : <button type="button" onClick={() => onOpen(r.sessionId!)}>{r.status === 'running' ? 'Watch' : 'Open the chat'}</button>) : undefined} />
          ))}
        </Card>
      )}
    </PageSection>
  );
}

export function ScheduleJob({ j, deliveries, notes, onBack, onAct, onEdit, onRemove, onMissed, onOpen }: {
  j: CronJob; deliveries: Delivery[];
  /** What the page has to say: an error, "Saved.", "Started.". */
  notes: ReactNode;
  onBack: () => void; onAct: (what: 'run' | 'pause' | 'resume' | 'allow') => void; onEdit: () => void; onRemove: () => void;
  onMissed: (catchUp: boolean) => void; onOpen: (id: string) => void;
}) {
  return (
    <>
      <PageHeader title={j.name} back={{ label: 'Schedule', onBack }} actions={<>
        {j.changed && <button type="button" onClick={() => onAct('allow')}>Allow</button>}
        <button type="button" className="primary" onClick={() => onAct('run')}>Run now</button>
        {!j.ended && <button type="button" onClick={() => onAct(j.paused ? 'resume' : 'pause')}>{j.paused ? 'Resume' : 'Pause'}</button>}
        <button type="button" onClick={onEdit}>Edit</button>
        <button type="button" onClick={onRemove}>Remove</button>
      </>} />
      {notes}
      <div className="schp-detail">
        <PageSection title={j.script !== undefined ? 'Script' : j.playbook ? 'Playbook' : 'Instruction'}>
          <Card><p className="schp-prompt">{j.script ?? j.playbook ?? j.prompt}</p></Card>
        </PageSection>
        <Facts items={jobFacts(j, deliveries, onMissed)} />
      </div>
      <RunHistory runs={j.runs} onOpen={onOpen} />
    </>
  );
}
