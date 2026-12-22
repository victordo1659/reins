import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { PreviewLines } from '../src/ParallelStart.js';
import { failedNotes } from '../src/notify.js';
import { canMerge, parallelGroups, waveLines, type ParallelView, type RunSpec } from '../src/parallel.js';
import type { Sess, State } from '../src/state.js';

const sess = (id: string, o: Partial<Sess> = {}): Sess => ({
  id, cwd: '/w', status: 'idle', rows: [], lastSeq: 1, lastTs: 1, cost: 0,
  open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [], explicitTitle: `title-${id}`, ...o,
});
const names = ['Task A', 'Task B', 'Task C', 'Task D', 'Task E', 'Task F'];
const task = (name: string) => ({ name, branch: `b-${name}`, dir: `/w/${name}`, playbook: 'p' });
const run = (job: Partial<NonNullable<ParallelView['job']>> = {}, o: Partial<ParallelView> = {}): ParallelView => ({
  id: 'p1', title: 'Big run', createdAt: 1, phase: 'running', tasks: names.map((n) => ({ name: n, sessionId: n })),
  job: { repo: '/r', branch: 'main', head: 'h', folder: '/w', tasks: names.map(task), words: '', merged: [], notMerged: [], gateResult: 'not run', runBranch: { branch: 'par-p1-.run' }, ...job },
  ...o,
});
const limit = { tries: 2, redirects: 2 };
const line = (job: Partial<NonNullable<ParallelView['job']>>, i = 0) => waveLines(run(job))[i];

describe('waveLines for the fix loop', () => {
  it('says a task is merged with its check running', () => {
    expect(line({ merged: ['Task A'], checking: { task: 'Task A' } })).toBe('Task A: merged, check running');
  });
  it('says merged, with flaky files when it has any', () => {
    expect(line({ merged: ['Task A'], flaky: { 'Task A': ['a.x', 'b.x'] } })).toBe('Task A: merged, flaky: a.x, b.x');
    expect(line({ merged: ['Task A'], flaky: { 'Task A': [] } })).toBe('Task A: merged');
  });
  it('says fixing with the try', () => {
    expect(line({ notMerged: [{ name: 'Task A', why: 'check failed, undone' }], fix: { 'Task A': { tries: 1, redirects: 0, limit, state: 'fixing' } } })).toBe('Task A: fixing (try 1 of 2)');
  });
  it('says redirected when no tries are spent', () => {
    expect(line({ fix: { 'Task A': { tries: 0, redirects: 1, limit, state: 'fixing' } } })).toBe('Task A: redirected (1 of 2)');
  });
  it('leaves out "of N" when there is no limit', () => {
    const none = { tries: null, redirects: null };
    expect(line({ fix: { 'Task A': { tries: 1, redirects: 0, limit: none, state: 'fixing' } } })).toBe('Task A: fixing (try 1)');
    expect(line({ fix: { 'Task A': { tries: 0, redirects: 1, limit: none, state: 'fixing' } } })).toBe('Task A: redirected (1)');
  });
  it('says redirecting while the planner works', () => {
    expect(line({ fix: { 'Task A': { tries: 2, redirects: 0, limit, state: 'planning' } } })).toBe('Task A: redirecting');
  });
  it('says the task waits for the answer', () => {
    expect(line({ fix: { 'Task A': { tries: 2, redirects: 0, limit, state: 'asking' } } })).toBe('Task A: redirected, waits for your answer');
  });
  it('shows the reason a task failed', () => {
    expect(line({ notMerged: [{ name: 'Task A', why: 'failed: out of tries' }], fix: { 'Task A': { tries: 2, redirects: 2, limit } } })).toBe('Task A: failed: out of tries');
  });
});

describe('failedNotes', () => {
  const failed = (...tasks: string[]) => run({ notMerged: tasks.map((name) => ({ name, why: 'failed: out of tries' })) }, { tasks: tasks.map((n) => ({ name: n, sessionId: `s-${n}` })) });
  it('tells once for a task that has now failed', () => {
    expect(failedNotes([run()], [failed('Task A')])).toEqual([{ sessionId: 's-Task A', title: 'Big run', body: 'Task A failed' }]);
  });
  it('does not repeat a failure already seen', () => {
    expect(failedNotes([failed('Task A')], [failed('Task A')])).toEqual([]);
  });
  it('tells only about the new one', () => {
    expect(failedNotes([failed('Task A')], [failed('Task A', 'Task B')]).map((n) => n.body)).toEqual(['Task B failed']);
  });
  it('says nothing on a first read', () => {
    expect(failedNotes([], [failed('Task A')])).toEqual([]);
  });
  it('ignores a task that is out for another reason', () => {
    const r = run({ notMerged: [{ name: 'Task A', why: 'check failed, undone' }] });
    expect(failedNotes([run()], [r])).toEqual([]);
  });
});

describe('canMerge with a planner session', () => {
  const r = run({}, { tasks: [...names.map((n) => ({ name: n, sessionId: n })), { name: 'Task A planner', sessionId: 'pl' }] });
  const planner = (o: Partial<Sess>) => sess('pl', o);
  it('is true when a detached planner reads paused', () => {
    expect(canMerge(r, [planner({ detached: ['x'] })])).toBe(true);
  });
  it('is false when the planner runs', () => {
    expect(canMerge(r, [planner({ status: 'running' })])).toBe(false);
  });
  it('is false when a task of the job is paused', () => {
    expect(canMerge(r, [sess('Task A', { detached: ['x'] })])).toBe(false);
  });
});

describe('parallelGroups', () => {
  it('lists a planner session under its run', () => {
    const r = run({}, { tasks: [{ name: 'Task A', sessionId: 'Task A' }, { name: 'Task A planner', sessionId: 'pl' }] });
    const state: State = { sessions: { 'Task A': sess('Task A'), pl: sess('pl') } };
    expect(parallelGroups(state, [r])[0]!.sessions.map((s) => s.id)).toEqual(['Task A', 'pl']);
  });
});

describe('PreviewLines for the fix loop', () => {
  const spec = (o: Partial<RunSpec> = {}): RunSpec => ({ title: 't', copy: [], tasks: [{ name: 'Task A', slug: 'a', playbook: 'p' }], ...o });
  const html = (s: RunSpec) => renderToStaticMarkup(createElement(PreviewLines, { repo: '/r', spec: s }));
  it('shows the runner, the planner and accepted failures when given', () => {
    const out = html(spec({ runner: 'r1', plannerModel: 'm1', expectFail: [{ file: 'a.x', reason: 'known' }, { test: 'case b', reason: 'later' }] }));
    expect(out).toContain('Runner');
    expect(out).toContain('r1');
    expect(out).toContain('Planner');
    expect(out).toContain('m1');
    expect(out).toContain('Accepted failures');
    expect(out).toContain('a.x: known; case b: later');
  });
  it('shows none of them for an old spec', () => {
    const out = html(spec());
    expect(out).not.toContain('Runner');
    expect(out).not.toContain('Planner');
    expect(out).not.toContain('Accepted failures');
  });
});
