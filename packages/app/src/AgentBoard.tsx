import { Face } from './Face.js';
import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { answerQuestion, backgroundItems, forgetRun, sendCard, stopBackground } from './api.js';
import { say } from './appEvents.js';
import { stopSession } from './RunLine.js';
import { chatItems, useRowMenu, type MenuItem } from './ContextMenu.js';
import { AgentPanel } from './AgentPanel.js';
import { ChangesView } from './ChangesView.js';
import { agentCounts, filterRows, summary, whereOf, type AgentFilter, type AgentRow, type AgentState } from './agents.js';
import type { ParallelView } from './parallel.js';
import { useGone } from './link.js';
import { quickFor } from './questions.js';
import { Empty, Grow, Page, PageHeader, type PageTabs } from './parts.js';
import { Dropdown } from './Dropdown.js';
import { folderName, openQuestions, type State } from './state.js';
import { brief, spentWords } from './unknown.js';

const WORDS: Record<AgentState, string> = { need: 'needs you', running: 'running', over: 'done' };
const DOT: Record<AgentState, string> = { need: 'waiting', running: 'running', over: '' };
const same = (a: AgentFilter, b: AgentFilter) => JSON.stringify(a) === JSON.stringify(b);

/** The one filter of the board: the number tiles, a parallel run or a project. The last pick wins. */
function Filters({ st, rows, runs: all, filter, onFilter }: { st: State; rows: AgentRow[]; runs: ParallelView[]; filter: AgentFilter; onFilter: (f: AgentFilter) => void }) {
  const n = agentCounts(rows);
  const sum = summary(st, Date.now());
  const [gone, setGone] = useState<string[]>([]);   // runs forgotten here, hidden until the list is read again
  const top = rows.filter((r) => r.role !== 'sub');
  const runs = all.filter((r) => !gone.includes(r.id));
  const projects = [...new Set(top.map((r) => r.project))];
  const tile = (show: 'all' | AgentState, words: string, tone?: string, hint?: string) => (
    <button type="button" className={tone} title={hint} aria-pressed={same(filter, { show })} onClick={() => onFilter({ show })}><span className="n">{n[show]}</span><span className="l">{words}</span></button>
  );
  const picked = 'group' in filter ? runs.find((r) => r.id === filter.group) : undefined;
  const forget = ({ id, title }: ParallelView) => {
    if (!window.confirm(`Forget the run "${title}"? Its chats stay.`)) return;
    forgetRun(id).then(() => { setGone((g) => [...g, id]); onFilter({ show: 'all' }); }).catch((e: Error) => say(e.message));
  };
  return (
    <>
      <div className="agsum">
        {tile('all', 'All agents')}
        {tile('need', 'Needs you', 'need', 'Chats waiting for your answer')}
        {tile('running', 'Running', 'runn')}
        {tile('over', 'Done')}
        <div><span className="n">{sum.doneToday}</span><span className="l">Done today</span></div>
        <div><span className="n">{brief(sum.spentToday)}</span><span className="l">Spent today</span></div>
      </div>
      {(runs.length > 0 || projects.length > 0) && (
        <div className="agpick">
          {runs.length > 0 && <Dropdown label="Parallel run" value={'group' in filter ? filter.group : ''} onChange={(v) => onFilter(v ? { group: v } : { show: 'all' })}
            options={[{ value: '', label: 'All runs' }, ...runs.map((r) => { const own = top.filter((t) => t.runGroup === r.id); return { value: r.id, label: `${r.title} · ${own.filter((t) => t.word === 'done').length} of ${own.length} done`, short: r.title }; })]} />}
          {projects.length > 0 && <Dropdown label="Project" value={'cwd' in filter ? filter.cwd : ''} onChange={(v) => onFilter(v ? { cwd: v } : { show: 'all' })}
            options={[{ value: '', label: 'All projects' }, ...projects.map((p) => ({ value: p, label: `${folderName(p)} (${top.filter((t) => t.project === p).length})`, short: folderName(p) }))]} />}
          {picked && <button type="button" onClick={() => forget(picked)}>Forget run…</button>}
        </div>
      )}
    </>
  );
}

