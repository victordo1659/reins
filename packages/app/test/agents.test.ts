import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LogRow } from '@reins/server/store.js';
import { Agents } from '../src/AgentBoard.js';
import type { AgentFilter } from '../src/agents.js';
import { initial, reduceAll, type State } from '../src/state.js';
import { registerView } from '../src/canvasKinds.js';
import type { ParallelView } from '../src/parallel.js';
import { agentCounts, agentRows, filterRows, panelOf, runOf, summary, whereOf } from '../src/agents.js';

let seq = 0;
const NOON = new Date(2026, 10, 1, 12, 0, 0).getTime();
const row = (sid: string, type: string, data?: unknown, runId = 'r1', ts = NOON - 60_000 + ++seq): LogRow => ({ sessionId: sid, seq: ++seq, ts, type, data, ...(runId ? { runId } : {}) });
const plain = (sid: string, type: string, data?: unknown, ts?: number) => row(sid, type, data, '', ts);
const created = (sid: string, cwd = '/work/reins') => plain(sid, 'session_created', { cwd, title: sid });
const STEPS = [{ id: 'plan', kind: 'zz-soft' }, { id: 'gate-1', kind: 'zz-gate' }, { id: 'odd', kind: 'zz-nope' }];
const started = (sid: string) => row(sid, 'run_started', { workflow: 'bug-fix', steps: STEPS, budget: { turns: 40, minutes: 30, usd: 4 } });
const ss = (sid: string, step: string) => row(sid, 'step_started', { step, parents: [] });
const state = (rows: LogRow[]): State => reduceAll(initial(), rows, 0);
const none: ParallelView[] = [];

let offs: Array<() => void> = [];
beforeAll(() => {
  offs = [registerView({ kind: 'zz-soft', fields: [], line: [], colour: 'soft' } as never), registerView({ kind: 'zz-gate', fields: [], line: [], colour: 'gate' } as never)];
});
afterAll(() => offs.forEach((f) => f()));

describe('agent rows', () => {
  it('a session that waits on a question: need, the prompt is the line, Allow and Deny are the actions', () => {
    seq = 0;
    const st = state([created('a'), plain('a', 'status', { status: 'running' }), started('a'), ss('a', 'gate-1'),
      plain('a', 'question', { id: 'q1', kind: 'gate', prompt: 'Run npm test?' }), plain('a', 'status', { status: 'waiting' })]);
    const [r] = agentRows(st, none, {});
    expect(r).toMatchObject({ role: 'session', sessionId: 'a', name: 'a', project: '/work/reins', playbook: 'bug-fix', state: 'need', line: 'Run npm test?', actions: ['answer'], budgetUsd: 4 });
  });

  it('a running session: steps by colour and place, the newest log line, turns and cost', () => {
    seq = 0;
    const st = state([created('a'), plain('a', 'status', { status: 'running' }), started('a'), ss('a', 'plan'), row('a', 'turn_ended', { cost: 0.25 }), ss('a', 'gate-1'),
      row('a', 'engine', { type: 'tool_call', tool: 'Bash', input: { command: 'npm test' } })]);
    const [r] = agentRows(st, none, {});
    expect(r!.state).toBe('running');
    expect(r!.steps).toEqual([{ colour: 'soft', at: 'past' }, { colour: 'gate', at: 'live' }, { colour: 'soft', at: 'todo' }]);   // the third kind is not loaded: the neutral colour
    expect(r!.line).toBe('› Bash npm test');
    expect(r).toMatchObject({ turns: 1, cost: 0.25, actions: ['halt'] });
  });

  it('a running session with no log line yet says what the run says', () => {
    seq = 0;
    const st = state([created('a'), plain('a', 'status', { status: 'running' }), started('a'), ss('a', 'plan')]);
    expect(agentRows(st, none, {})[0]!.line).toBe('Running plan');
  });

  it('an ended run: over, the phase words, nothing to do', () => {
    seq = 0;
    const st = state([created('a'), started('a'), ss('a', 'plan'), row('a', 'turn_ended', { cost: 0.5 }), row('a', 'run_finished', {}), plain('a', 'status', { status: 'idle' })]);
    const [r] = agentRows(st, none, {});
    expect(r).toMatchObject({ state: 'over', actions: [], cost: 0.5 });
    expect(r!.line).toMatch(/^Done · 1 turn/);
  });

  it('no run: a row with no steps, no line, no turns', () => {
    seq = 0;
    const [r] = agentRows(state([created('a')]), none, {});
    expect(r).toMatchObject({ state: 'over', steps: [], line: '', cost: 0 });
    expect(r!.turns).toBeUndefined();
    expect(r!.playbook).toBeUndefined();
  });

  it('a cost nobody knows is marked', () => {
    seq = 0;
    const st = state([created('a'), started('a'), row('a', 'turn_ended', { cost: 0.1, unknown: true })]);
    expect(agentRows(st, none, {})[0]).toMatchObject({ cost: 0.1, costUnknown: true });
  });

  it('the branch comes from the map', () => {
    seq = 0;
    expect(agentRows(state([created('a')]), none, { a: 'feat/x' })[0]!.branch).toBe('feat/x');
  });

  it('orders by need, then running, then over; a newer one first inside a state', () => {
    seq = 0;
    const st = state([created('o'), created('r'), plain('r', 'status', { status: 'running' }), created('n'), plain('n', 'status', { status: 'waiting' })]);
    expect(agentRows(st, none, {}).map((r) => r.sessionId)).toEqual(['n', 'r', 'o']);
  });
});

