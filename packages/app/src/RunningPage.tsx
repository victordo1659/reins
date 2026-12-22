import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHeader, type PageTabs } from './parts.js';
import './running.css';
import { answerJob, backgroundLog, runningState, sendCard, stopAll, stopBackground, takeBack } from './api.js';
import { say } from './appEvents.js';
import { useRowMenu, type MenuItem } from './ContextMenu.js';
import { LABEL, runningRows, type Act, type Row, type RunningBody } from './runningRows.js';

const POLL_MS = 2000;
const fail = (e: unknown) => say(e instanceof Error ? e.message : String(e));

/** Running: what is working now and what has finished. Polls `/api/running` while mounted and the window is visible. `known` is the chat ids the app has. */
export function RunningPage({ onOpen, onAgents, known, tabs, start }: { onOpen: (id: string) => void; onAgents: (runId: string) => void; known: Set<string>; tabs: PageTabs; start?: ReactNode }) {
  const [body, setBody] = useState<RunningBody | undefined>();
  const [log, setLog] = useState<{ key: string; text: string; cut?: boolean } | undefined>();
  const menu = useRowMenu();
  const live = useRef(true);

  const read = () => { if (document.visibilityState === 'visible') runningState().then((b) => { if (live.current) setBody(b); }, fail); };
  useEffect(() => {
    live.current = true;
    read();
    const t = setInterval(read, POLL_MS);
    document.addEventListener('visibilitychange', read);
    return () => { live.current = false; clearInterval(t); document.removeEventListener('visibilitychange', read); };
  }, []);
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
      <li key={r.key} className="schp-job runp-row" onContextMenu={items.length ? (e) => menu.open(e, items) : undefined}>
        <div className="schp-main">
          <b>{r.title}</b>
          <span className="schp-last running">{r.words}</span>
          {r.meta.map((m, i) => <span key={i} className="schp-when">{m}</span>)}
          {items.length > 0 && <button aria-label={`Actions for ${r.title}`} onClick={(e) => menu.open(e, items)}>Actions</button>}
        </div>
        {r.detail && <p className="schp-why">{r.detail}</p>}
        {r.ask && (
          <div className="schp-btns">
            <span>{r.ask.words}</span>
            <button onClick={() => act(answerJob(r.ask!.id, 'start'))}>Start now</button>
            <button onClick={() => act(answerJob(r.ask!.id, 'wait'))}>Wait</button>
          </div>
        )}
        {log?.key === r.key && (
          <div className="runp-log">
            {log.cut && <p className="schp-why">Showing the end of the log.</p>}
            <pre aria-label={`Log of ${r.title}`}>{log.text || 'The log is empty.'}</pre>
            <button onClick={() => setLog(undefined)}>Close log</button>
          </div>
        )}
      </li>
    );
  };

  const rows = body && runningRows(body);
  return (
    <main className="chat schp" aria-label="Running">
      <PageHeader title="Running" line="What is working now, and what has finished." actions={start} tabs={tabs} />
      <h3>Now</h3>
      {!rows ? <p className="hint">Loading…</p> : rows.now.length ? <ul className="schp-jobs">{rows.now.map(rowView)}</ul> : <p className="hint">Nothing is running.</p>}
      {rows && rows.finished.length > 0 && <><h3>Finished</h3><ul className="schp-jobs">{rows.finished.map(rowView)}</ul></>}
      {menu.node}
    </main>
  );
}