function Meter({ r }: { r: AgentRow }) {
  const cost = spentWords(r.cost, r.costUnknown);
  const words = [
    r.turns === undefined ? '' : `${r.turns} turn${r.turns === 1 ? '' : 's'}`,
    r.budgetUsd === undefined ? cost : cost ? `${cost} of $${r.budgetUsd}` : `budget $${r.budgetUsd}`,
  ].filter(Boolean).join(' · ');
  const used = r.budgetUsd ? r.cost / r.budgetUsd : undefined;
  return (
    <div className="agmeter">{words}
      {used !== undefined && <div className="bar"><i className={used >= 0.8 ? 'warn' : ''} style={{ width: `${Math.min(100, Math.round(used * 100))}%` }} /></div>}
    </div>
  );
}

function Row({ r, st, busy, open, onOpen, onAnswer, onStop, onChanges, onMenu }: { r: AgentRow; st: State; busy: boolean; open: boolean; onOpen: () => void; onAnswer: (q: string, a: string) => void; onStop: () => void; onChanges: () => void; onMenu: (e: MouseEvent<HTMLElement>) => void }) {
  const q = r.actions.includes('answer') ? openQuestions(st.sessions[r.sessionId]!)[0] : undefined;
  const quick = q ? quickFor((q.data as { kind: string }).kind) : [];
  const past = r.steps.filter((s) => s.at === 'past').length;
  const gone = useGone() && r.state !== 'over';   // no server: nobody knows what it does
  return (
    <div className={`ag ${r.state}`} data-state={r.state} aria-current={open ? 'true' : undefined} onContextMenu={onMenu} onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) onOpen(); }}>
      <Face id={r.role === 'sub' ? r.key : r.sessionId} dot={gone ? 'st' : `st ${DOT[r.state]}`} label={gone ? 'no answer' : WORDS[r.state]} />
      <div className="who">
        <button className="agname" aria-expanded={open} onClick={onOpen}>{r.name}</button>{r.role === 'sub' && !r.bg && <span className="agtag">subagent</span>}{r.word && <span className={`agtag${r.word === 'needs you' ? ' need' : ''}`}>{r.word}</span>}
        <span>{whereOf(r)}</span>
      </div>
      <div className="now">
        {r.steps.length > 0 && (
          <div className="agsteps" role="img" aria-label={`${past} of ${r.steps.length} steps done`}>
            {r.steps.map((s, i) => <i key={i} data-at={s.at} style={{ '--c': `var(--${s.colour})` } as CSSProperties} />)}
          </div>
        )}
        <div className={`agline${r.state === 'need' ? ' need' : ''}`} title={r.line}>{r.line}</div>
      </div>
      <div className="acts">
        {q && quick.map((a, i) => (
          <button key={a.label} className={i === 0 ? 'primary' : 'quiet'} disabled={busy} onClick={() => onAnswer((q.data as { id: string }).id, a.build('')!)}>{a.label}</button>
        ))}
        {r.actions.includes('changes') && <button className="rlbtn txt" aria-label={`Changes of ${r.name}`} onClick={onChanges}>Changes</button>}
        {r.actions.includes('halt') && <button className="quiet" disabled={busy} onClick={onStop}>Stop</button>}
      </div>
      <Meter r={r} />
    </div>
  );
}