describe('subagent rows', () => {
  const base = () => [created('a'), plain('a', 'status', { status: 'running' }), started('a'), ss('a', 'plan')];
  it('a subagent at work nests under its session: its title, model label, cost so far, no actions', () => {
    seq = 0;
    const st = state([...base(), row('a', 'subagent_started', { step: 'plan', title: 'Reviewer', label: 'big model' }), row('a', 'engine', { type: 'text', text: 'Reading the diff' }), row('a', 'turn_ended', { cost: 0.09 })]);
    const rows = agentRows(st, none, {});
    expect(rows.map((r) => r.role)).toEqual(['session', 'sub']);
    expect(rows[1]).toMatchObject({ key: 'a/plan', parent: 'a', sessionId: 'a', name: 'Reviewer', state: 'running', actions: [], cost: 0.09 });
    expect(rows[1]!.line).toBe('Reading the diff');
    expect(rows[1]!.turns).toBeUndefined();
  });
  it('a finished subagent: over, the cost from its result; a resumed one is the same row again', () => {
    seq = 0;
    const done = [...base(), row('a', 'subagent_started', { step: 'plan', title: 'Reviewer' }), row('a', 'subagent_result', { step: 'plan', title: 'Reviewer', text: 'Looks fine\nmore', cost: 0.2 })];
    let rows = agentRows(state(done), none, {});
    expect(rows[1]).toMatchObject({ state: 'over', cost: 0.2, line: 'Looks fine' });
    rows = agentRows(state([...done, row('a', 'subagent_started', { step: 'plan', title: 'Reviewer', resumed: true })]), none, {});
    expect(rows.filter((r) => r.role === 'sub')).toHaveLength(1);
    expect(rows[1]!.state).toBe('running');
  });
  it('a result with an unknown cost is marked', () => {
    seq = 0;
    const st = state([...base(), row('a', 'subagent_started', { step: 'plan', title: 'R' }), row('a', 'subagent_result', { step: 'plan', title: 'R', cost: 0, unknown: true })]);
    expect(agentRows(st, none, {})[1]).toMatchObject({ costUnknown: true });
  });
  it('only the newest run is read', () => {
    seq = 0;
    const st = state([created('a'), row('a', 'run_started', { workflow: 'w', steps: STEPS }, 'old'), row('a', 'subagent_started', { step: 'plan', title: 'Old' }, 'old'), row('a', 'run_finished', {}, 'old'), row('a', 'run_started', { workflow: 'w', steps: STEPS }, 'new')]);
    expect(agentRows(st, none, {}).map((r) => r.role)).toEqual(['session']);
  });
});

