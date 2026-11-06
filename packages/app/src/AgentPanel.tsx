import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import { answerQuestion, post } from './api.js';
import { panelOf, type AgentRow } from './agents.js';
import { ChangeFiles, ChangesHead, useChanges } from './ChangesView.js';
import { Icon } from './icons.js';
import { QuestionCard } from './QuestionCard.js';
import { openQuestions, type Sess } from './state.js';
import { costWords } from './unknown.js';

const WORDS = { need: 'needs you', running: 'running', over: 'done' } as const;

/** The detail of one agent, beside the board: its question, steps, live tail, budget and a steer box. Escape closes it. */
export function AgentPanel({ row, sess, now, onChat, onChanges, onClose, onError }: { row: AgentRow; sess: Sess; now: number; onChat: () => void; onChanges: (file: string) => void; onClose: () => void; onError: (message: string) => void }) {
  const changes = useChanges(sess.id, sess.status);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false); // one request at a time: Enter twice is one message
  const p = panelOf(sess, now);
  const asks = openQuestions(sess);
  const steer = () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    post(`/api/sessions/${sess.id}/message`, { text: body }).then(() => setText('')).catch((e: Error) => onError(e.message)).finally(() => setSending(false));
  };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
  return (
    <aside className="agpanel" aria-label={`Agent: ${row.name}`} onKeyDown={key}>
      <header>
        <span className={`st ${row.state === 'need' ? 'waiting' : row.state === 'running' ? 'running' : ''}`} aria-hidden="true" />
        <b>{row.name}</b>
        <span className="grow" />
        <button className="ibtn" aria-label="Open the chat" title="Open the chat" onClick={onChat}><Icon name="chat" /></button>
      </header>
      {p.steps.length === 0 && p.tail.length === 0 && p.budget.length === 0 && (
        <div className="sect facts">
          <span className="agtag">{row.word ?? WORDS[row.state]}</span>
          {row.branch && <span className="mono">{row.branch}</span>}
          <span className="num">{costWords(row.cost, 2, row.costUnknown)}</span>
          {row.line && <div className="agline" title={row.line}>{row.line}</div>}
        </div>
      )}
      {asks.length > 0 && <div className="sect">{asks.map((q) => <QuestionCard key={(q.data as { id: string }).id} row={q} sess={sess} answer={(id, a) => answerQuestion(sess.id, id, a).then(() => {})} />)}</div>}
      {p.steps.length > 0 && (
        <div className="sect"><span className="lab">{row.playbook ? `Playbook · ${row.playbook}` : 'Playbook'}</span>
          <ul className="slist">
            {p.steps.map((s, i) => (
              <li key={i} className={s.at === 'live' ? 'on' : s.at === 'todo' ? 'todo' : ''} aria-current={s.at === 'live' ? 'step' : undefined} style={{ '--c': `var(--${s.colour})` } as CSSProperties}>
                <span className="glyph"><Icon name={s.glyph} /></span>{s.title}<span className="grow" />
                {s.at === 'past' && <Icon name="tick" />}
                {s.at === 'live' && <span className="st running" aria-label="running" role="img" />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {changes && changes.files.length > 0 && <div className="sect"><span className="lab"><ChangesHead c={changes} /></span><ChangeFiles c={changes} onOpen={onChanges} /></div>}
      {p.tail.length > 0 && <div className="sect"><span className="lab">Live</span><pre className="tail">{p.tail.map((l) => l.text).join('\n')}</pre></div>}
      {p.budget.length > 0 && <div className="sect"><span className="lab">Budget</span><div className="agmeter">{p.budget.map((m, i) => <span key={m.key} className={m.level === 'over' ? 'bad' : undefined}>{i > 0 && ' · '}{m.text}</span>)}</div></div>}
      {(row.state === 'running' || row.state === 'need') && (
        <form className="sect steer" onSubmit={(e) => { e.preventDefault(); steer(); }}>
          <span className="lab">Steer</span>
          <div><input aria-label="Steer the agent" placeholder="Tell it something…" value={text} onChange={(e) => setText(e.target.value)} /><button type="submit" disabled={sending || !text.trim()}>Send</button></div>
        </form>
      )}
    </aside>
  );
}
