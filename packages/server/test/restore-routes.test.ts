// The W5 routes through HTTP (plan C2): restore points, check, templates, folder question, drafts, settings. Real git, the real loop on the fake Messages server.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore, type LogRow } from '../src/store.js';
import { startServer, type Server } from '../src/server.js';
import { Redactor } from '../src/secrets.js';
import type { PointRow, RestorePreview } from '../src/safety-types.js';
import { bootLoop, cleanup, PROBE, idleMachine, tmpDir, type BootOptions, type LoopWorld } from './http-helpers.js';
import { until } from './helpers.js';
import { fakeMemory } from './memory-fake.js';
import { testEngine } from './test-engine.js';

const git = spawnSync('git', ['--version']).status === 0;
if (!git && process.env.REINS_REQUIRE_REAL === '1') throw new Error('git is required');

const TURN = { text: 'ONE' };
const WRITE = { on: 'make cart', tools: [{ name: 'Write', input: { file_path: 'cart.js', content: 'one\n' } }] };
type W = LoopWorld;

afterEach(cleanup);

/** A server whose fake model writes `cart.js` for a message holding "make cart" (and answers a message holding "slow" after 4 s, when asked to). */
async function world(o: { slow?: boolean; memory?: BootOptions['memory'] } = {}) {
  const rules = [...(o.slow ? [{ on: 'slow', delayMs: 4000 }] : []), WRITE];
  const w = await bootLoop([...Array.from({ length: 10 }, () => rules).flat(), ...Array.from({ length: 10 }, () => TURN)], { ...(o.memory ? { memory: o.memory } : {}) });
  const id = await w.session();
  return { w, id };
}
const rowsOf = (w: W, id: string): LogRow[] => w.store.readLog(id);
const idle = (w: W, id: string, n = 1) => until(() => rowsOf(w, id).filter((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle').length >= n);
const points = (w: W, id: string) => rowsOf(w, id).filter((r) => r.type === 'point').map((r) => r.data as PointRow);
async function job(w: W, id: string, text = 'make cart', n = 1) {
  const r = await w.api('POST', `/api/sessions/${id}/message`, { body: { text } });
  expect(r.status).toBe(200);
  await idle(w, id, n);
}

describe.skipIf(!git)('restore routes (real git)', () => {
  it('1: a job that writes a file logs a point with exactly that file, and the preview lists it as added', async () => {
    const { w, id } = await world();
    await job(w, id);
    const p = points(w, id);
    expect(p).toHaveLength(1);
    expect(p[0]!.files.map((f) => f.path)).toEqual(['cart.js']);
    const r = await w.api('GET', `/api/sessions/${id}/restore?point=${p[0]!.id}&to=before`);
    expect(r.status).toBe(200);
    const pv = r.json as RestorePreview;
    expect(pv.files.map((f) => [f.path, f.was])).toEqual([['cart.js', 'added']]);
    expect(pv.current).toMatch(/^[0-9a-f]{40}$/);
  });

  it('2: file= answers a patch; a path outside the list is 400', async () => {
    const { w, id } = await world();
    await job(w, id);
    const pid = points(w, id)[0]!.id;
    const r = await w.api('GET', `/api/sessions/${id}/restore?point=${pid}&to=before&file=cart.js`);
    expect(r.status).toBe(200);
    expect(String(r.json.patch)).toContain('cart');
    expect((await w.api('GET', `/api/sessions/${id}/restore?point=${pid}&to=before&file=other.js`)).status).toBe(400);
  });

  it('3: apply puts the files back and logs a point_choice through the real Session.choose', async () => {
    const { w, id } = await world();
    await job(w, id);
    const pid = points(w, id)[0]!.id;
    const pv = (await w.api('GET', `/api/sessions/${id}/restore?point=${pid}&to=before`)).json as RestorePreview;
    const r = await w.api('POST', `/api/sessions/${id}/restore`, { body: { point: pid, to: 'before', current: pv.current } });
    expect(r.status).toBe(200);
    expect(r.json.choice.to).toBe('restored');
    expect(fs.existsSync(path.join(w.cwd, 'cart.js'))).toBe(false);
    expect(rowsOf(w, id).filter((x) => x.type === 'point_choice')).toHaveLength(1);
  });

  it('4: apply is 409 while a turn runs (the real Session.status reaches the flow), and applies when idle', async () => {
    const { w, id } = await world({ slow: true });
    await job(w, id);
    const pid = points(w, id)[0]!.id;
    const pv = (await w.api('GET', `/api/sessions/${id}/restore?point=${pid}&to=before`)).json as RestorePreview;
    await w.api('POST', `/api/sessions/${id}/message`, { body: { text: 'slow' } });
    await until(() => w.srv && rowsOf(w, id).some((r) => r.type === 'status' && (r.data as { status?: string }).status === 'running'));
    const r = await w.api('POST', `/api/sessions/${id}/restore`, { body: { point: pid, to: 'before', current: pv.current } });
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('Wait until the AI is done, or press Stop.');
    await w.api('POST', `/api/sessions/${id}/card`, { body: { kind: 'stop', text: '' } });
    await idle(w, id, 2);
  });

  it('5: a point of another chat is 404 through HTTP', async () => {
    const { w, id } = await world();
    await job(w, id);
    const pid = points(w, id)[0]!.id;
    const other = await w.session();
    const r = await w.api('GET', `/api/sessions/${other}/restore?point=${pid}&to=before`);
    expect(r.status).toBe(404);
    expect(r.json.error).toBe('No such restore point in this chat.');
  });

  it('6: a job that writes no file logs no point (and the pair above logged one)', async () => {
    const { w, id } = await world();
    await job(w, id, 'just talk');
    expect(points(w, id)).toHaveLength(0);
    await job(w, id, 'make cart', 2);
    expect(points(w, id)).toHaveLength(1);
  });

  it('7: create refuses network paths before any stat, and takes a real folder', async () => {
    const { w } = await world();
    const words = 'Reins does not open network folders typed here. Use Open a project folder.';
    const typed = ['//srv/x/y', '/\\srv/x/y', ...(process.platform === 'win32' ? ['\\\\srv\\x\\y', '\\/srv/x/y'] : [])];
    for (const cwd of typed) {
      const r = await w.api('POST', '/api/sessions', { body: { cwd, engine: 'claude-sub' } });
      expect([r.status, r.json.error]).toEqual([400, words]);
    }
    expect((await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: 'claude-sub' } })).status).toBe(200);
  });

  it('9: choose kept is 200 and logs a row; restored is 400', async () => {
    const { w, id } = await world();
    await job(w, id);
    const pid = points(w, id)[0]!.id;
    expect((await w.api('POST', `/api/sessions/${id}/choose`, { body: { point: pid, to: 'kept' } })).status).toBe(200);
    expect(rowsOf(w, id).filter((x) => x.type === 'point_choice')).toHaveLength(1);
    const r = await w.api('POST', `/api/sessions/${id}/choose`, { body: { point: pid, to: 'restored' } });
    expect(r.status).toBe(400);
    expect(rowsOf(w, id).filter((x) => x.type === 'point_choice')).toHaveLength(1);
  });

  it('10: check runs the saved command only; with none it is 400', async () => {
    const { w, id } = await world();
    await job(w, id);
    const pid = points(w, id)[0]!.id;
    const none = await w.api('POST', `/api/sessions/${id}/check`, { body: { point: pid } });
    expect([none.status, none.json.error]).toEqual([400, 'No check is set for this project.']);
    const saved = await w.api('PUT', '/api/check', { body: { cwd: w.cwd, command: `"${process.execPath}" -e 0` } });
    expect(saved.status).toBe(200);
    const r = await w.api('POST', `/api/sessions/${id}/check`, { body: { point: pid } });
    expect(r.status).toBe(200);
    await until(() => rowsOf(w, id).some((x) => x.type === 'check_ran'));
    expect((rowsOf(w, id).find((x) => x.type === 'check_ran')!.data as { check: { passed: boolean } }).check.passed).toBe(true);
  });

  it('11: /api/check finds npm test, saves it with its pin, refuses a stranger folder and two lines', async () => {
    const { w } = await world();
    fs.writeFileSync(path.join(w.cwd, 'package.json'), JSON.stringify({ scripts: { test: 'jest' } }));
    const got = await w.api('GET', `/api/check?cwd=${encodeURIComponent(w.cwd)}`);
    expect(got.json.found.command).toBe('npm test');
    expect(got.json.saved).toBeUndefined();
    const put = await w.api('PUT', '/api/check', { body: { cwd: w.cwd, command: 'npm test' } });
    expect(put.status).toBe(200);
    expect(put.json.saved.pins[0].json).toBe('scripts.test');
    expect((await w.api('GET', `/api/check?cwd=${encodeURIComponent(w.cwd)}`)).json.saved.command).toBe('npm test');
    expect((await w.api('PUT', '/api/check', { body: { cwd: tmpDir(), command: 'npm test' } })).status).toBe(400);
    expect((await w.api('PUT', '/api/check', { body: { cwd: w.cwd, command: 'npm test\nrm x' } })).status).toBe(400);
  });

  it('12: templates list, fill, refuse a bad name, and start a run from one', async () => {
    const { w, id } = await world();
    const list = await w.api('GET', '/api/templates');
    expect(list.json.templates.map((t: { id: string }) => t.id).sort()).toEqual(['template-add-feature', 'template-blank', 'template-build-task', 'template-explain', 'template-fix-tests', 'template-milestone']);
    const t = await w.api('GET', '/api/templates/template-blank?name=my-flow');
    expect(t.status).toBe(200);
    expect(String(t.json.text)).toContain('name: my-flow');
    expect((await w.api('GET', '/api/templates/template-blank?name=Bad%20Name')).status).toBe(400);
    expect((await w.api('POST', `/api/sessions/${id}/template`, { body: { template: 'template-explain', task: 'x'.repeat(4001) } })).status).toBe(400);
    const r = await w.api('POST', `/api/sessions/${id}/template`, { body: { template: 'template-explain', task: 'Explain' } });
    expect(r.status).toBe(200);
    await until(() => rowsOf(w, id).some((x) => x.type === 'run_started'));
    await idle(w, id);
  });

  it('13: restore settings: the defaults, 0 days refused, 30 days kept', async () => {
    const { w } = await world();
    const got = await w.api('GET', '/api/restore/settings');
    expect(got.json).toEqual({ 'restore.on': true, 'restore.keepDays': 14, 'restore.maxFiles': 20000, 'restore.maxFileMB': 20, 'restore.waitMs': 30000, 'restore.skip': ['node_modules/'], 'check.afterJob': true, 'check.timeoutMs': 600000, 'silence.stopSecs': 600, chatCapUsd: 0, 'loader.pinned': [], 'suggest.onMessage': true, 'shell.windows': 'powershell', ...(process.platform === 'win32' ? { gitBash: expect.any(Boolean) } : {}), 'start.atLogin': false, 'desktop.tray': true, 'bg.wake': true, 'browser.show': false, 'browser.cdpUrl': '', 'computer.cursor': true, 'fallback.models': [], 'playbook.conditions': 'model', 'goal.judgeModel': '', 'goal.stall': 3, 'parallel.fixRounds': 3, 'goal.rounds': 0, 'roles.map': {}, 'media.order': [], 'media.rows': {}, 'media.speed': 1, 'discord.showReasoning': false, 'discord.statusReactions': true, 'learn.on': true, 'learn.dayMax': 0, 'learn.dayPasses': 0, 'learn.dayUsd': 0, maxCallsPerTurn: 0, 'bg.maxMinutes': 0, 'cron.capUsd': 0, 'cron.dayUsd': 0, 'cron.maxMinutes': 0, 'cron.maxRunning': 0, 'jobs.fixTries': null, 'jobs.redirects': null });   // W33 added bg.wake..computer.cursor, W34 the next five, W40 the four learn keys, W59 the last eight
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'restore.keepDays', value: 0 } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'restore.keepDays', value: 30 } })).status).toBe(200);
    for (const [value, status] of [[0, 400], [2001, 400], [1.5, 400], [50, 200]]) expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'restore.maxFileMB', value } })).status).toBe(status);
    expect((await w.api('GET', '/api/restore/settings')).json['restore.maxFileMB']).toBe(50);
    expect((await w.api('GET', '/api/restore/settings')).json['restore.keepDays']).toBe(30);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'jobs.stall', value: 3 } })).status).toBe(400);
    // Every key the PUT takes, the GET answers: Settings pages save one key on top of what the GET gave them.
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'media.rows', value: { 'speech-edge': { 'voice.vi': 'vi-VN-HoaiMyNeural' } } } })).status).toBe(200);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'media.speed', value: 1.2 } })).status).toBe(200);
    const back = (await w.api('GET', '/api/restore/settings')).json;
    expect(back['media.rows']).toEqual({ 'speech-edge': { 'voice.vi': 'vi-VN-HoaiMyNeural' } });
    expect(back['media.speed']).toBe(1.2);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'discord.showReasoning', value: 'true' } })).status).toBe(400);
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'discord.showReasoning', value: true } })).status).toBe(200);
    expect((await w.api('GET', '/api/restore/settings')).json).toMatchObject({ 'discord.showReasoning': true });
    expect(back['media.order']).toEqual([]);
  });

  it('13b: the eight limits of W59 are saved by the PUT and answered by the GET', async () => {
    const { w } = await world();
    const set: Record<string, number> = { maxCallsPerTurn: 40, 'bg.maxMinutes': 5, 'cron.capUsd': 1.5, 'cron.dayUsd': 4, 'cron.maxMinutes': 30, 'cron.maxRunning': 2, 'jobs.fixTries': 0, 'jobs.redirects': 10 };
    for (const [key, value] of Object.entries(set)) expect((await w.api('PUT', '/api/restore/settings', { body: { key, value } })).status, key).toBe(200);
    expect((await w.api('GET', '/api/restore/settings')).json).toMatchObject(set);
    for (const key of ['jobs.fixTries', 'jobs.redirects']) expect((await w.api('PUT', '/api/restore/settings', { body: { key, value: null } })).status, key).toBe(200);
    expect((await w.api('GET', '/api/restore/settings')).json).toMatchObject({ 'jobs.fixTries': null, 'jobs.redirects': null });
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'jobs.fixTries', value: 11 } })).status).toBe(400);
  });

  it('14: the default provider is set to an installed one; an unknown id is 400', async () => {
    const { w } = await world();
    expect((await w.api('PUT', '/api/providers/default', { body: { id: 'claude-sub' } })).status).toBe(200);
    expect(w.store.getSetting('defaultProvider')).toBe('claude-sub');
    expect((await w.api('PUT', '/api/providers/default', { body: { id: 'nope' } })).status).toBe(400);
  });

  it('15: sameAsLast copies the newest chat of the folder; without it the default holds', async () => {
    const { w } = await world();
    const id = await w.session({ engine: 'claude-sub' }); // the bundled provider: it lists models and efforts
    const st = await w.api('GET', '/api/state');
    const prov = st.json.providers.find((p: { id: string }) => p.id === 'claude-sub');
    const haiku = prov.models.find((m: { label: string }) => /haiku/i.test(m.label)).id as string;
    const low = prov.efforts[0].id as string;
    expect((await w.api('POST', `/api/sessions/${id}/settings`, { body: { model: haiku, effort: low } })).status).toBe(200);
    const same = (await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: 'claude-sub', sameAsLast: true } })).json;
    expect([same.model, same.effort]).toEqual([haiku, low]);
    const plain = (await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: 'claude-sub' } })).json;
    expect(plain.model).toBe(prov.defaultModel);
    // a model the provider no longer lists is not copied
    const elsewhere = tmpDir();
    w.store.createSession({ id: 'old1', cwd: elsewhere, engine: 'claude-sub', model: 'gone-model-9', effort: 'nope' });
    const gone = (await w.api('POST', '/api/sessions', { body: { cwd: elsewhere, engine: 'claude-sub', sameAsLast: true } })).json;
    expect([gone.model, gone.effort]).toEqual([prov.defaultModel, prov.defaultEffort]);
  });

  it('16: the memory folder question: creates is served, the answer is kept', async () => {
    const fm = fakeMemory({ creates: '/x/.fake' });
    const { w } = await world({ memory: fm.factory });
    const q = `/api/memory/folder?cwd=${encodeURIComponent(w.cwd)}`;
    expect((await w.api('GET', q)).json).toEqual({ creates: '/x/.fake', answer: 'yes' });   // no question by default: unanswered counts as yes
    expect((await w.api('PUT', '/api/memory/settings', { body: { key: 'memory.askFolder', value: true } })).status).toBe(200);
    expect((await w.api('GET', q)).json).toEqual({ creates: '/x/.fake' });
    expect((await w.api('PUT', '/api/memory/folder', { body: { cwd: w.cwd, answer: 'yes' } })).status).toBe(200);
    expect((await w.api('GET', q)).json.answer).toBe('yes');
    expect((await w.api('PUT', '/api/memory/folder', { body: { cwd: w.cwd, answer: 'maybe' } })).status).toBe(400);
  });

  it('17: a draft from a chat reaches the draft module; note drafts are gone', async () => {
    const { w, id } = await world({ memory: fakeMemory().factory });
    await job(w, id);
    const upTo = rowsOf(w, id).find((r) => r.type === 'point')!.seq;
    const a = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, upTo } });
    expect(a.status).toBe(200);
    expect(a.json.draft.body.from.chat).toBe(true);
    expect((await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, noteFrom: upTo } })).status).toBe(400);
    expect((await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, upTo: 'x' } })).status).toBe(400);
  });
});

