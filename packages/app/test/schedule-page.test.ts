import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls: Array<[string, string]> = [];
let reply: (method: string, path: string) => unknown = () => ({});
vi.mock('../src/api.js', () => {
  class ApiError extends Error { constructor(readonly status: number, m: string, readonly body: unknown) { super(m); } }
  const go = (method: string) => async (path: string) => { calls.push([method, path]); const r = reply(method, path); if (r instanceof Error) throw r; return r; };
  return { ApiError, get: go('GET'), post: go('POST'), put: go('PUT'), del: go('DELETE') };
});

import { act, approvalWords, autoLine, createJob, lastWords, MissedChoice, modeLine, optionFields, RunsFold, ScheduleForm, scheduleWords, setCatchUp, updateJob, type CronJob, type CronRun } from '../src/SchedulePage.js';
import { isScheduled, Rail } from '../src/Rail.js';
import type { Sess, State } from '../src/state.js';

beforeEach(() => { calls.length = 0; reply = () => ({}); });

const job = (o: Partial<CronJob> = {}): CronJob => ({ id: 'j1', name: 'Build check', schedule: 'every 30m', cwd: '/w', deliver: [], paused: false, by: 'user', nextAt: 0, runs: [], ...o });
const form = (o: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(ScheduleForm, { folders: ['/w'], providers: [], deliveries: [], workflows: [], error: '', onFolder: () => {}, onSave: () => {}, ...o }));

describe('the edit form clears a field', () => {
  const empty = { provider: '', model: '', effort: '', cap: ' ' };
  it('an edit with cleared fields sends null for each; a new job sends none', () => {
    expect(optionFields(true, empty)).toEqual({ autoApprove: null, provider: null, model: null, effort: null, capUsd: null });
    expect(JSON.parse(JSON.stringify(optionFields(false, empty)))).toEqual({});
  });
  it('a set field is sent as it is', () => {
    expect(optionFields(true, { provider: 'p', model: 'm', effort: 'high', cap: '0.5' })).toEqual({ autoApprove: null, provider: 'p', model: 'm', effort: 'high', capUsd: 0.5 });
  });
});

describe('the schedule page words', () => {
  it('says the schedule in words', () => {
    expect(scheduleWords('every 30m')).toBe('every 30 minutes');
    expect(scheduleWords('every 1h')).toBe('every 1 hour');
    expect(scheduleWords('0 9 * * 1-5')).toBe('at 09:00 on weekdays');
    expect(scheduleWords('*/5 * * * *')).toBe('*/5 * * * *');
  });
  it('shows a missed row with its count and a done row with its cost', () => {
    expect(lastWords(job({ last: { at: 1, status: 'missed', count: 3 } }))).toBe('missed x3');
    expect(lastWords(job({ last: { at: 1, status: 'done', costUsd: 0.02 } }))).toBe('done, $0.02');
    expect(lastWords(job())).toBe('not run yet');
  });
  it('the mode line follows tray and where the page runs', () => {
    expect(modeLine(true, true)).toBe('Reins keeps running in the tray, so jobs run when the window is closed.');
    expect(modeLine(false, true)).toBe('Jobs run only while Reins is open.');
    expect(modeLine(false, false)).toBe('Jobs run while this Reins server runs.');
  });
  it('the auto line follows the route and says a job can choose its own', () => {
    expect(autoLine(true)).toContain('Jobs that follow Auto-approve: now on.');
    expect(autoLine(false)).toContain('now off, so a run waits for you at its first question.');
    for (const on of [true, false]) expect(autoLine(on)).toContain('in its chat only');
  });
  it('the approval rule of a save', () => {
    const f = { provider: '', model: '', effort: '', cap: '' };
    expect(optionFields(true, { ...f, approve: 'ask' }).autoApprove).toBe(false);
    expect(optionFields(true, { ...f, approve: 'all' }).autoApprove).toBe(true);
    expect(optionFields(true, { ...f, approve: 'follow' }).autoApprove).toBeNull();
    expect(optionFields(false, { ...f, approve: 'follow' }).autoApprove).toBeUndefined();
  });
  it('the row says asks or approves all, and nothing for a job that follows', () => {
    expect(approvalWords(job({ autoApprove: false }))).toBe('asks');
    expect(approvalWords(job({ autoApprove: true }))).toBe('approves all');
    expect(approvalWords(job())).toBeUndefined();
  });
});

describe('the runs fold', () => {
  // the server keeps them oldest first
  const runs: CronRun[] = [
    { at: 1, status: 'failed', why: 'The folder is gone.' },
    { at: 2, status: 'done', sessionId: 'c2', endedAt: 2 + 125_000, costUsd: 0.05, gone: true },
    { at: 3, status: 'stopped', sessionId: 'c3', endedAt: 4 },
    { at: 4, status: 'running', sessionId: 'c4' },
  ];
  const html = renderToStaticMarkup(createElement(RunsFold, { runs, onOpen: () => {} }));
  it('lists newest first with a count', () => {
    expect(html).toContain('Runs (4)');
    expect(html.indexOf('running')).toBeLessThan(html.indexOf('done'));
    expect(html).toContain('$0.05');
    expect(html).toContain('2 min');
    expect(html).toContain('The folder is gone.');
  });
  it('a running run has Watch, a finished one Open the chat, a deleted one says so', () => {
    expect(html).toContain('>Watch<');
    expect(html).toContain('>Open the chat<');
    expect(html).toContain('chat deleted');
    expect(html.match(/>Watch</g)).toHaveLength(1);
    expect(html.match(/>Open the chat</g)).toHaveLength(1);
  });
  it('has no em dash and no "session"', () => {
    expect(html).not.toMatch(/—|session/i);
  });
});

