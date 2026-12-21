// W48 T4: park and resume on the server (docs/plan/w48-plan.md, the review's fixes win).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPark } from '../src/park/cuts.js';
import { PARKED_WORDS } from '../src/mods/park/park.js';
import { shellToolName } from '../src/loop/tools.js';
import { INTERRUPTED } from '../src/loop/pairs.js';
import { Redactor } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { until } from './helpers.js';
import { askedQuestion, bootLoop, cleanup, tmpDir, type LoopWorld } from './http-helpers.js';

afterEach(async () => { await cleanup(); });
vi.setConfig({ testTimeout: 60_000 });

const SH = shellToolName(process.platform);
const HANG = { name: SH, input: { command: 'node -e "setTimeout(()=>{},120000)"' } };
const HANG_CALL = { toolCalls: [{ id: 'toolu_h', name: HANG.name, args: JSON.stringify(HANG.input) }] };
const hasCall = (w: LoopWorld, id: string) => w.rows(id, 'engine').some((r) => (r.data as { type?: string }).type === 'tool_call');
const statusOf = (w: LoopWorld, id: string) => (w.rows(id, 'status').at(-1)?.data as { status?: string } | undefined)?.status;
const parkOf = (w: LoopWorld) => w.api('GET', '/api/park').then((r) => r.json);
const doPark = (w: LoopWorld, body: Record<string, unknown> = {}) => w.api('POST', '/api/park', { body });
const act = (w: LoopWorld, key: string, what: 'resume' | 'dismiss') => w.api('POST', `/api/park/items/${encodeURIComponent(key)}`, { body: { act: what } });
const bodies = (w: LoopWorld) => w.fake.requests.map((r) => JSON.stringify(r.body));