describe('parallel tasks', () => {
  const run: ParallelView = {
    id: 'p1', title: 'Migrate', createdAt: 1, tasks: [{ name: 'core', sessionId: 't1' }, { name: 'app', sessionId: 't2' }], phase: 'running',
    job: { repo: '/r', branch: 'par/main', head: 'h', folder: '/f', words: '', merged: [], notMerged: [], gateResult: 'not run',
      tasks: [{ name: 'core', branch: 'par/core', dir: '/d1', playbook: 'tdd' }, { name: 'app', branch: 'par/app', dir: '/d2', playbook: 'tdd' }] },
  };
  it('a task is a row of its group, named by the task, on the task branch; the session is not listed twice', () => {
    seq = 0;
    const st = state([created('t1'), plain('t1', 'status', { status: 'running' }), created('t2'), created('s')]);
    const rows = agentRows(st, [run], {});
    expect(rows.map((r) => [r.role, r.name, r.runGroup])).toEqual([['session', 's', undefined], ['task', 'core', 'p1'], ['task', 'app', 'p1']]);
    expect(rows[1]).toMatchObject({ branch: 'par/core', playbook: 'tdd', state: 'running', sessionId: 't1' });
  });
  it('a task says its state in a word, and its second line is the branch, not the folder name again', () => {
    seq = 0;
    const st = state([created('t1'), plain('t1', 'status', { status: 'running' }), created('t2'), created('s', '/work/reins')]);
    const rows = agentRows(st, [run], {});
    expect(rows.map((r) => r.word)).toEqual([undefined, 'running', 'queued']);
    expect(rows.map(whereOf)).toEqual(['reins', 'branch par/core', 'branch par/app']);
    const done = state([created('t1'), started('t1'), row('t1', 'run_finished', {}), plain('t1', 'status', { status: 'idle' })]);
    expect(agentRows(done, [run], {})[0]!.word).toBe('done');
  });
  it.each([
    ['stopped', 'run_stopped', {}],
    ['failed', 'run_detached', { error: 'engine died' }],
    ['paused', 'run_detached', {}],
  ] as const)('a %s task is not done, in its word and in the count of its run', (word, type, end) => {
    seq = 0;
    const st = state([created('t1'), started('t1'), row('t1', type, end), plain('t1', 'status', { status: 'idle' }), created('t2'), row('t2', 'run_started', { workflow: 'w', steps: STEPS }, 'r2'), row('t2', 'run_finished', {}, 'r2'), plain('t2', 'status', { status: 'idle' })]);
    const rows = agentRows(st, [run], {});
    expect(rows.map((r) => r.word)).toEqual([word, 'done']);
    const html = renderToStaticMarkup(createElement(Agents, {
      st, rows, runs: [run], filter: { show: 'all' }, onFilter: () => {}, tabs: { label: 'Agents and running', items: [{ id: 'agents', label: 'All agents' }], value: 'agents', onPick: () => {} },
      panel: null, onPanel: () => {}, onChat: () => {}, onError: () => {},
    }));
    expect(html).toContain(`<span class="agtag">${word}</span>`);
  });
  it('a task whose session is not loaded is left out', () => {
    seq = 0;
    expect(agentRows(state([created('t1')]), [run], {}).map((r) => r.name)).toEqual(['core']);
  });
});