describe('the missed choice', () => {
  it('the row offers Run once now and Skip, on the current value', () => {
    const h = renderToStaticMarkup(createElement(MissedChoice, { j: job(), onPick: () => {} }));
    expect(h).toContain('If missed while Reins is off');
    expect(h).toContain('Run once now');
    expect(h).toContain('data-value="run"');
    expect(renderToStaticMarkup(createElement(MissedChoice, { j: job({ catchUp: false }), onPick: () => {} }))).toContain('<span class="dd-text">Skip</span>');
    expect(h).not.toMatch(/—/);
  });
  it('saving Skip puts catchUp false, and the words of a refusal come back', async () => {
    reply = () => ({ job: {} });
    expect(await setCatchUp('j1', false)).toBeUndefined();
    expect(calls).toEqual([['PUT', '/api/cron/j1']]);
    const { ApiError } = await import('../src/api.js');
    reply = () => new ApiError(400, 'Not saved: no', {});
    expect(await setCatchUp('j1', true)).toBe('Not saved: no');
  });
});

describe('the form and its calls', () => {
  it('has an Approvals picker that starts on following the setting, and the cap may stay empty', () => {
    const h = form();
    expect(h).toContain('Approvals');
    expect(h).toContain('Follow Auto-approve');
    expect(form({ job: job({ autoApprove: false }) })).toContain('Ask me');
    expect(h).toMatch(/optional/);
    expect(h).not.toMatch(/<input[^>]*required/);
  });
  it('lists the delivery mods as checkboxes', () => {
    const h = form({ deliveries: [{ id: 'delivery-file', label: 'In a file' }] });
    expect(h).toMatch(/type="checkbox"/);
    expect(h).toContain('In a file');
  });
  it('shows the server words for a bad schedule', async () => {
    const { ApiError } = await import('../src/api.js');
    reply = () => new ApiError(400, 'Not saved: Use one of: "30m"', {});
    const words = await createJob({ name: 'x', schedule: 'soon', cwd: '/w', prompt: 'p' });
    expect(words).toBe('Not saved: Use one of: "30m"');
    expect(form({ error: words })).toContain('Not saved: Use one of: &quot;30m&quot;');
    expect(form()).not.toContain('role="alert"');
  });
  it('says so under the form when the delivery list could not be read', () => {
    const h = form({ deliveryError: 'Could not read the delivery list: down' });
    expect(h).toContain('Could not read the delivery list: down');
    expect(form()).not.toContain('delivery list');
  });
  it('Run now posts the route', async () => {
    await act('j1', 'run');
    expect(calls).toEqual([['POST', '/api/cron/j1/run']]);
  });
});

describe('editing a job', () => {
  const mine = job({ name: 'Nightly', schedule: '0 9 * * 1-5', prompt: 'check the build', capUsd: 0.5, deliver: ['delivery-file'] });
  it('fills the form from the job', () => {
    const h = form({ job: mine, deliveries: [{ id: 'delivery-file', label: 'In a file' }] });
    expect(h).toContain('value="Nightly"');
    expect(h).toContain('value="0 9 * * 1-5"');
    expect(h).toContain('check the build');
    expect(h).toContain('value="0.5"');
    expect(h).toMatch(/type="checkbox"[^>]*checked/);
    expect(h).toContain('Save job');
    expect(form()).toContain('Add job');
  });
  it('saves with PUT on the job route', async () => {
    reply = () => ({ job: {} });
    expect(await updateJob('j1', { name: 'Nightly', schedule: 'every 1h', cwd: '/w', prompt: 'check the build' })).toBeUndefined();
    expect(calls).toEqual([['PUT', '/api/cron/j1']]);
  });
  it('shows the server words when the save is refused', async () => {
    const { ApiError } = await import('../src/api.js');
    reply = () => new ApiError(400, 'Not saved: no', {});
    expect(await updateJob('j1', { name: 'x', schedule: 'soon', cwd: '/w' })).toBe('Not saved: no');
  });
});

describe('the Chats list folds scheduled chats', () => {
  const sess = (id: string, t: string): Sess => ({ id, cwd: '/w', status: 'idle', rows: [], lastSeq: 1, lastTs: 1, cost: 0, open: [], answers: {}, closed: {}, detached: [], calls: {}, queue: [], explicitTitle: t });
  const state: State = { sessions: { a: sess('a', 'Plain chat'), b: sess('b', 'Scheduled: Build check'), c: sess('c', 'Scheduled: Other') } };
  const html = renderToStaticMarkup(createElement(Rail, { state, selected: null, onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {}, pathBox: null }));
  it('puts them in one closed group', () => {
    expect(isScheduled(state.sessions.b!)).toBe(true);
    expect(html).toMatch(/<details class="sched"><summary>Scheduled \(2\)<\/summary>/);
    expect(html).not.toContain('<details class="sched" open');
    const before = html.slice(0, html.indexOf('<details'));
    expect(before).toContain('Plain chat');
    expect(before).not.toContain('Scheduled: Build check');
  });
});
