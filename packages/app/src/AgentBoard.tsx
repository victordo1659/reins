import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { answerQuestion, backgroundItems, forgetRun, sendCard, stopBackground } from './api.js';
import { say } from './appEvents.js';
import { stopSession } from './RunLine.js';
import { chatItems, useRowMenu, type MenuItem } from './ContextMenu.js';
import { AgentPanel } from './AgentPanel.js';
import { ChangesView } from './ChangesView.js';
import { agentCounts, filterRows, summary, whereOf, type AgentFilter, type AgentRow, type AgentState } from './agents.js';
import { Icon } from './icons.js';
import type { ParallelView } from './parallel.js';
import { actionsFor } from './questions.js';
import { folderName, openQuestions, type State } from './state.js';
import { brief, costWords } from './unknown.js';

const WORDS: Record<AgentState, string> = { need: 'needs you', running: 'running', over: 'done' };
const DOT: Record<AgentState, string> = { need: 'waiting', running: 'running', over: '' };
const same = (a: AgentFilter, b: AgentFilter) => JSON.stringify(a) === JSON.stringify(b);

/** The sidebar of the Agents view: the one filter of the board. */
export function AgentsSide({ rows, runs: all, filter, onFilter, start, groups }: { rows: AgentRow[]; runs: ParallelView[]; filter: AgentFilter; onFilter: (f: AgentFilter) => void; start?: ReactNode; groups?: ReactNode }) {
  const n = agentCounts(rows);
  const menu = useRowMenu();
  const [gone, setGone] = useState<string[]>([]);   // runs forgotten here, hidden until the list is read again
  const top = rows.filter((r) => r.role !== 'sub');
  const item = (f: AgentFilter, words: string, count?: number, dot?: string, hint?: string) => (
    <button key={JSON.stringify(f)} className="item" aria-current={same(filter, f) ? 'true' : undefined} onClick={() => onFilter(f)} onContextMenu={'group' in f ? (e) => menu.open(e, [forget(f.group)]) : undefined}>
      {dot !== undefined && <span className={`st ${dot}`} aria-hidden="true" />}
      <span className="ititle" title={hint ?? words}>{words}</span>{count !== undefined && <span className="ago">{count}</span>}
    </button>
  );
  const forget = (id: string): MenuItem => ({ label: 'Forget run…', danger: true, confirm: { words: `Forget the run "${runs.find((r) => r.id === id)?.title ?? 'this run'}"? Its chats stay.`, yes: 'Forget', go: () => { forgetRun(id).then(() => { setGone((g) => [...g, id]); if ('group' in filter && filter.group === id) onFilter({ show: 'all' }); }).catch((e: Error) => say(e.message)); } } });
  const runs = all.filter((r) => !gone.includes(r.id));
  const projects = [...new Set(top.map((r) => r.project))];
  return (
    <aside className="rail" aria-label="Agents">
      {menu.node}
      <div className="sidehead"><b>Agents</b><span className="grow" />{start}</div>
      <section className="group"><header><span>Show</span></header>
        {item({ show: 'all' }, 'All agents', n.all)}
        {item({ show: 'need' }, 'Needs you', n.need, 'waiting', 'Chats waiting for your answer')}
        {item({ show: 'running' }, 'Running', n.running, 'running')}
        {item({ show: 'over' }, 'Done', n.over, '')}
      </section>
      {runs.length > 0 && <section className="group"><header><span>Parallel runs</span></header>{runs.map((r) => { const own = top.filter((t) => t.runGroup === r.id); return item({ group: r.id }, `${r.title} · ${own.filter((t) => t.word === 'done').length} of ${own.length} done`); })}</section>}
      {projects.length > 0 && <section className="group"><header><span>Projects</span></header>{projects.map((p) => item({ cwd: p }, folderName(p), top.filter((t) => t.project === p).length))}</section>}
      {groups}
    </aside>
  );
}

function Meter({ r }: { r: AgentRow }) {
  const words = `${r.turns === undefined ? '' : `${r.turns} turn${r.turns === 1 ? '' : 's'} · `}${costWords(r.cost, r.costUnknown)}${r.budgetUsd === undefined ? '' : ` of $${r.budgetUsd}`}`;
  const used = r.budgetUsd ? r.cost / r.budgetUsd : undefined;
  return (
    <div className="agmeter">{words}
      {used !== undefined && <div className="bar"><i className={used >= 0.8 ? 'warn' : ''} style={{ width: `${Math.min(100, Math.round(used * 100))}%` }} /></div>}
    </div>
  );
}