describe('summary', () => {
  it('open questions, running, runs finished today, spent today (local midnight)', () => {
    seq = 0;
    const YESTERDAY = NOON - 86_400_000;
    const st = state([
      created('a'), plain('a', 'status', { status: 'waiting' }), plain('a', 'question', { id: 'q', kind: 'gate', prompt: 'p' }),
      created('b'), plain('b', 'status', { status: 'running' }), row('b', 'turn_ended', { cost: 0.5 }, 'r1', NOON - 1000), row('b', 'turn_ended', { cost: 9 }, 'r0', YESTERDAY),
      created('c'), row('c', 'run_finished', {}, 'r2', NOON - 5000), row('c', 'run_finished', {}, 'r3', YESTERDAY), row('c', 'turn_ended', { cost: 0.25 }, 'r2', NOON - 5000),
    ]);
    expect(summary(st, NOON)).toEqual({ need: 1, running: 1, doneToday: 1, spentToday: 0.75 });
  });
  it('a chat that answered today is done once, however often; a stopped reply and the review are not (W64)', () => {
    seq = 0;
    const st = state([created('a'), plain('a', 'turn_ended', { cost: 0 }), plain('a', 'turn_ended', { cost: 0 }), created('b'), plain('b', 'turn_ended', { cost: 0, stopped: true }), created('c'), plain('c', 'turn_ended', { cost: 0, by: 'review' })]);
    expect(summary(st, Math.max(...Object.values(st.sessions).flatMap((s) => s.rows.map((r) => r.ts)))).doneToday).toBe(1);
  });
  it('an auto_spent row adds to spent today', () => {
    seq = 0;
    const st = state([
      created('a'), row('a', 'auto_spent', { at: NOON, usd: 0.02, ms: 5, kept: 0, dropped: 0 }, 'r1', NOON - 1000), row('a', 'auto_spent', { at: NOON, usd: 5, ms: 5, kept: 0, dropped: 0 }, 'r0', NOON - 86_400_000),
      row('a', 'auto_spent', { at: NOON, ms: 5, kept: 0, dropped: 0 }, 'r1', NOON - 500),
    ]);
    expect(summary(st, NOON).spentToday).toBeCloseTo(0.02);
  });
  it('a media_spent row (Read aloud, voice input) adds to spent today', () => {
    seq = 0;
    const st = state([
      created('a'), row('a', 'media_spent', { what: 'speak', cost: 0.02 }, 'r1', NOON - 1000), row('a', 'media_spent', { what: 'speak', cost: 5 }, 'r0', NOON - 86_400_000),
      row('a', 'media_spent', { what: 'transcribe', unknown: true }, 'r1', NOON - 500),
    ]);
    expect(summary(st, NOON).spentToday).toBeCloseTo(0.02);
  });
});

describe('filters', () => {
  seq = 0;
  const st = state([created('a', '/w/one'), plain('a', 'status', { status: 'waiting' }), plain('a', 'question', { id: 'q', kind: 'gate', prompt: 'p' }),
    created('b', '/w/one'), plain('b', 'status', { status: 'running' }), created('c', '/w/two'), created('t1', '/w/two')]);
  const runs: ParallelView[] = [{ id: 'p1', title: 'M', createdAt: 1, tasks: [{ name: 'x', sessionId: 't1' }] }];
  const rows = agentRows(st, runs, {});
  it('by state', () => {
    expect(filterRows(rows, { show: 'all' })).toHaveLength(4);
    expect(filterRows(rows, { show: 'need' }).map((r) => r.sessionId)).toEqual(['a']);
    expect(filterRows(rows, { show: 'running' }).map((r) => r.sessionId)).toEqual(['b']);
    expect(filterRows(rows, { show: 'over' }).map((r) => r.sessionId).sort()).toEqual(['c', 't1']);
  });
  it('by parallel run and by project', () => {
    expect(filterRows(rows, { group: 'p1' }).map((r) => r.sessionId)).toEqual(['t1']);
    expect(filterRows(rows, { cwd: '/w/one' }).map((r) => r.sessionId).sort()).toEqual(['a', 'b']);
  });
  it('the counts the sidebar shows count agents, not subagents', () => {
    expect(agentCounts(rows)).toEqual({ all: 4, need: 1, running: 1, over: 2 });
  });
});

