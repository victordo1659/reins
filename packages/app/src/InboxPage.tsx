// W53: what needs you, and what finished while you were away.
import { Face } from './Face.js';
import { useEffect, useState, type ReactNode } from 'react';
import { stateOf } from './agents.js';
import { answerJob, answerQuestion, ApiError, backgroundLog, get, runningState } from './api.js';
import { say } from './appEvents.js';
import { inboxRows, type Done } from './inboxRows.js';
import { Card, Empty, ListRow, Page, PageHeader, PageSection } from './parts.js';
import { quickFor } from './questions.js';
import { RunRow, usePoll, type Log } from './RunRow.js';
import type { RunningBody } from './runningRows.js';
import { act, type CronList } from './SchedulePage.js';
import { folderName, openQuestions, title, type State } from './state.js';

const POLL_MS = 5000;
/** When the page was last closed; rows that ended after it get a dot. The server keeps no read state. */
const SEEN = 'reins:inbox-seen';
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (e: unknown) => say(words(e));
// the last known rows, so the page does not come back empty
let lastRunning: RunningBody | undefined;
let lastCron: CronList | undefined;

export function InboxPage({ st, onOpen, onSchedule, parked }: {
  st: State; onOpen: (chatId: string) => void; onSchedule: () => void; parked: ReactNode;
}) {
  const [busy, setBusy] = useState<string>();
  const [running, setRunning] = useState(lastRunning);
  const [cron, setCron] = useState(lastCron);
  const [errors, setErrors] = useState<{ running?: string; cron?: string }>({});
  const [log, setLog] = useState<Log | undefined>();
  const [seen] = useState(() => Number(localStorage.getItem(SEEN)) || 0);
  useEffect(() => {
    const close = () => localStorage.setItem(SEEN, String(Date.now()));
    window.addEventListener('pagehide', close);
    return () => { window.removeEventListener('pagehide', close); close(); };
  }, []);

  const read = usePoll((alive) => {
    runningState().then(
      (b) => { lastRunning = b; if (alive()) { setRunning(b); setErrors((e) => ({ ...e, running: undefined })); } },
      (e) => { if (alive()) setErrors((x) => ({ ...x, running: words(e) })); });
    const jobs = (list: CronList) => { lastCron = list; if (alive()) { setCron(list); setErrors((e) => ({ ...e, cron: undefined })); } };
    get<CronList>('/api/cron').then(jobs, (e) => {
      // the scheduler is off: there are no runs, and that is not an error
      if (e instanceof ApiError && e.status === 404) jobs({ jobs: [], tray: false, autoApprove: false });
      else if (alive()) setErrors((x) => ({ ...x, cron: words(e) }));
    });
  }, POLL_MS);

  const waiting = Object.values(st.sessions).filter((s) => !s.archived && stateOf(s) === 'need').sort((a, b) => b.lastTs - a.lastTs);
  const ask = running?.queue.ask;
  const queued = ask && running.queue.waiting.find((q) => q.id === ask.id);
  const needs = waiting.length + (ask ? 1 : 0);
  const answer = (chat: string, q: string, a: string) => { setBusy(chat); answerQuestion(chat, q, a).catch(fail).finally(() => setBusy(undefined)); };
  const rows = running && cron ? inboxRows(running.background, cron.jobs, Date.now()) : undefined;
  const error = errors.running ?? errors.cron;

  const doneRow = (r: Done) => (
    <RunRow key={r.key} id={r.key} title={r.title} words={r.words} tone={r.failed ? 'bad' : undefined} why={r.why} meta={r.meta} log={log} onCloseLog={() => setLog(undefined)}
      lead={<Face id={r.chat ?? r.title} {...(r.at > seen ? { dot: 'runp-new', label: 'New' } : {})} />}
      onOpen={r.chat && st.sessions[r.chat] ? () => onOpen(r.chat!) : undefined}
      actions={<>
        {r.job && <button type="button" onClick={() => { act(r.job!, 'run').then(() => { say('Started.', { calm: true }); read(); }, fail); }}>Run again</button>}
        {r.log && <button type="button" onClick={() => { backgroundLog(r.log!).then((l) => setLog({ key: r.key, text: l.text, ...(l.cut ? { cut: true } : {}) }), fail); }}>Open log</button>}
      </>} />
  );

  return (
    <Page label="Inbox" wide>
      <PageHeader title="Inbox" line="What needs you, and what finished while you were away." />
      {error && <p className="runp-error" role="alert">{error}</p>}
      {parked}
      <PageSection title="Needs you" count={needs || undefined}>
        {needs === 0 ? <Empty words="Nothing needs you." /> : (
          <Card list>
            {waiting.map((s) => {
              const q = openQuestions(s)[0]?.data as { id: string; kind: string; plain?: string; prompt?: string } | undefined;
              return (
                <ListRow key={s.id} id={s.id} lead={<Face id={s.id} />} label={title(s)} line={q?.plain ?? q?.prompt} end={folderName(s.cwd)} onOpen={() => onOpen(s.id)}
                  actions={q && quickFor(q.kind).map((a, i) => <button key={a.label} type="button" className={i === 0 ? 'primary' : undefined} disabled={busy === s.id} onClick={() => answer(s.id, q.id, a.build('')!)}>{a.label}</button>)} />
              );
            })}
            {ask && (
              <ListRow key="queue" label={queued?.name ?? 'A queued job'} line={ask.words}
                actions={<>
                  <button type="button" className="primary" onClick={() => { answerJob(ask.id, 'start').then(read, fail); }}>Start now</button>
                  <button type="button" onClick={() => { answerJob(ask.id, 'wait').then(read, fail); }}>Wait</button>
                </>} />
            )}
          </Card>
        )}
      </PageSection>
      <PageSection title="Finished" count={rows?.length || undefined}>
        {!rows ? <Card><p>Loading</p></Card> : rows.length ? <Card list>{rows.map(doneRow)}</Card>
          : <Empty words="No finished runs yet. A scheduled job puts its result here." action={{ label: 'New job', onGo: onSchedule }} />}
      </PageSection>
    </Page>
  );
}
