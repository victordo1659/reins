import { useState, type ReactNode } from 'react';
import { Card, Empty, Page, PageHeader, PageSection, type PageTabs } from './parts.js';
import { answerJob, backgroundLog, runningState, sendCard, stopAll, stopBackground, takeBack } from './api.js';
import { say } from './appEvents.js';
import { useRowMenu, type MenuItem } from './ContextMenu.js';
import { LABEL, runningRows, type Act, type Row, type RunningBody } from './runningRows.js';
import { RunRow, usePoll, type Log } from './RunRow.js';

const POLL_MS = 2000;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (e: unknown) => say(words(e));
let last: RunningBody | undefined;   // the last known rows, so the page does not come back empty

/** Running: what is working now. Polls `/api/running` while mounted and the window is visible. `known` is the chat ids the app has. */
export function RunningPage({ onOpen, onAgents, known, tabs, start }: { onOpen: (id: string) => void; onAgents: (runId: string) => void; known: Set<string>; tabs: PageTabs; start?: ReactNode }) {
  const [body, setBody] = useState(last);
  const [error, setError] = useState('');
  const [log, setLog] = useState<Log | undefined>();
  const menu = useRowMenu();

  const read = usePoll((alive) => {
    runningState().then((b) => { last = b; if (alive()) { setBody(b); setError(''); } }, (e) => { if (alive()) setError(words(e)); });
  }, POLL_MS);
  const act = (p: Promise<unknown>) => { p.then(read, fail); };

  const run = (r: Row, a: Act): MenuItem => {
    const go = {
      open: () => { if (r.chat && known.has(r.chat)) onOpen(r.chat); else say('That chat was deleted.'); },
      agents: () => onAgents(r.id!),
      takeBack: () => act(takeBack(r.id!)),
      log: () => { backgroundLog(r.id!).then((l) => setLog({ key: r.key, text: l.text, ...(l.cut ? { cut: true } : {}) }), fail); },
      stop: () => act(r.kind === 'background' ? stopBackground(r.id!) : sendCard(r.chat!, 'stop')),
      stopAll: () => act(stopAll(r.id!)),
    };
    return a === 'stopAll'
      ? { label: LABEL[a], danger: true, confirm: { words: `Stop every task of "${r.title}"?`, yes: 'Stop all', go: go.stopAll } }
      : { label: LABEL[a], ...(a === 'stop' ? { danger: true } : {}), go: go[a] };
  };

  const rowView = (r: Row) => {
    const items = r.menu.map((a) => run(r, a));
    return (
      <RunRow key={r.key} id={r.key} title={r.title} words={r.words} tone="run" meta={r.detail ? [...r.meta, r.detail] : r.meta} log={log} onCloseLog={() => setLog(undefined)}
        onMenu={items.length ? (e) => menu.open(e, items) : undefined}
        actions={items.length > 0 ? <button type="button" aria-label={`Actions for ${r.title}`} onClick={(e) => menu.open(e, items)}>Actions</button> : undefined}>
        {r.ask && (
          <div className="runp-ask">
            <span>{r.ask.words}</span>
            <button type="button" onClick={() => act(answerJob(r.ask!.id, 'start'))}>Start now</button>
            <button type="button" onClick={() => act(answerJob(r.ask!.id, 'wait'))}>Wait</button>
          </div>
        )}
      </RunRow>
    );
  };

  const rows = body && runningRows(body).now;
  return (
    <Page label="Running" wide>
      <PageHeader title="Running" line="What is working now." actions={start} tabs={tabs} />
      {error && <p className="runp-error" role="alert">{error}</p>}
      <PageSection title="Now" count={rows?.length}>
        {!rows ? <Card><p>Loading</p></Card> : rows.length ? <Card list>{rows.map(rowView)}</Card> : <Empty words="Nothing is running." />}
      </PageSection>
      {menu.node}
    </Page>
  );
}
