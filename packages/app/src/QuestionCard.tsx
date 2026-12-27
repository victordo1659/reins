import { useEffect, useRef, useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { Question } from '@reins/server/drive.js';
import type { Media } from '@reins/core';
import { ApiError } from './api.js';
import { ChatIdCtx, Md } from './Md.js';
import { MediaList } from './Media.js';
import { actionsFor, answerWords, detailFor, promptWords, type Action } from './questions.js';
import type { Sess } from './state.js';
import { editLines, EditView, inputText } from './toolLook.js';

// The whole detail is shown (the box scrolls). The server wrote the question's text with control, direction and zero-width characters already
// shown as <U+XXXX> (`showText`, at the one place a question is logged), so what is drawn here cannot hide or reorder anything.
const inputOf = (q: Question): Record<string, unknown> | undefined => {
  if (q.detail === undefined || detailFor(q.kind) !== 'json') return undefined;
  try { const v = JSON.parse(q.detail) as unknown; return v && typeof v === 'object' ? v as Record<string, unknown> : undefined; } catch { return undefined; }
};
const detailOf = (q: Question) => {
  if (q.detail === undefined) return null;
  if (detailFor(q.kind) !== 'json') return q.detail;
  try {
    return inputText(JSON.parse(q.detail));
  } catch {
    return q.detail;
  }
};

function ActionView({ a, send, disabled }: { a: Action; send: (answer: string) => void; disabled: boolean }) {
  const [v, setV] = useState(a.field?.initial ?? '');
  const built = a.build(v);
  if (!a.field) return <button className={a.primary ? 'primary' : ''} disabled={disabled} onClick={() => built !== null && send(built)}>{a.label}</button>;
  return (
    <form className="act" onSubmit={(e) => { e.preventDefault(); if (built !== null) send(built); }}>
      <input aria-label={`${a.label}: ${a.field.placeholder}`} placeholder={a.field.placeholder} value={v} onChange={(e) => setV(e.target.value)} />
      <button type="submit" className={a.primary ? 'primary' : ''} disabled={disabled || built === null}>{a.label}</button>
    </form>
  );
}

/** A long command stands whole in Details, open: its cut start would only repeat it. */
const RUN = 'Run a command:';
/** "Run a command: npm test": the words, then the thing itself as code. */
const promptView = (plain: string) => {
  const m = /^([A-Z][^:\n]{2,40}:) (\S[^]*)$/.exec(plain);
  return m ? <><span className="qverb">{m[1]}</span> <code>{m[2]}</code></> : plain;
};

export function QuestionCard({ row, sess, answer }: { row: LogRow; sess: Sess; answer: (id: string, a: string) => Promise<void> }) {
  const q = row.data as Question;
  const answered = sess.answers[q.id];
  const closed = sess.closed[q.id];
  const ref = useRef<HTMLElement>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = sess.replaySeq !== undefined;   // while a chat loads, an old question stands open until the piece with its answer comes: it must not pull the page to it
  useEffect(() => { if (loaded && answered === undefined && closed === undefined) ref.current?.scrollIntoView({ block: 'nearest' }); }, [loaded]);

  const who = q.title ? `${q.title} · ` : '';
  if (answered !== undefined) return <div className="row q-done">{who}{q.kind === 'tool' && /^[yn]( |$)/.test(answered) ? answerWords(answered) : <>{q.kind} · answered: <code>{answered}</code></>}{q.review && <details><summary>Rules &amp; checks</summary><Review text={q.review} /></details>}</div>;
  if (closed !== undefined) return <div className="row q-done">{who}{q.kind} · closed: {closed}</div>;
  const detail = detailOf(q);
  const input = inputOf(q);
  const edit = input && editLines(input);
  const plain = promptWords(q.prompt, actionsFor(q.kind)[0]!.label);
  const send = (a: string) => {
    setBusy(true);
    answer(q.id, a).catch((e) => { setBusy(false); setErr(e instanceof ApiError && e.status === 409 ? 'already answered' : String(e.message ?? e)); });
  };
  return (
    <section className={`qcard ${q.kind}`} ref={ref} aria-label={`${q.kind} question${q.title ? `: ${q.title}` : ''}`} data-qid={q.id}>
      {q.title && <div className="qtitle">{q.title}</div>}
      {q.about && <ChatIdCtx.Provider value={sess.id}><Md text={q.about} /></ChatIdCtx.Provider>}
      {q.review !== undefined
        ? <>
          <Review text={q.review} />
          {detail !== null && <details className="qdetails"><summary>Technical details</summary><pre className="qdetail">{detail}</pre></details>}
        </>
        : q.plain !== undefined
        ? <>
          <div className="qprompt">{q.long && typeof input?.command === 'string' && q.plain.startsWith(RUN) ? RUN : promptView(q.plain)}</div>
          {edit && <EditView edit={edit} />}
          {detail !== null && <details className="qdetails" open={q.long === true}><summary>Details</summary>
            <pre className="qdetail">{detail}</pre>
          </details>}
        </>
        : <>
          <div className="qprompt">{plain === q.prompt && <><span className="kind">{q.kind}</span>{' '}</>}{plain}</div>
          {detail !== null && <pre className="qdetail">{detail}</pre>}
        </>}
      <MediaList media={(q as Question & { media?: Media[] }).media} />
      <div className="btns">{actionsFor(q.kind).map((a) => <ActionView key={a.label} a={a} send={send} disabled={busy} />)}</div>
      {err && <div className="bad" role="alert">{err}</div>}
    </section>
  );
}

/** The colour a result line (or a rule holding one) reads in: the server's words, never a worker's. */
const toneOf = (s: string) => (/^(Failed|Missing evidence|Action blocked)/m.test(s) ? 'bad' : /^Needs review/m.test(s) ? 'need' : /^(Passed|Ready for your review)/m.test(s) ? 'ok' : undefined);

function Review({ text }: { text: string }) {
  return <div className="qreview"><strong>Rules &amp; checks</strong>{text.split('\n\n').map((part, i) => {
    const [heading, ...lines] = part.split('\n');
    return <div className="qreview-item" data-tone={toneOf(part)} key={i}><strong>{heading}</strong>{lines.map((line, j) => <div key={j} data-tone={toneOf(line)}>{line}</div>)}</div>;
  })}</div>;
}
