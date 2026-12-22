import { useEffect, useRef, useState } from 'react';
import type { UsageReport } from '@reins/server/usage-types.js';
import { get } from './api.js';
import { Card, Page, PageHeader, PageSection } from './parts.js';
import { title as chatTitle, type Sess } from './state.js';
import { axisWords, byModel, columns, costText, noteLines, shortDay, sumOf, tokensOf, tokenText } from './usageReport.js';
import './usage-page.css';

const RANGES = [7, 30, 90] as const;
export type Days = (typeof RANGES)[number];
export interface UsageState { days: Days; report?: UsageReport; failed?: true }

const POLL_MS = 2000;
const counting = (r?: UsageReport) => (r?.filling && r.filling.done < r.filling.total ? r.filling : undefined);

/** Reads the report: an answer to an older question is dropped, and it reads again every 2 s while older chats are counted. A failed read keeps the numbers of the same days. */
export function makeLoader(set: (s: UsageState) => void) {
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cur: UsageState | undefined;
  const put = (s: UsageState) => { cur = s; set(s); };
  const stop = () => { asked++; clearTimeout(timer); };
  const load = (days: Days) => {
    stop();
    const mine = asked;
    if (cur?.days !== days || !cur.report) put({ days });
    get<UsageReport>(`/api/usage?days=${days}`).then((report) => {
      if (mine !== asked) return;
      put({ days, report });
      if (counting(report)) timer = setTimeout(() => load(days), POLL_MS);
    }, () => {
      if (mine !== asked) return;
      put({ ...cur!, failed: true });   // the raw error is not for the page
    });
  };
  return { load, stop };
}

interface ViewProps { state: UsageState; days: Days; chats: Record<string, Sess>; now: number; onDays: (d: Days) => void; onRetry: () => void; onOpen: (id: string) => void; onBack: () => void }

