import type { LogRow } from '@reins/server/store.js';
import { showText } from '../../core/src/display.js';
import { agentState } from '../../server/src/agent-state.js';
import { viewOf } from './canvasKinds.js';
import { glyphOf, type IconName } from './icons.js';
import { liveLines, type LogLine } from './liveLog.js';
import { groupedIds, type ParallelView } from './parallel.js';
import { PHASE, meter, runView, showStop, type MeterItem, type RunView } from './runState.js';
import { folderName, title, type Sess, type State } from './state.js';
import { runRows } from './stepStatus.js';

export type AgentState = 'need' | 'running' | 'over';
export type AgentAction = 'answer' | 'halt' | 'changes' | 'open';
export interface AgentRow {
  key: string; role: 'session' | 'sub' | 'task'; sessionId: string; parent?: string; runGroup?: string;
  name: string; project: string; branch?: string; playbook?: string; state: AgentState;
  steps: Array<{ colour: string; at: 'todo' | 'past' | 'live' }>; line: string;
  turns?: number; cost: number; costUnknown?: true; budgetUsd?: number; actions: AgentAction[];
  word?: string;   // a parallel task's state in a word: queued, running, needs you, done, or how its run ended without being done (stopped, failed, paused)
  bg?: string;     // a live background item's id: its Stop is the background stop
}

const branchWords = (b: string | undefined) => (b ? `branch ${b}` : '');
/** The second line of a row: where it works. A task is its own folder and branch, so the branch alone. */
export const whereOf = (r: AgentRow): string => (r.role === 'task' ? [branchWords(r.branch)] : [folderName(r.project), branchWords(r.branch), r.playbook]).filter(Boolean).join(' · ');

const views = new WeakMap<Sess, RunView>();
/** The run view of a session, worked out once per Sess object (a new row makes a new object). */
export const runOf = (s: Sess): RunView => {
  let v = views.get(s);
  if (!v) views.set(s, (v = runView(s)));
  return v;
};

type Data = Record<string, any>;
const data = (r: LogRow) => (r.data ?? {}) as Data;
const first = (t: unknown) => (typeof t === 'string' ? t.split('\n').find((l) => l.trim()) ?? '' : '');

export const stateOf = (s: Sess): AgentState => agentState(s.status, s.open.length);
const NOT_DONE: readonly string[] = ['stopped', 'failed', 'paused'];
const RANK: Record<AgentState, number> = { need: 0, running: 1, over: 2 };

function stepsOf(v: RunView): AgentRow['steps'] {
  const here = v.current.at(-1);
  return (v.stepsAtStart ?? []).map((st) => ({
    colour: viewOf(st.kind).colour,
    at: st.id === here ? 'live' : ['done', 'failed', 'stuck'].includes(v.steps[st.id]?.state ?? '') ? 'past' : 'todo',
  }));
}