function Row({ r, st, busy, open, onOpen, onAnswer, onStop, onChanges, onMenu }: { r: AgentRow; st: State; busy: boolean; open: boolean; onOpen: () => void; onAnswer: (q: string, a: string) => void; onStop: () => void; onChanges: () => void; onMenu: (e: MouseEvent<HTMLElement>) => void }) {
  const q = r.actions.includes('answer') ? openQuestions(st.sessions[r.sessionId]!)[0] : undefined;
  // the buttons that need no typing: Allow, Deny (empty reason), Approve
  const quick = q ? actionsFor((q.data as { kind: string }).kind).filter((a) => a.build('') !== null).slice(0, 2) : [];
  const past = r.steps.filter((s) => s.at === 'past').length;
  return (
    <div className={`ag ${r.state}`} data-state={r.state} aria-current={open ? 'true' : undefined} onContextMenu={onMenu} onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) onOpen(); }}>
      <span className={`st ${DOT[r.state]}`} role="img" aria-label={WORDS[r.state]} />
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
      <Meter r={r} />
      <div className="acts">
        {q && quick.map((a, i) => (
          <button key={a.label} className={i === 0 ? 'primary' : 'quiet'} disabled={busy} onClick={() => onAnswer((q.data as { id: string }).id, a.build('')!)}>{a.label}</button>
        ))}
        {r.actions.includes('changes') && <button className="rlbtn txt" aria-label={`Changes of ${r.name}`} onClick={onChanges}>Changes</button>}
        {r.actions.includes('halt') &&<button className="rlbtn stop" aria-label="Stop" title="Stop" disabled={busy} onClick={onStop}><Icon name="stop" /></button>}
      </div>
    </div>
  );
}

/** The Agents board: the summary and one row per agent, a subagent nested under its session. */
export function Agents({ st, rows, runs, filter, panel, onPanel, onChat, onNew, onError, group: groupPanel, changes, onChanges, onChatChanges }: {
  st: State; rows: AgentRow[]; runs: ParallelView[]; filter: AgentFilter; panel: string | null; onPanel: (key: string | null) => void; onChat: (sessionId: string) => void; onNew: () => void; onError: (message: string) => void;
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
    const after = () => { const all = [...document.querySelectorAll<HTMLElement>('.agents .agname')], i = all.findIndex((b) => b === mine); return all[i + 1] ?? all[i - 1] ?? document.querySelector<HTMLElement>('.titlebar .primary'); };
    const first: MenuItem[] = [{ label: 'Open chat', go: () => onChat(r.sessionId) }, ...(r.actions.includes('halt') ? [{ label: 'Stop', go: () => { void (r.bg ? stopBackground(r.bg).catch((e: Error) => onError(e.message)) : stopSession(st.sessions[r.sessionId]!, onError)); } }] : [])];
    const s = st.sessions[r.sessionId];
    menu.open(e, s && r.role !== 'sub' && !r.bg ? chatItems(s, first, after) : first);
  };
  const [own, setOwn] = useState<{ key: string; file?: string }>();   // the Changes view of one row, in place of the board
  const diff = onChanges ? (changes ? { key: changes } : undefined) : own;
  const setDiff = (v: { key: string; file?: string } | undefined) => (onChanges ? onChanges(v?.key ?? null) : setOwn(v));
  const sum = summary(st, Date.now());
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
    <main className="chat" aria-label="Agents">
      {menu.node}
      <header className="titlebar">
        <div className="crumb"><h2 className="s">Agents</h2></div>
        <span className="grow" />
        <button className="primary" onClick={onNew}><Icon name="plus" />New chat</button>
      </header>
      <p className="hint">Your chats and the helpers they started: what each is doing, and which need you.</p>
      <div className="agsplit">
      <div className="agboard"><div className="agwrap">
        <div className="agsum">
          <div className="need" title="Chats waiting for your answer"><div className="n">{sum.need}</div><div className="l">Needs you</div></div>
          <div className="runn"><div className="n">{sum.running}</div><div className="l">Running</div></div>
          <div><div className="n">{sum.doneToday}</div><div className="l">Done today</div></div>
          <div><div className="n">{brief(sum.spentToday)}</div><div className="l">Spent today</div></div>
        </div>
        {groupPanel}
        {shown.length === 0 && <p className="hint">{rows.length ? 'Nothing here.' : 'No agents yet. New chat, or Ctrl+O'}</p>}
        <div className="agents">
          {shown.map((r) => {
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
          })}
        </div>
      </div></div>
      {open && sess && <AgentPanel key={open.key} row={open} sess={sess} now={Date.now()} onChat={() => onChat(open.sessionId)} onChanges={(file) => setDiff({ key: open.key, file })} onClose={() => onPanel(null)} onError={onError} />}
      </div>
    </main>
  );
}