describe('park', () => {
  it('(a) an auto park during a hanging shell call: a park_note, a turn item in park.json, and new work answers 409', async () => {
    const w = await bootLoop([{ tools: [HANG] }]);
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'run the long thing');
    await until(() => hasCall(w, id));
    const r = await doPark(w, { auto: true });
    expect(r.status).toBe(200);
    expect(r.json.parked).toBe(true);
    await until(() => statusOf(w, id) === 'idle', 20_000);
    expect(w.rows(id, 'park_note')).toHaveLength(1);
    const items = readPark(w.dir)!.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ sessionId: id, what: 'turn' });
    expect(items[0]!.calls?.[0]).toContain('setTimeout');
    const sent = w.fake.requests.length;
    const again = await w.say(id, 'more');
    expect(again.status).toBe(409);
    expect(again.json.error).toBe(PARKED_WORDS);
    expect((await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: 'fake' } })).status).toBe(409);
    expect(w.fake.requests.length).toBe(sent);
    // Unpark lets work in again; the item stays until it is resumed or dismissed.
    expect((await w.api('POST', '/api/park/unpark', { body: {} })).json.parked).toBe(false);
    expect((await parkOf(w)).items).toHaveLength(1);
  });

  it('(c) a turn stopped by hand before park gives no item; a second park is fine', async () => {
    const w = await bootLoop([{ tools: [HANG] }]);
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'go');
    await until(() => hasCall(w, id));
    await w.card(id, '', 'stop');
    await until(() => statusOf(w, id) === 'idle', 20_000);
    expect((await doPark(w)).json.items).toEqual([]);
    expect((await doPark(w, { auto: true })).status).toBe(200);
    expect((await parkOf(w)).items).toEqual([]);
  });

  it('(e) Resume of a cut turn sends the resume text that names the call, the request holds INTERRUPTED, and auto-approve is off for it (B5)', async () => {
    // Only the tool call is queued: a turn's trailing text would be spent by the resume.
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL, { ...HANG_CALL, on: '[Reins resume]' });
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'go');
    await until(() => hasCall(w, id));
    await doPark(w, { auto: true });
    await until(() => statusOf(w, id) === 'idle', 20_000);
    const [item] = (await parkOf(w)).items;
    const res = await act(w, item.key, 'resume');
    expect(res.status).toBe(200);
    expect(res.json.parked).toBe(false);
    expect(res.json.items).toEqual([]);
    // The model sends the same shell call again: with auto-approve on everywhere, it still asks.
    const q = await askedQuestion(w.store, id, 'tool', 20_000);
    expect(q.prompt).toContain('setTimeout');
    const last = bodies(w).find((b) => b.includes('[Reins resume]'))!;
    expect(last).toContain('may or may not have run');
    expect(last).toContain('setTimeout');
    expect(last).toContain(INTERRUPTED);
    // Resume twice: the item is gone.
    expect((await act(w, item.key, 'resume')).status).toBe(409);
  });

  it('B3: parked, a wake or a channel-like internal message sends no request', async () => {
    const w = await bootLoop([{ text: 'one' }, { text: 'two' }]);
    const id = await w.session();
    await w.say(id, 'hi');
    await w.settled(id, 1);
    await doPark(w);
    const sent = w.fake.requests.length;
    expect((await w.post(id, 'compress')).status).toBe(409);
    expect((await w.card(id, 'now', 'now')).status).toBe(409);
    await new Promise((r) => setTimeout(r, 300));
    expect(w.fake.requests.length).toBe(sent);
  });

  it('(b) + B2 + B4: an auto park during a playbook run pauses it (no run_stopped); after a restart Reins is not parked and Resume goes on from the next step', async () => {
    const fake = await startFakeProvider();
    const store = openStore(':memory:');
    const dir = tmpDir();
    fake.push({ text: 'REINS: done' }, HANG_CALL);
    const w1 = await bootLoop([], { provider: fake, store, dir });
    w1.store.putSetting('autoApprove', true);
    const flow = path.join(w1.cwd, 'two.reins.md');
    fs.writeFileSync(flow, '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase one\n> do the first thing\n\n## phase two\n> do the second thing\n\n## phase three\n> do the third thing\n');
    const id = await w1.session();
    expect((await w1.post(id, 'run', { path: flow })).status).toBe(200);
    await until(() => hasCall(w1, id), 20_000);
    await w1.srv.park({ auto: true });
    expect(w1.rows(id, 'run_paused').length).toBeGreaterThan(0);
    expect(w1.rows(id, 'run_stopped')).toEqual([]);
    const [item] = (await parkOf(w1)).items;
    expect(item).toMatchObject({ what: 'run', sessionId: id });
    await w1.srv.close();
    expect(w1.rows(id, 'run_stopped')).toEqual([]);

    const firstStep = (w1.rows(id, 'step_started')[0]!.data as { step?: unknown }).step;
    const seqBefore = w1.store.readLog(id).at(-1)!.seq;
    fake.push({ text: 'REINS: done' }, { text: 'REINS: done' });
    const w2 = await bootLoop([], { provider: fake, store, dir });
    const st = await parkOf(w2);
    expect(st.parked).toBe(false);
    expect(st.items.map((i: { key: string }) => i.key)).toEqual([item.key]);
    const before = fake.requests.length;
    await new Promise((r) => setTimeout(r, 500));
    expect(fake.requests.length).toBe(before);   // nothing resumes by itself
    const res = await act(w2, item.key, 'resume');
    expect(res.status).toBe(200);
    await until(() => w2.rows(id, 'run_finished').length > 0, 30_000);
    const later = w2.rows(id, 'step_started').filter((r) => r.seq > seqBefore).map((r) => (r.data as { step?: unknown }).step);
    expect(later.length).toBeGreaterThan(0);
    expect(later).not.toContain(firstStep);
  });

  it('(d) a stale serve.lock with a dead pid and a running chat: how sudden, one turn item, still one after two more starts', async () => {
    const store = openStore(':memory:');
    const dir = tmpDir();
    const fake = await startFakeProvider();
    const w1 = await bootLoop([], { provider: fake, store, dir });
    const id = await w1.session();
    await w1.srv.close();
    // A chat that was running when the process died.
    store.appendLog(id, { type: 'message', data: { role: 'user', text: 'mid work' } });
    store.appendLog(id, { type: 'status', data: { status: 'running' } });
    const lockFile = path.join(dir, 'serve.lock');
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999, port: 1, token: 't', boot: 0 }));
    for (let n = 0; n < 3; n++) {
      const w = await bootLoop([], { provider: fake, store, dir, lockFile });
      const st = await parkOf(w);
      if (n === 0) expect(st.how).toBe('sudden');
      expect(st.parked).toBe(false);
      expect(st.items.filter((i: { what: string }) => i.what === 'turn')).toHaveLength(1);
      await w.srv.close();
    }
    expect(fake.requests).toHaveLength(0);
  });

  it('(f) a key in a cut background command shows hidden ([key NAME]) in GET /api/park and park.json', async () => {
    const KEY = 'sk-park-0123456789abcdefXYZ';
    const redactor = new Redactor({ home: tmpDir(), env: { P_API_KEY: KEY }, keyEnvNames: () => ['P_API_KEY'] });
    const w = await bootLoop([{ tools: [{ name: SH, input: { command: `node -e "setTimeout(()=>{},120000)" ${KEY}`, background: true } }], text: 'started' }], { redactor });
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'start it');
    await w.settled(id, 1, 20_000);
    const st = (await doPark(w)).json;
    const bg = st.items.find((i: { what: string }) => i.what === 'background');
    expect(bg.bg.command).toContain('[key P_API_KEY]');
    expect(JSON.stringify(st)).not.toContain(KEY);
    expect(fs.readFileSync(path.join(w.dir, 'park.json'), 'utf8')).not.toContain(KEY);
    // A command that held a key cannot run again.
    const r = await act(w, bg.key, 'resume');
    expect(r.status).toBe(409);
  });

  it('login-plain and the PUT of start.atLogin run the login plan through the fakes', async () => {
    const ran: string[][] = [];
    const wrote: string[] = [];
    const login = { platform: 'win32', fs: { mkdir: () => {}, write: (p: string) => { wrote.push(p); }, rm: () => {} }, run: (cmd: string, args: string[]) => { ran.push([cmd, ...args]); return { status: 0 }; } };
    const w = await bootLoop([], { login });
    expect((await w.api('PUT', '/api/restore/settings', { body: { key: 'start.atLogin', value: true } })).status).toBe(200);
    expect(wrote.some((p) => p.endsWith('start-reins.vbs'))).toBe(true);
    expect(ran.at(-1)!.slice(0, 2)).toEqual(['reg', 'add']);
    const off = await w.api('POST', '/api/park/login-plain', { body: { on: false } });
    expect(off.json).toEqual({ ok: true });
    expect(ran.at(-1)!.slice(0, 2)).toEqual(['reg', 'delete']);
  });
});
