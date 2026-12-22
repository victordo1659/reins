// W53 T10 (S8): what the strip above the text box lists, a pure function of what the app already has.
import { describe, it, expect } from 'vitest';
import type { LogRow } from '@reins/server/store.js';
import { endOf, runningHere } from '../src/runningHere.js';
import { initial, loadSessions, reduceAll, type Sess } from '../src/state.js';
import { runView } from '../src/runState.js';
import type { ParallelView } from '../src/parallel.js';

const row = (seq: number, type: string, data: unknown, runId?: string): LogRow => ({ seq, sessionId: 's1', ts: 1000 + seq, type, data, ...(runId ? { runId } : {}) }) as LogRow;
const sess = (rows: LogRow[]): Sess => reduceAll(loadSessions(initial(), [{ id: 's1', cwd: '/w', status: 'running' }]), rows, 0).sessions.s1!;
const list = (s: Sess, runs: ParallelView[] = [], held = false) => runningHere(s, runView(s), runs, held);
const parallel = (id: string, owner: string | undefined, phase: ParallelView['phase'], ended = false) =>
  ({ id, title: `run ${id}`, createdAt: 5, tasks: [], phase, ended, job: { ...(owner ? { owner } : {}), tasks: [], merged: [], notMerged: [] } }) as unknown as ParallelView;

describe('runningHere', () => {
  it('lists nothing when nothing runs', () => {
    expect(list(sess([row(1, 'message', { text: 'hi' })]))).toEqual([]);
  });

  it('lists background work, a playbook run and its helper, a parallel run this chat started, and the computer', () => {
    const s = sess([
      row(1, 'bg_started', { bg: 'b1', kind: 'shell', name: 'npm run dev', cwd: '/w', log: '/l' }),
      row(2, 'run_started', { workflow: 'ship', steps: [{ id: 'a', kind: 'phase', title: 'a' }] }, 'r1'),
      row(3, 'step_started', { step: 'a', parents: [] }, 'r1'),
      row(4, 'subagent_started', { step: 'a', title: 'reviewer' }, 'r1'),
    ]);
    const got = list(s, [parallel('p1', 's1', 'running'), parallel('p2', 'other', 'running'), parallel('p3', 's1', 'done'), parallel('p4', 's1', 'running', true)], true);
    expect(got.map((i) => [i.source, i.name, i.state])).toEqual([
      ['playbook', 'ship', 'running'], ['helper', 'reviewer', 'running'], ['parallel', 'run p1', 'running'], ['background', 'npm run dev', 'running'], ['computer', 'Reins is using the computer', 'now'],
    ]);
    expect(got.find((i) => i.source === 'background')!.since).toBe(1001);
  });

  it('tells a failed end from a good one', () => {
    const s = sess([row(1, 'bg_ended', { bg: 'b1', exit: 1, secs: 1, failed: true }), row(2, 'bg_ended', { bg: 'b2', exit: 0, secs: 1 })]);
    const item = (id: string) => ({ key: `bg:${id}`, id, source: 'background' as const, name: id, state: 'running' });
    expect(endOf(s, runView(s), [], item('b1'))).toEqual({ word: 'failed', mark: 'bad' });
    expect(endOf(s, runView(s), [], item('b2'))).toEqual({ word: 'done', mark: 'ok' });
    expect(endOf(s, runView(s), [parallel('p', 's1', 'failed')], { key: 'par:p', id: 'p', source: 'parallel', name: 'p', state: 'running' })).toEqual({ word: 'failed', mark: 'bad' });
  });

  it('says stopped and paused as they are, and a helper without an answer gets no tick', () => {
    const start = [
      row(1, 'run_started', { workflow: 'ship', steps: [{ id: 'a', kind: 'phase', title: 'a' }] }, 'r1'),
      row(2, 'step_started', { step: 'a', parents: [] }, 'r1'),
      row(3, 'subagent_started', { step: 'a', title: 'reviewer' }, 'r1'),
    ];
    const play = { key: 'play:r1', id: 'r1', source: 'playbook' as const, name: 'ship', state: 'running' };
    const helper = { key: 'sub:s1/a', id: 's1/a', source: 'helper' as const, name: 'reviewer', state: 'running' };
    for (const [type, word] of [['run_stopped', 'stopped'], ['run_detached', 'paused']] as const) {
      const s = sess([...start, row(4, type, {}, 'r1')]);
      expect(endOf(s, runView(s), [], play)).toEqual({ word, mark: 'idle' });
      expect(endOf(s, runView(s), [], helper)).toEqual({ word, mark: 'idle' });
    }
    const answered = sess([...start, row(4, 'subagent_result', { step: 'a', title: 'reviewer', text: 'fine', cost: 0 }, 'r1')]);
    expect(endOf(answered, runView(answered), [], helper)).toEqual({ word: 'done', mark: 'ok' });
    // a command the person stopped has no exit code
    const killed = sess([row(1, 'bg_started', { bg: 'b1', kind: 'shell', name: 'x', cwd: '/w', log: '/l' }), row(2, 'bg_ended', { bg: 'b1', secs: 1 })]);
    expect(endOf(killed, runView(killed), [], { key: 'bg:b1', id: 'b1', source: 'background', name: 'x', state: 'running' })).toEqual({ word: 'stopped', mark: 'idle' });
  });
});
