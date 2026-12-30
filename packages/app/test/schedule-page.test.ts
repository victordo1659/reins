import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';

const calls: Array<[string, string]> = [];
let reply: (method: string, path: string) => unknown = () => ({});
vi.mock('../src/api.js', () => {
  class ApiError extends Error { constructor(readonly status: number, m: string, readonly body: unknown) { super(m); } }
  const go = (method: string) => async (path: string) => { calls.push([method, path]); const r = reply(method, path); if (r instanceof Error) throw r; return r; };
  return { ApiError, get: go('GET'), post: go('POST'), put: go('PUT'), del: go('DELETE') };
});

import { act, approvalWords, autoLine, createJob, lastWords, MissedChoice, modeLine, optionFields, ScheduleForm, scheduleWords, setCatchUp, took, updateJob, withDiscord, type CronJob, type CronRun } from '../src/SchedulePage.js';
import { jobFacts, RunHistory } from '../src/ScheduleJob.js';
import { Facts } from '../src/parts.js';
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
  // JSON makes a NaN null, and null clears the cap: a typed limit must never turn into no limit.
  it('a typed cap is a number over 0 or it goes to the server as typed, which refuses it; never no limit', () => {
    const cap = (editing: boolean, text: string) => (JSON.parse(JSON.stringify(optionFields(editing, { ...empty, cap: text }))) as { capUsd?: unknown }).capUsd;
    for (const editing of [true, false]) {
      for (const [text, usd] of [['0,50', 0.5], ['$5', 5], ['$ 0.5', 0.5], ['5 $', 5], [' 2.25 ', 2.25], ['0,125', 0.125], [',5', 0.5]] as const) expect(cap(editing, text), text).toBe(usd);
      for (const text of ['five', '$', '5 euro', '1,000', '1,000.50', 'NaN', 'Infinity', '-3', '0']) {
        const sent = cap(editing, text);
        expect(sent, text).toBeTypeOf('string');
        expect(sent, text).not.toBe('');
      }
    }
  });
});

describe('a job that runs a script', () => {
  const script = job({ script: '/w/check.sh', maxMinutes: 5, deliver: ['delivery-file', 'discord:300000000000000003'] });
  it('the form shows its file, limit and channel, and nothing about a model', () => {
    const h = form({ job: script, discord: true });
    for (const t of ['A script, with no AI', 'value="/w/check.sh"', 'value="5"', 'value="300000000000000003"']) expect(h).toContain(t);
    for (const t of ['Prompt', 'Approvals', 'Most to spend']) expect(h).not.toContain(t);
    expect(form()).toContain('Prompt');
    expect(form()).not.toContain('Discord channel');
  });
  it('typed Discord ids take the place of the ones it had, the other deliveries stay', () => {
    expect(withDiscord(script.deliver, '1, 2')).toEqual(['delivery-file', 'discord:1', 'discord:2']);
    expect(withDiscord(script.deliver, ' ')).toEqual(['delivery-file']);
  });
  it('its page says when it is stopped and where results go; a run shows what it printed', () => {
    const facts = Object.fromEntries(jobFacts(script, [{ id: 'delivery-file', label: 'To a file' }], () => {}));
    expect(facts).toMatchObject({ 'Stopped after': '5 minutes', 'Send results to': 'To a file, Discord (300000000000000003)' });
    expect(facts).not.toHaveProperty('Approvals');
    const h = renderToStaticMarkup(createElement(RunHistory, { runs: [{ at: 1, endedAt: 2, status: 'failed', why: 'The script ended with exit code 2.', said: 'no disk' }], onOpen: () => {} }));
    expect(h).toContain('The script ended with exit code 2. no disk');
  });
});