const Th = ({ names }: { names: string[] }) => <thead><tr>{names.map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead>;

function Graph({ report }: { report: UsageReport }) {
  const { series, days, top } = columns(report);
  const step = days.length <= 7 ? 1 : Math.ceil(days.length / 6);
  const best = days.reduce((a, b) => (tokensOf(b.total) > tokensOf(a.total) ? b : a));
  return (
    <Card>
      <div className="usage-graph" role="img" aria-label={`Tokens per day, last ${days.length} days. The most was ${axisWords(tokensOf(best.total))} on ${shortDay(best.day)}.`}>
        <div className="usage-axis">{[top, top / 2, 0].map((v) => <span key={v}>{axisWords(v)}</span>)}</div>
        <div className="usage-cols">
          {days.map((d, i) => (
            <div key={d.day} className="usage-col" title={[d.day, `Total tokens: ${tokenText(d.total)}`, `Cost: ${costText(d.total)}`, ...series.map((s, k) => `${s.label}: ${tokenText(d.parts[k]!)}`)].join('\n')}>
              {series.map((s, k) => <div key={s.label} className={`usage-bar usage-c${s.colour}`} style={{ height: `${(tokensOf(d.parts[k]!) / top) * 100}%` }} />)}
              {i % step === 0 && <span className="usage-tick">{shortDay(d.day)}</span>}
            </div>
          ))}
        </div>
      </div>
      <ul className="usage-legend">{series.map((s) => <li key={s.label}><i className={`usage-c${s.colour}`} />{s.label}</li>)}</ul>
      <details>
        <summary>Show as a table</summary>
        <div className="usage-wide">
          <table>
            <Th names={['Day', 'Total tokens', 'Cost', ...series.map((s) => s.label)]} />
            <tbody>
              {days.map((d) => <tr key={d.day}><th scope="row">{d.day}</th><td>{tokenText(d.total)}</td><td>{costText(d.total)}</td>{series.map((s, k) => <td key={s.label}>{tokenText(d.parts[k]!)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

function Numbers({ report, chats, now, onOpen }: { report: UsageReport } & Pick<ViewProps, 'chats' | 'now' | 'onOpen'>) {
  const all = sumOf(report.days);
  return (
    <>
      <dl className="usage-totals">
        {([['Tokens', tokenText(all)], ['Cost at API prices', costText(all)], ['Calls', String(all.calls)], ['Chats', String(report.chatCount)]] as const).map(([name, value]) => <div key={name} className="pp-card"><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <p className="hint">Cost is what the tokens would cost at API prices. With a subscription you do not pay this amount.</p>
      <PageSection title="Who used it">
        <Card>
          <table>
            <Th names={['Who', 'Calls', 'Tokens', 'Cost']} />
            <tbody>{report.who.filter((w) => w.calls > 0).map((w) => <tr key={w.who}><td>{w.label}</td><td>{w.calls}</td><td>{tokenText(w)}</td><td>{costText(w)}</td></tr>)}</tbody>
          </table>
        </Card>
      </PageSection>
      <PageSection title="Per day"><Graph report={report} /></PageSection>
      <PageSection title="By model">
        <Card>
          <div className="usage-wide">
            <table>
              <Th names={['Model', 'Calls', 'Input', 'Output', 'Cache read', 'Cache write', 'Cost']} />
              <tbody>{byModel(report).map((m) => <tr key={m.model}><td>{m.label}</td><td>{m.calls}</td><td>{tokenText(m, m.input)}</td><td>{tokenText(m, m.output)}</td><td>{tokenText(m, m.cacheRead)}</td><td>{tokenText(m, m.cacheWrite)}</td><td>{costText(m)}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      </PageSection>
      <PageSection title="By chat">
        <Card>
          <table>
            <Th names={['Chat', 'Calls', 'Tokens', 'Cost']} />
            <tbody>
              {report.chats.map((c) => {
                const s = c.chat === null ? undefined : chats[c.chat];
                return (
                  <tr key={c.chat ?? `no-${c.who}`}>
                    {s ? <td><button className="usage-chat" onClick={() => onOpen(c.chat!)}>{chatTitle(s)}</button></td> : <td>{c.chat !== null ? 'Deleted chat' : c.who === 'other' ? 'Not known' : 'From the command line'}</td>}
                    <td>{c.calls}</td><td>{tokenText(c)}</td><td>{costText(c)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </PageSection>
      {noteLines(report, now).map((l) => <p key={l} className="hint">{l}</p>)}
    </>
  );
}

/** The page as drawn. No hooks: the state comes in. */
export function UsageView({ state, days, chats, now, onDays, onRetry, onOpen, onBack }: ViewProps) {
  const current = state.days === days ? state : { days };
  const { report, failed } = current;
  const filling = counting(report);
  const retry = <button onClick={onRetry}>Try again</button>;
  return (
    <Page label="Usage">
      <PageHeader title="Usage" line="What your chats used." back={{ label: 'Settings', onBack }} />
      <div className="seg usage-ranges">{RANGES.map((d) => <button key={d} aria-pressed={days === d} onClick={() => onDays(d)}>{d} days</button>)}</div>
      {failed && <div className="usage-failed" role="alert"><p>{report ? 'These numbers may be old. Reins could not read the new ones.' : 'Reins could not read your usage.'}</p>{retry}</div>}
      {!report && !failed && <p className="hint">Loading…</p>}
      {filling && <p className="hint" role="status">Still counting older chats: {filling.done} of {filling.total}. The numbers will go up.</p>}
      {report && (report.days.length > 0
        ? <Numbers report={report} chats={chats} now={now} onOpen={onOpen} />
        : !filling && <>
          <p className="hint">No model calls in the last {days} days.</p>
          {noteLines(report, now).map((l) => <p key={l} className="hint">{l}</p>)}
        </>)}
    </Page>
  );
}

/** Usage: the model calls of the last 7, 30 or 90 days. */
export function UsagePage({ chats, onOpen, onBack }: { chats: Record<string, Sess>; onOpen: (id: string) => void; onBack: () => void }) {
  const [days, setDays] = useState<Days>(30);
  const [state, setState] = useState<UsageState>({ days: 30 });
  const loader = useRef<ReturnType<typeof makeLoader>>(undefined);
  useEffect(() => {
    const l = makeLoader(setState);
    loader.current = l;
    return l.stop;
  }, []);
  useEffect(() => { loader.current!.load(days); }, [days]);
  return <UsageView state={state} days={days} chats={chats} now={Date.now()} onDays={setDays} onRetry={() => loader.current!.load(days)} onOpen={onOpen} onBack={onBack} />;
}