function lineOf(s: Sess, v: RunView): string {
  const q = v.open[0];
  if (q) return showText(String(data(q).prompt ?? ''));
  const step = v.current.at(-1);
  const log = v.live && step ? liveLines(s.rows, v.stepOf, step, 1).at(-1)?.text : undefined;
  return log ?? PHASE[v.phase].words(v).replace(/`/g, '');
}

// The subagents of the newest run, first started first. A restart of the same block (resumed) is the same row again.
function subsOf(s: Sess, v: RunView, tail: Pick<AgentRow, 'runGroup'>): AgentRow[] {
  const by = new Map<string, { title: string; result?: Data; skipped?: true }>();
  for (const r of runRows(s.rows).rows) {
    const x = data(r);
    if (typeof x.step !== 'string') continue;
    if (r.type === 'subagent_started' && typeof x.title === 'string') by.set(x.step, { title: x.title });
    else if (r.type === 'subagent_result') { const b = by.get(x.step); if (b) b.result = x; }
    else if (r.type === 'step_skipped') { const b = by.get(x.step); if (b) b.skipped = true; }
  }
  return [...by].map(([step, b]) => {
    const spent = b.result ? [b.result] : s.rows.filter((r) => r.type === 'turn_ended' && v.stepOf.get(r.seq) === step).map(data);
    const unknown = spent.some((x) => x.unknown === true || typeof x.cost !== 'number');
    const kindOf = v.stepsAtStart?.find((st) => st.id === step)?.kind ?? '';
    const at = !b.result && !b.skipped && v.live;   // a run that ended leaves no subagent at work
    return {
      key: `${s.id}/${step}`, role: 'sub', sessionId: s.id, parent: s.id, ...tail, name: b.title, project: s.cwd,
      state: at ? 'running' : 'over', steps: [{ colour: viewOf(kindOf).colour, at: at ? 'live' : 'past' }],
      line: b.result ? showText(first(b.result.text)) || 'Handed back' : liveLines(s.rows, v.stepOf, step, 1).at(-1)?.text ?? '',
      cost: spent.reduce((n, x) => n + (typeof x.cost === 'number' ? x.cost : 0), 0), ...(unknown ? { costUnknown: true as const } : {}), actions: [],
    };
  });
}

function rowOf(s: Sess, f: { role: 'session' | 'task'; name: string; runGroup?: string; branch?: string; playbook?: string }, branches: Record<string, string>): AgentRow[] {
  const v = runOf(s);
  const state = stateOf(s);
  const branch = branches[s.id] ?? f.branch;
  const playbook = v.workflow ?? f.playbook;
  const tail = f.runGroup === undefined ? {} : { runGroup: f.runGroup };
  const self: AgentRow = {
    key: s.id, role: f.role, sessionId: s.id, ...tail, name: f.name, project: s.cwd,
    ...(branch === undefined ? {} : { branch }), ...(playbook === undefined ? {} : { playbook }), state,
    ...(f.role === 'task' ? { word: state === 'need' ? 'needs you' : state === 'running' ? 'running' : !v.runId ? 'queued' : NOT_DONE.includes(v.phase) ? v.phase : 'done' } : {}),
    steps: stepsOf(v), line: lineOf(s, v), ...(v.runId ? { turns: v.turns } : {}), cost: s.cost, ...(s.costUnknown ? { costUnknown: true as const } : {}),
    ...(v.budget?.usd === undefined ? {} : { budgetUsd: v.budget.usd }),
    // Changes only where a branch is known: a folder with no git has nothing to show
    actions: [...(state === 'need' ? ['answer' as const] : state === 'running' && showStop(v, s) ? ['halt' as const] : []), ...(branch === undefined ? [] : ['changes' as const])],
  };
  return [self, ...subsOf(s, v, tail), ...bgOf(s, tail)];
}

// One row per live background item (spec D7). The last line is not in the log (a busy build would flood it): the board polls it and puts it in.
const bgOf = (s: Sess, tail: Pick<AgentRow, 'runGroup'>): AgentRow[] => Object.entries(s.bg ?? {}).map(([id, b]) => ({
  key: `${s.id}/bg/${id}`, role: 'sub', sessionId: s.id, parent: s.id, ...tail, name: `background · ${b.name}`, project: s.cwd, state: 'running',
  steps: [], line: b.command ?? '', cost: 0, actions: ['halt'], bg: id,
}));

/** One row per session, its subagents under it; a parallel run's tasks after the sessions, under their group. Needs you first, then running, then over; newest first. */
export function agentRows(st: State, runs: ParallelView[], branches: Record<string, string>): AgentRow[] {
  const grouped = groupedIds(runs);
  const plain = Object.values(st.sessions).filter((s) => !grouped.has(s.id)).sort((a, b) => RANK[stateOf(a)] - RANK[stateOf(b)] || b.lastTs - a.lastTs);
  const out = plain.flatMap((s) => rowOf(s, { role: 'session', name: title(s) }, branches));
  for (const run of [...runs].sort((a, b) => b.createdAt - a.createdAt)) {
    for (const t of run.tasks) {
      const s = st.sessions[t.sessionId];
      const job = run.job?.tasks.find((k) => k.name === t.name);
      if (s) out.push(...rowOf(s, { role: 'task', name: t.name, runGroup: run.id, ...(job ? { branch: job.branch, playbook: job.playbook } : {}) }, branches));
    }
  }
  return out;
}

export interface AgentPanel { steps: Array<{ title: string; colour: string; glyph: IconName; at: 'todo' | 'past' | 'live' }>; tail: LogLine[]; budget: MeterItem[] }

/** What the detail panel draws of one session: its steps, the newest four log lines, and the budget against what the run has used. */
export function panelOf(s: Sess, now: number): AgentPanel {
  const v = runOf(s);
  const here = v.current.at(-1);
  const at = stepsOf(v);
  const steps = (v.stepsAtStart ?? []).map((st, i) => ({ title: st.title ?? st.id, colour: at[i]!.colour, glyph: glyphOf(viewOf(st.kind)), at: at[i]!.at }));
  return { steps, tail: v.live && here ? liveLines(s.rows, v.stepOf, here, 4) : [], budget: v.budget ? meter(v, v.budget, now) : [] };
}

/** Open questions, running sessions, runs finished and money spent since local midnight. */
export function summary(st: State, now: number): { need: number; running: number; doneToday: number; spentToday: number } {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const t = { need: 0, running: 0, doneToday: 0, spentToday: 0 };
  for (const s of Object.values(st.sessions)) {
    let done = false;   // it finished a reply or a playbook today: a chat counts once
    t.need += s.open.length;
    if (s.status === 'running') t.running++;
    for (const r of s.rows) {
      if (r.ts < midnight) continue;
      if (r.type === 'run_finished' || (r.type === 'turn_ended' && !r.runId && data(r).by === undefined && data(r).stopped !== true)) done = true;
      if (r.type === 'turn_ended' && typeof data(r).cost === 'number') t.spentToday += data(r).cost;
      else if ((r.type === 'bg_ended' || r.type === 'media_spent') && typeof data(r).cost === 'number') t.spentToday += data(r).cost;
      else if (r.type === 'auto_spent'&& typeof data(r).usd === 'number') t.spentToday += data(r).usd;
    }
    if (done) t.doneToday++;
  }
  return t;
}

export type AgentFilter = { show: 'all' | AgentState } | { group: string } | { cwd: string };
export const filterRows = (rows: AgentRow[], f: AgentFilter): AgentRow[] =>
  'show' in f ? (f.show === 'all' ? rows : rows.filter((r) => r.state === f.show)) : 'group' in f ? rows.filter((r) => r.runGroup === f.group) : rows.filter((r) => r.project === f.cwd);

/** The sidebar's numbers: agents, not their subagents. */
export function agentCounts(rows: AgentRow[]): Record<'all' | AgentState, number> {
  const top = rows.filter((r) => r.role !== 'sub');
  return { all: top.length, need: top.filter((r) => r.state === 'need').length, running: top.filter((r) => r.state === 'running').length, over: top.filter((r) => r.state === 'over').length };
}