describe('the Agents page (W53)', () => {
  seq = 0;
  const st = state([created('a', '/w/one'), plain('a', 'status', { status: 'waiting' }), plain('a', 'question', { id: 'q', kind: 'gate', prompt: 'p' }), created('t1', '/w/two')]);
  const runs: ParallelView[] = [{ id: 'p1', title: 'Migrate', createdAt: 1, tasks: [{ name: 'x', sessionId: 't1' }] }];
  const page = (filter: AgentFilter) => renderToStaticMarkup(createElement(Agents, {
    st, rows: agentRows(st, runs, {}), runs, filter, onFilter: () => {}, tabs: { label: 'Agents and running', items: [{ id: 'agents', label: 'All agents' }], value: 'agents', onPick: () => {} },
    panel: null, onPanel: () => {}, onChat: () => {}, onError: () => {},
  }));
  const tiles = (html: string) => [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*><span class="n">([^<]*)<\/span><span class="l">([^<]*)<\/span>/g)].map((m) => [m[3], m[2], m[1]]);

  it('the number tiles are buttons with aria-pressed, one pressed for the filter; there is no side list', () => {
    expect(tiles(page({ show: 'need' }))).toEqual([['All agents', '2', 'false'], ['Needs you', '1', 'true'], ['Running', '0', 'false'], ['Done', '1', 'false']]);
    expect(page({ show: 'all' })).not.toContain('<aside');
    expect(page({ show: 'need' }).match(/class="ag need"/g)).toHaveLength(1);
    expect(page({ show: 'need' })).not.toContain('class="ag over"');
  });
  it('one filter at a time: a picked project or run presses no tile; Forget run only with a run picked', () => {
    const project = page({ cwd: '/w/one' });
    expect(tiles(project).filter((t) => t[2] === 'true')).toEqual([]);
    expect(project).toContain('data-value="/w/one"');
    expect(project).not.toContain('Forget run');
    const run = page({ group: 'p1' });
    expect(run).toContain('data-value="p1"');
    expect(run).toContain('Forget run');
    expect(page({ show: 'need' })).not.toContain('data-value="/w/one"');
  });
});

describe('runOf', () => {
  it('reads a session once per object', () => {
    seq = 0;
    const s = state([created('a'), started('a')]).sessions.a!;
    expect(runOf(s)).toBe(runOf(s));
    expect(runOf({ ...s })).not.toBe(runOf(s));
  });
});

describe('panelOf', () => {
  it('lists the steps with their place, the last four log lines, and the budget meter', () => {
    seq = 0;
    const st = state([created('a'), plain('a', 'status', { status: 'running' }), started('a'), ss('a', 'plan'), row('a', 'turn_ended', { cost: 0.25 }), ss('a', 'gate-1'),
      ...[1, 2, 3, 4, 5].map((n) => row('a', 'engine', { type: 'tool_call', tool: 'Bash', input: { command: `c${n}` } }))]);
    const p = panelOf(st.sessions.a!, NOON);
    expect(p.steps.map((s) => [s.title, s.at])).toEqual([['plan', 'past'], ['gate-1', 'live'], ['odd', 'todo']]);
    expect(p.steps[1]!.colour).toBe('gate');
    expect(p.tail.map((l) => l.text)).toEqual(['› Bash c2', '› Bash c3', '› Bash c4', '› Bash c5']);
    expect(p.budget.map((m) => m.key)).toEqual(['turns', 'minutes', 'usd']);
    expect(p.budget[0]!.text).toBe('1 / 40 turns');
  });

  it('no run: nothing to list', () => {
    seq = 0;
    expect(panelOf(state([created('a')]).sessions.a!, NOON)).toEqual({ steps: [], tail: [], budget: [] });
  });
});