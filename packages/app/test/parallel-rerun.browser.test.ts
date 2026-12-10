import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.fn();
vi.mock('../src/api.js', () => ({ post: (...a: unknown[]) => post(...a), get: vi.fn(), ApiError: class extends Error {} }));

const { ParallelGroup } = await import('../src/ParallelGroup.js');
const { canRerun, rerunTask } = await import('../src/parallel.js');
import type { ParallelView } from '../src/parallel.js';
import type { Sess, State } from '../src/state.js';

const sess = (id: string, o: Partial<Sess> = {}): Sess => ({
  id, cwd: '/w', status: 'idle', rows: [], lastSeq: 1, lastTs: 1, cost: 0,
  open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [], explicitTitle: `title-${id}`, ...o,
});
const names = ['Task A', 'Task B', 'Task C'];
const run = (job: Partial<NonNullable<ParallelView['job']>> = {}, o: Partial<ParallelView> = {}): ParallelView => ({
  id: 'p1', title: 'Big run', createdAt: 1, phase: 'running', tasks: names.map((n) => ({ name: n, sessionId: n })),
  job: { repo: '/r', branch: 'main', head: 'h', folder: '/w', tasks: names.map((name) => ({ name, branch: `b-${name}`, dir: `/w/${name}`, playbook: 'p' })), words: '', merged: [], notMerged: [], gateResult: 'not run', runBranch: { branch: 'par-p1-.run' }, ...job },
  ...o,
});
const html = (r: ParallelView, ss: Record<string, Sess> = Object.fromEntries(names.map((n) => [n, sess(n)]))) => {
  const state: State = { sessions: ss };
  return renderToStaticMarkup(createElement(ParallelGroup, { state, parallel: [r], onStopAll: () => {}, onResumeAll: () => {}, onCap: () => {}, onMerge: () => {}, onClean: () => {} }));
};

beforeEach(() => post.mockReset());

describe('Run again', () => {
  it('shows on a task that ended and did not land, not on a merged one', () => {
    const out = html(run({ merged: ['Task A'], notMerged: [{ name: 'Task B', why: 'conflict' }] }));
    expect(out).toContain('aria-label="Run Task B again"');
    expect(out).toContain('aria-label="Run Task C again"'); // idle and not merged
    expect(out).not.toContain('aria-label="Run Task A again"');
  });

  it('is hidden for a running task, a task with no changes, a classic run, a fixing task', () => {
    expect(html(run(), { 'Task A': sess('Task A', { status: 'running' }), 'Task B': sess('Task B'), 'Task C': sess('Task C') })).not.toContain('Run Task A again');
    expect(html(run({ notMerged: [{ name: 'Task B', why: 'no changes' }] }))).not.toContain('Run Task B again');
    const classic = run();
    delete classic.job!.runBranch;
    expect(html(classic)).not.toContain('Run again');
    expect(canRerun(run({ fix: { 'Task B': { tries: 1, redirects: 0, limit: { tries: 2, redirects: 2 }, state: 'fixing' } } }), 'Task B', [sess('Task B')])).toBe(false);
    expect(canRerun(run(), 'Task B', [sess('Task B')])).toBe(true);
  });

  it('posts rerun with the task and gives back the server words on a 409', async () => {
    post.mockResolvedValueOnce({ phase: 'running' });
    expect(await rerunTask('p1', 'Task B')).toBe('');
    expect(post).toHaveBeenCalledWith('/api/parallel/p1/rerun', { task: 'Task B' });
    post.mockRejectedValueOnce(new Error('Only runs started with Run tasks at once can re-run one task.'));
    expect(await rerunTask('p1', 'Task B')).toBe('Only runs started with Run tasks at once can re-run one task.');
  });
});
