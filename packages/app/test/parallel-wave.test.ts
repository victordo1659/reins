import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { PreviewLines } from '../src/ParallelStart.js';
import { ParallelGroup } from '../src/ParallelGroup.js';
import { busyPhase, mergeWords, waveLines, type ParallelView, type RunSpec } from '../src/parallel.js';
import type { Sess, State } from '../src/state.js';

const sess = (id: string): Sess => ({
  id, cwd: '/w', autoApprove: false, status: 'idle', rows: [], lastSeq: 1, lastTs: 1, cost: 0,
  open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [], explicitTitle: `title-${id}`,
});
const names = ['Task A', 'Task B', 'Task C', 'Task D', 'Task E', 'Task F'];
const task = (name: string) => ({ name, branch: `b-${name}`, dir: `/w/${name}`, playbook: 'p' });
const run = (job: Partial<NonNullable<ParallelView['job']>> = {}, o: Partial<ParallelView> = {}): ParallelView => ({
  id: 'p1', title: 'Big run', createdAt: 1, phase: 'running', tasks: names.map((n) => ({ name: n, sessionId: n })),
  job: { repo: '/r', branch: 'main', head: 'h', folder: '/w', tasks: names.map(task), words: '', merged: [], notMerged: [], gateResult: 'not run', runBranch: { branch: 'par-p1-.run' }, ...job },
  ...o,
});

describe('waveLines', () => {
  it('gives one line per task, by the first row that fits', () => {
    const r = run(
      { merged: ['Task A', 'Task B'], notMerged: [{ name: 'Task C', why: 'check failed, undone' }], checking: { task: 'Task B' } },
      { unstarted: ['Task D'], waits: { 'Task E': ['Task A', 'Task B'] } },
    );
    expect(waveLines(r)).toEqual([
      'Task A: merged', 'Task B: merged, check running', 'Task C: check failed, undone',
      'Task D: not started', 'Task E: waiting on Task A, Task B', 'Task F: running',
    ]);
  });
  it('is empty for a run with no run branch', () => {
    const r = run();
    delete r.job!.runBranch;
    expect(waveLines(r)).toEqual([]);
    expect(waveLines({ id: 'p', title: 't', createdAt: 1, tasks: [] })).toEqual([]);
  });
});

describe('wave phases and words', () => {
  it('polls a running wave and not a plain running run', () => {
    expect(busyPhase(run())).toBe(true);
    const plain = run();
    delete plain.job!.runBranch;
    expect(busyPhase(plain)).toBe(false);
  });
  it('asks about the run branch', () => {
    expect(mergeWords(run(), []).split('\n')[0]).toBe('Merge the run branch into main?');
  });
});

describe('ParallelGroup on a wave', () => {
  it('shows waits and a failed check', () => {
    const state: State = { sessions: Object.fromEntries(names.map((n) => [n, sess(n)])) };
    const props = { state, onStopAll: () => {}, onResumeAll: () => {}, onCap: () => {}, onMerge: () => {}, onClean: () => {} };
    const html = renderToStaticMarkup(createElement(ParallelGroup, {
      ...props, parallel: [run({ notMerged: [{ name: 'Task A', why: 'check failed, undone' }] }, { waits: { 'Task C': ['Task A', 'Task B'] } })],
    }));
    expect(html).toContain('Task C: waiting on Task A, Task B');
    expect(html).toContain('Task A: check failed, undone');
  });
});

describe('PreviewLines', () => {
  const spec = (o: Partial<RunSpec> = {}, k: object = {}): RunSpec => ({ title: 't', copy: [], tasks: [{ name: 'Task A', slug: 'a', playbook: 'p', ...k }], ...o });
  it('shows needs, files and check weight when given', () => {
    const html = renderToStaticMarkup(createElement(PreviewLines, { repo: '/r', spec: spec({ gate: 'g', gateWeight: 2 }, { needs: ['b'], files: ['src/**'] }) }));
    expect(html).toContain('Needs');
    expect(html).toContain('Files');
    expect(html).toContain('Check weight');
  });
  it('shows none of them for an old spec', () => {
    const html = renderToStaticMarkup(createElement(PreviewLines, { repo: '/r', spec: spec() }));
    expect(html).not.toContain('Needs');
    expect(html).not.toContain('Files');
    expect(html).not.toContain('Check weight');
  });
});