describe('tool words carry the server redactor (S20)', () => {
  it('8: a tool call of 110 letters then a key shows the mark and no 8-char prefix of the key', async () => {
    const KEY = 'sk-test-0123456789abcdef';
    const home = tmpDir();
    const redactor = new Redactor({ home, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] });
    const eng = testEngine([{ tools: [{ tool: 'Bash', input: { command: 'a'.repeat(110) + KEY } }] }]);
    const store = openStore(':memory:');
    const folder = tmpDir();
    let srv: Server | undefined;
    try {
      srv = await startServer({ store, dir: tmpDir(), probe: async () => PROBE, makeEngine: eng.makeEngine, redactor, machine: idleMachine });
      const made = await fetch(new URL('/api/sessions', srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: folder, engine: 'claude-sub' }) });
      const { id } = await made.json() as { id: string };
      const sent = await fetch(new URL(`/api/sessions/${id}/message`, srv.url), { method: 'POST', headers: { Authorization: `Bearer ${srv.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'go' }) });
      expect(sent.status).toBe(200);
      await until(() => store.readLog(id).some((r) => (r.data as { type?: string } | null)?.type === 'tool_call'));
      const call = store.readLog(id).map((r) => r.data as { type?: string; plain?: string }).find((d) => d?.type === 'tool_call')!;
      expect(call.plain).toContain('[key X_API');
      expect(call.plain).not.toContain(KEY.slice(0, 8));
    } finally {
      await srv?.close();
      store.close();
    }
  });
});