/** The Agents board: the summary and one row per agent, a subagent nested under its session. */
export function Agents({ st, rows, runs, filter, onFilter, tabs, start, panel, onPanel, onChat, onError, group: groupPanel, changes, onChanges, onChatChanges }: {
  st: State; rows: AgentRow[]; runs: ParallelView[]; filter: AgentFilter; panel: string | null; onPanel: (key: string | null) => void; onChat: (sessionId: string) => void; onError: (message: string) => void;
  onFilter: (f: AgentFilter) => void; tabs: PageTabs;
  start?: ReactNode;   // Run in parallel
  group?: ReactNode;   // the panel of the run the filter picks, above its tasks
  changes?: string | null; onChanges?: (c: string | null) => void;   // the address's `c` (a row key) drives the Changes view when given, so Back closes it
  /** The row's Changes link opens that chat's own Changes view (its jobs) when given, in place of the whole folder's. */
  onChatChanges?: (sessionId: string) => void;
}) {
  const [busy, setBusy] = useState<string>();
  const menu = useRowMenu();
  // Right-click, Shift+F10 or the menu key on a row. A helper's row has no Archive or Delete: those are the chat's, on its own row.
  const rowMenu = (r: AgentRow) => (e: MouseEvent<HTMLElement>) => {
    const mine = e.currentTarget.querySelector('.agname');
    const after = () => { const all = [...document.querySelectorAll<HTMLElement>('.agents .agname')], i = all.findIndex((b) => b === mine); return all[i + 1] ?? all[i - 1] ?? document.querySelector<HTMLElement>('.phead [role="tab"][aria-selected="true"]'); };
    const first: MenuItem[] = [{ label: 'Open chat', go: () => onChat(r.sessionId) }, ...(r.actions.includes('halt') ? [{ label: 'Stop', go: () => { void (r.bg ? stopBackground(r.bg).catch((e: Error) => onError(e.message)) : stopSession(st.sessions[r.sessionId]!, onError)); } }] : [])];
    const s = st.sessions[r.sessionId];
    menu.open(e, s && r.role !== 'sub' && !r.bg ? chatItems(s, first, after) : first);
  };
  const [own, setOwn] = useState<{ key: string; file?: string }>();   // the Changes view of one row, in place of the board
  const diff = onChanges ? (changes ? { key: changes } : undefined) : own;
  const setDiff = (v: { key: string; file?: string } | undefined) => (onChanges ? onChanges(v?.key ?? null) : setOwn(v));
  // the last output line of each live background item, polled while the board shows one
  const [bgLines, setBgLines] = useState<Record<string, string>>({});
  const anyBg = rows.some((r) => r.bg);
  useEffect(() => {
    if (!anyBg) return;
    const look = () => backgroundItems().then((items) => setBgLines(Object.fromEntries(items.map((i) => [i.id, i.lastLine])))).catch(() => {});
    look();
    const t = setInterval(look, 2000);
    return () => clearInterval(t);
  }, [anyBg]);
  const shown = filterRows(rows, filter).map((r) => (r.bg && bgLines[r.bg] ? { ...r, line: bgLines[r.bg]! } : r));
  const open = rows.find((r) => r.key === panel);
  const sess = open ? st.sessions[open.sessionId] : undefined;
  const changed = diff && rows.find((r) => r.key === diff.key);
  if (changed && st.sessions[changed.sessionId]) return <ChangesView row={changed} sess={st.sessions[changed.sessionId]!} {...(diff.file ? { file: diff.file } : {})} onBack={() => setDiff(undefined)} />;
  let group: string | undefined;
  return (
    <div className="agsplit">
      <Page label="Agents" wide>
        <PageHeader title="Agents" line="Your chats and the helpers they started: what each is doing, and which need you." actions={start} tabs={tabs} />
        <div className="agwrap">
        <Filters st={st} rows={rows} runs={runs} filter={filter} onFilter={onFilter} />
        {groupPanel}
        {shown.length === 0 && <Empty words={rows.length ? 'Nothing here.' : 'No agents yet. New chat, or Ctrl+O'} />}
        <div className="agents">
          <Grow upTo={shown.findIndex((r) => r.key === panel)}>{shown.map((r) => {
            const head = r.runGroup !== group && r.runGroup !== undefined ? runs.find((p) => p.id === r.runGroup)?.title : undefined;
            group = r.runGroup;
            return (
              <div key={r.key} className={r.role === 'sub' ? 'agsub' : undefined}>
                {head !== undefined && <div className="aggroup"><span>{head}</span><span className="t3">parallel</span></div>}
                <Row r={r} st={st} busy={busy === r.key} open={r.key === panel} onOpen={() => onPanel(r.key === panel ? null : r.key)} onChanges={() => (onChatChanges ? onChatChanges(r.sessionId) : setDiff({ key: r.key }))}
                  onMenu={rowMenu(r)}
                  onAnswer={(q, a) => { setBusy(r.key); answerQuestion(r.sessionId, q, a).catch((e: Error) => onError(e.message)).finally(() => setBusy(undefined)); }}
                  onStop={() => { setBusy(r.key); (r.bg ? stopBackground(r.bg) : sendCard(r.sessionId, 'stop')).catch((e: Error) => onError(e.message)).finally(() => setBusy(undefined)); }} />
              </div>
            );
          })}</Grow>
        </div>
        </div>
        {menu.node}
      </Page>
      {open && sess && <AgentPanel key={open.key} row={open} sess={sess} now={Date.now()} onChat={() => onChat(open.sessionId)} onChanges={(file) => setDiff({ key: open.key, file })} onClose={() => onPanel(null)} onError={onError} />}
    </div>
  );
}