describe('the schedule page words', () => {
  it('says the schedule in words', () => {
    expect(scheduleWords('every 30m')).toBe('Every 30 minutes');
    expect(scheduleWords('every 1h')).toBe('Every hour');
    expect(scheduleWords('0 9 * * 1-5')).toBe('At 09:00 on weekdays');
    expect(scheduleWords('*/5 * * * *')).toBe('*/5 * * * *');
  });
  it('a one-time job says when, not how long after it was made', () => {
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0));
    onTestFinished(() => { vi.useRealTimers(); });
    const at = new Date(2026, 11, 22, 11, 30).getTime();
    for (const ended of [true, false]) {
      const facts = Object.fromEntries(jobFacts(job({ schedule: '30m', nextAt: at, ended }), [], () => {}));
      expect(facts.Repeats).toBe('Once, today 11:30');
    }
    expect(scheduleWords('every 30m', at)).toBe('Every 30 minutes');
  });
  it('a run just under an hour is an hour, not 60 min', () => {
    const t = (s: number) => took({ at: 0, endedAt: s * 1000, status: 'done' });
    expect(t(59)).toBe('59 s');
    expect(t(125)).toBe('2 min');
    expect(t(3540)).toBe('59 min');
    for (const s of [3570, 3599, 3600]) expect(t(s)).toBe('1.0 h');
  });
  it('shows a missed row with its count and a done row with its cost', () => {
    expect(lastWords(job({ last: { at: 1, status: 'missed', count: 3 } }))).toBe('missed x3');
    expect(lastWords(job({ last: { at: 1, status: 'done', costUsd: 0.02 } }))).toBe('done, $0.020');
    expect(lastWords(job({ last: { at: 1, status: 'done', costUsd: 0 } }))).toBe('done');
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

describe('the facts of a job', () => {
  const read = (j: CronJob) => {
    const h = renderToStaticMarkup(createElement(Facts, { items: jobFacts(j, [{ id: 'delivery-file', label: 'In a file' }], () => {}) }));
    const text = (s: string) => s.replace(/<[^>]*>/g, '');
    return Object.fromEntries([...h.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map((m) => [m[1]!, text(m[2]!)]));
  };
  const NAMES = ['Repeats', 'Last ran', 'Next run', 'Send results to', 'Folder', 'Model and reasoning', 'Approvals', 'Most to spend', 'If missed'];
  it('a job with every field', () => {
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0));
    onTestFinished(() => { vi.useRealTimers(); });
    const at = new Date(2026, 11, 22, 9, 0).getTime();
    const f = read(job({ schedule: '0 9 * * 1-5', nextAt: at + 86_400_000, deliver: ['delivery-file', 'delivery-x:room 1'], provider: 'p', model: 'm1', effort: 'high', autoApprove: true, capUsd: 0.5, catchUp: false, last: { at, status: 'done', costUsd: 0.02 } }));
    expect(Object.keys(f)).toEqual(NAMES);
    expect(f).toEqual({
      Repeats: 'At 09:00 on weekdays', 'Last ran': 'today 09:00, done, $0.020', 'Next run': 'tomorrow 09:00', 'Send results to': 'In a file, delivery-x (room 1)',
      Folder: '/w', 'Model and reasoning': 'm1, high', Approvals: 'Approve all', 'Most to spend': '$0.50 per run', 'If missed': 'Skip',
    });
  });
  it('a job with none', () => {
    const f = read(job({ nextAt: new Date(2026, 11, 23, 9, 0).getTime() }));
    expect(Object.keys(f)).toEqual(NAMES);
    expect(f).toMatchObject({ 'Last ran': 'not run yet', 'Send results to': 'Nowhere', 'Model and reasoning': 'Chat default', Approvals: 'Follow Auto-approve', 'Most to spend': 'No limit', 'If missed': 'Run once now' });
  });
  it('a paused or ended job has no next run', () => {
    expect(read(job({ paused: true }))['Next run']).toBe('paused');
    expect(read(job({ ended: true }))['Next run']).toBe('ended');
  });
});

describe('the run history', () => {
  // the server keeps them oldest first
  const runs: CronRun[] = [
    { at: 1, status: 'failed', why: 'The folder is gone.' },
    { at: 2, status: 'done', sessionId: 'c2', endedAt: 2 + 125_000, costUsd: 0.05, gone: true },
    { at: 3, status: 'stopped', sessionId: 'c3', endedAt: 4 },
    { at: 4, status: 'running', sessionId: 'c4' },
  ];
  const html = renderToStaticMarkup(createElement(RunHistory, { runs, onOpen: () => {} }));
  it('lists newest first with a count and the reason', () => {
    expect(html).toContain('Run history');
    expect(html).toContain('<span class="pcount">4</span>');
    expect(html.indexOf('running')).toBeLessThan(html.indexOf('stopped'));
    expect(html.indexOf('stopped')).toBeLessThan(html.indexOf('done'));
    expect(html.indexOf('done')).toBeLessThan(html.indexOf('failed'));
    expect(html).toContain('$0.050');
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
  it('has the approval line by the Approvals field', () => {
    expect(form({ autoApprove: true })).toContain('Jobs that follow Auto-approve: now on.');
    expect(form()).toContain('now off, so a run waits for you');
  });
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
  it('puts them in one closed group', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{"all":true,"not":[]}' });   // W63: a folder is closed at first; this one was opened
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const html = renderToStaticMarkup(createElement(Rail, { state, selected: null, onSelect: () => {}, onNew: () => {}, onPlus: () => {}, onRename: () => {}, pathBox: null }));
    expect(isScheduled(state.sessions.b!)).toBe(true);
    expect(html).toMatch(/<details class="sched"><summary>Scheduled \(2\)<\/summary>/);
    expect(html).not.toContain('<details class="sched" open');
    const before = html.slice(0, html.indexOf('<details'));
    expect(before).toContain('Plain chat');
    expect(before).not.toContain('Scheduled: Build check');
  });
});
