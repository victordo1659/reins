// W53 T4: the Inbox's "Finished" list, from the background items that ended and the scheduled runs.
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { inboxRows } from '../src/inboxRows.js';
import { render } from '../src/rows/bg_ended.js';
import type { RunningBody } from '../src/runningRows.js';
import type { CronJob } from '../src/SchedulePage.js';

const NOW = new Date(2026, 0, 2, 12, 0, 0).getTime();
const bg = (id: string, endedAt: number, o: Record<string, unknown> = {}) => ({ id, sessionId: 'a', kind: 'shell', name: `cmd ${id}`, state: 'ended', startedAt: endedAt - 5000, endedAt, exit: 0, lastLine: '', ...o }) as unknown as RunningBody['background'][number];
const job = (id: string, runs: Array<Record<string, unknown>>) => ({ id, name: `Job ${id}`, runs }) as unknown as CronJob;

describe('inboxRows', () => {
  it('newest first across both sources', () => {
    const rows = inboxRows([bg('b1', NOW - 3000), bg('b2', NOW - 1000)], [job('j', [{ at: NOW - 9000, endedAt: NOW - 2000, status: 'done', costUsd: 0.02, sessionId: 'c' }])], NOW);
    expect(rows.map((r) => r.title)).toEqual(['cmd b2', 'Job j', 'cmd b1']);
    expect(rows[1]).toMatchObject({ words: 'done', failed: false, job: 'j', chat: 'c' });
    expect(rows[1]!.meta).toContain('$0.020');
    expect(rows[0]).toMatchObject({ words: 'ended, exit 0', chat: 'a', log: 'b2' });
    expect(rows[0]!.job).toBeUndefined();
  });

  it('a failed row says failed and carries the reason', () => {
    const rows = inboxRows([bg('b1', NOW - 2000, { exit: 1, failed: true }), bg('b2', NOW - 3000, { exit: undefined, failed: true, why: 'ran over 5 minutes' })], [job('j', [{ at: NOW - 1000, status: 'failed', why: 'The model stopped with an error.' }])], NOW);
    expect(rows.map((r) => [r.failed, r.words, r.why])).toEqual([[true, 'failed', 'The model stopped with an error.'], [true, 'failed', 'exit 1'], [true, 'failed', 'ran over 5 minutes']]);
  });

  it('a non-zero exit is failed and still says its code; exit 0 is not', () => {
    const rows = inboxRows([bg('b1', NOW - 1000, { exit: 3 }), bg('b2', NOW - 2000)], [], NOW);
    expect(rows.map((r) => [r.failed, r.words, r.why])).toEqual([[true, 'ended, exit 3', undefined], [false, 'ended, exit 0', undefined]]);
  });

  it('the chat row says a non-zero exit in the failed colour', () => {
    const html = (data: Record<string, unknown>) => renderToStaticMarkup(render({ seq: 1, sessionId: 'a', ts: 0, type: 'bg_ended', data } as never, { sess: { rows: [] } } as never));
    expect(html({ bg: 'b1', exit: 1 })).toMatch(/class="row bad">Background b1 ended, exit 1</);
    expect(html({ bg: 'b1', exit: 0 })).toMatch(/class="row faint">Background b1 ended: exit 0</);
    expect(html({ bg: 'b1', why: 'ran over 5 minutes', failed: true })).toMatch(/class="row bad">Background b1 ended: ran over 5 minutes</);
  });

  it('a reason that is the state is not said twice; a missed run counts; a deleted chat has no link', () => {
    const rows = inboxRows([bg('b1', NOW - 3000, { exit: undefined, why: 'Reins stopped' })], [job('j', [{ at: NOW - 2000, status: 'missed', count: 3 }, { at: NOW - 1000, status: 'stopped', why: 'hit its limit (x)', sessionId: 'c', gone: true }])], NOW);
    expect(rows.map((r) => [r.words, r.why, r.chat])).toEqual([['stopped', 'hit its limit (x)', undefined], ['missed x3', undefined, undefined], ['Reins stopped', undefined, 'a']]);
  });

  it('runs that go or wait for you, and items that still run, are left out', () => {
    expect(inboxRows([bg('b1', NOW, { state: 'running' })], [job('j', [{ at: NOW, status: 'running' }, { at: NOW - 1, status: 'needs-you' }])], NOW)).toEqual([]);
  });

  it('no jobs list (the scheduler is off) gives only background rows', () => {
    expect(inboxRows([bg('b1', NOW)], undefined, NOW).map((r) => r.title)).toEqual(['cmd b1']);
  });

  it('says the day in words', () => {
    const [today, before] = inboxRows([bg('b1', NOW), bg('b2', NOW - 86_400_000)], [], NOW);
    expect(today!.meta).toContain('today 12:00');
    expect(before!.meta).toContain('yesterday 12:00');
  });
});
