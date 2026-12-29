// W48 T4: park and resume on the server (docs/plan/w48-plan.md, the review's fixes win).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PARK_STOP_TEXT, readPark } from '../src/park/cuts.js';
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
const toolCalls = (w: LoopWorld, id: string) => w.rows(id, 'engine').filter((r) => (r.data as { type?: string }).type === 'tool_call').length;
/** A parallel run with one task chat that runs a two-phase playbook; returns once its first tool call is in. */
async function parallelTask(w: LoopWorld) {
  const base = tmpDir();
  const repo = path.join(base, 'repo');
  const dir = path.join(base, 'a');
  fs.mkdirSync(repo);
  fs.mkdirSync(dir);
  const made = await w.api('POST', '/api/parallel', { body: { title: 'Run', repo, tasks: [{ name: 'a', dir }] } });
  expect(made.status).toBe(200);
  const a = made.json.tasks[0].sessionId as string;
  const wf = path.join(dir, 'a.reins.md');
  fs.writeFileSync(wf, '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase one\n> do it\n\n## phase two\n> do more\n');
  expect((await w.post(a, 'run', { path: wf })).status).toBe(200);
  await until(() => hasCall(w, a), 20_000);
  return { a, pid: made.json.id as string };
}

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

  it('W66: the person writes on in a cut chat without Resume: its goal is judged again', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'run the long thing');
    await until(() => hasCall(w, id));
    await doPark(w, { auto: true });
    await until(() => statusOf(w, id) === 'idle', 20_000);
    await w.api('POST', '/api/park/unpark', { body: {} });
    expect((await parkOf(w)).items).toHaveLength(1);
    w.store.appendLog(id, { type: 'goal', data: { text: 'finish all steps' } });
    const before = w.fake.requests.length;
    w.fake.push({ text: 'moved on' }, { text: 'judged' });
    await w.say(id, 'go on');
    await until(() => w.fake.requests.length >= before + 2, 20_000);   // the reply, then the judge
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

  it('(e) Resume of a cut turn sends the resume text that names the call, the request holds INTERRUPTED, and auto-approve still holds (W66)', async () => {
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
    // The model sends the same shell call again: auto-approve is on, so no card waits for the owner.
    await until(() => toolCalls(w, id) === 2, 20_000);
    await new Promise((r) => setTimeout(r, 1000));   // time for a card to open, if one would
    const answered = new Set(w.rows(id, 'answer').map((r) => (r.data as { questionId?: string }).questionId));
    expect(w.rows(id, 'question').filter((r) => !answered.has((r.data as { id?: string }).id))).toEqual([]);
    expect(statusOf(w, id)).toBe('running');
    const last = bodies(w).find((b) => b.includes('[Reins resume]'))!;
    expect(last).toContain('may or may not have run');
    expect(last).toContain('setTimeout');
    expect(last).toContain(INTERRUPTED);
    // Resume twice: the item is gone.
    expect((await act(w, item.key, 'resume')).status).toBe(409);
  });

  it('W66: the Park button tells the agent, which ends its own turn; Resume goes on from its last message', async () => {
    const w = await bootLoop([]);
    const SHORT = { toolCalls: [{ id: 'toolu_s', name: SH, args: JSON.stringify({ command: 'node -e "setTimeout(()=>{},2500)"' }) }] };
    w.fake.push(SHORT, { text: 'Half done. Next: step two.' });
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'go');
    await until(() => hasCall(w, id));
    await doPark(w);
    await until(() => statusOf(w, id) === 'idle', 30_000);
    expect(bodies(w).at(-1)).toContain('The user pressed Park');
    expect(w.rows(id, 'card_queued')).toEqual([]);   // it was not stopped
    await until(() => readPark(w.dir)!.items[0]?.wrapped === true, 10_000);
    const [item] = (await parkOf(w)).items;
    w.fake.push({ text: 'going on' });
    expect((await act(w, item.key, 'resume')).status).toBe(200);
    await until(() => bodies(w).some((b) => b.includes('You wrapped up then')), 20_000);
  });

  it('W66: the agent parks its own chat with reins_park; Reins is not parked, and a message from the user clears the item', async () => {
    const w = await bootLoop([]);
    const PARK = { toolCalls: [{ id: 'toolu_p', name: 'reins_call', args: JSON.stringify({ id: 'tool:reins_park', input: {} }) }] };
    w.fake.push({ toolCalls: [{ id: 'toolu_l', name: 'reins_load', args: JSON.stringify({ id: 'tool:reins_park' }) }] }, PARK, { text: 'Parked. Next: step two.' });
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    w.store.appendLog(id, { type: 'goal', data: { text: 'finish all steps' } });   // its judge would send a fourth request and go on
    await w.say(id, 'park it, we go on tomorrow');
    await until(() => statusOf(w, id) === 'idle' && w.fake.requests.length === 3, 30_000);
    const st = await parkOf(w);
    expect(st.parked).toBe(false);
    expect(st.items).toEqual([expect.objectContaining({ sessionId: id, what: 'turn', wrapped: true })]);
    w.fake.push({ text: 'ok' });
    expect((await w.say(id, 'go on')).status).toBe(200);
    await until(() => w.fake.requests.length >= 4, 20_000);   // the goal goes on too, so its judge may ask right after
    expect((await parkOf(w)).items).toEqual([]);
  });

  it('B3: parked, nothing sends a request by itself; a message of the person ends the park and is sent (W67)', async () => {
    const w = await bootLoop([{ text: 'one' }, { text: 'two' }]);
    const id = await w.session();
    await w.say(id, 'hi');
    await w.settled(id, 1);
    await doPark(w);
    const sent = w.fake.requests.length;
    expect((await w.post(id, 'compress')).status).toBe(409);
    await new Promise((r) => setTimeout(r, 300));
    expect(w.fake.requests.length).toBe(sent);
    expect((await parkOf(w)).parked).toBe(true);
    expect((await w.say(id, 'go on')).status).toBe(200);
    expect((await parkOf(w)).parked).toBe(false);
    await until(() => w.fake.requests.length > sent, 20_000);
  });

  it('W67: parking one chat leaves the other one running; a message in the parked one goes on', async () => {
    const w = await bootLoop([]);
    w.store.putSetting('autoApprove', true);
    const [a, b] = [await w.session(), await w.session()];
    w.fake.push(HANG_CALL);
    await w.say(a, 'hang');
    await until(() => w.fake.requests.length === 1, 20_000);
    w.fake.push(HANG_CALL);
    await w.say(b, 'hang too');
    await until(() => w.fake.requests.length === 2, 20_000);
    expect((await w.api('POST', '/api/park', { body: { only: a } })).status).toBe(200);
    const st = await parkOf(w);
    expect(st.parked).toBe(false);
    expect(st.items.map((i: { sessionId: string }) => i.sessionId)).toEqual([a]);
    await w.card(a, '', 'stop');
    await until(() => statusOf(w, a) === 'idle', 20_000);
    expect(statusOf(w, b)).toBe('running');
    w.fake.push({ text: 'going on' });
    expect((await w.say(a, 'go on')).status).toBe(200);
    await until(() => statusOf(w, a) === 'idle' && w.fake.requests.length >= 3, 20_000);
    expect((await parkOf(w)).items).toEqual([]);
    expect((await w.api('POST', '/api/park', { body: { only: 'nope' } })).status).toBe(404);
    await w.card(b, '', 'stop');
  });

  it('F1 B1: a wake in a cut chat waits past Unpark until that item is resumed or dismissed', async () => {
    const w = await bootLoop([]);
    const BG = { toolCalls: [{ id: 'toolu_b', name: SH, args: JSON.stringify({ command: 'node -e "setTimeout(()=>{},800)"', background: true }) }] };
    w.fake.push(BG, HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const id = await w.session();
    await w.say(id, 'start both');
    // The background item ends while the turn still hangs, so its wake waits for the chat to be idle.
    await until(() => w.rows(id, 'bg_ended').length > 0, 20_000);
    await doPark(w, { auto: true });
    await until(() => statusOf(w, id) === 'idle', 20_000);
    const sent = w.fake.requests.length;
    await new Promise((r) => setTimeout(r, 500));
    expect(w.fake.requests.length).toBe(sent);
    w.fake.push({ text: 'woke' });
    // Unpark: the chat still has its open turn item, so the wake does not start a turn in it with no ask.
    await w.api('POST', '/api/park/unpark', { body: {} });
    await new Promise((r) => setTimeout(r, 500));
    expect(w.fake.requests.length).toBe(sent);
    // Dismiss that item: now the wake goes out.
    const [item] = (await parkOf(w)).items;
    expect((await act(w, item.key, 'dismiss')).status).toBe(200);
    await until(() => w.fake.requests.length > sent, 20_000);
    expect(bodies(w).at(-1)).toContain('b1');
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

  it('W58: a stale lock with no cut chat gives `stopped` from last-run.json; Dismiss all clears it; no file gives none', async () => {
    const stale = (dir: string) => {
      const lockFile = path.join(dir, 'serve.lock');
      fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999, port: 1, token: 't', boot: 0 }));
      return lockFile;
    };
    const dir = tmpDir();
    const alive = Date.now() - 60_000;
    fs.writeFileSync(path.join(dir, 'last-run.json'), JSON.stringify({ pid: 999_999, start: alive, alive, heapMb: 100, limitMb: 4200 }));
    const w = await bootLoop([], { dir, lockFile: stale(dir) });
    const st = await parkOf(w);
    expect(st.items).toEqual([]);
    expect(st.stopped).toEqual({ at: alive, words: 'no reason was written', about: true });
    expect((await w.api('POST', '/api/park/dismiss-all', { body: {} })).json.stopped).toBeUndefined();
    // The first start after the update has no last-run.json: the stale lock alone says nothing.
    const fresh = tmpDir();
    const w2 = await bootLoop([], { dir: fresh, lockFile: stale(fresh) });
    expect((await parkOf(w2)).stopped).toBeUndefined();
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

  it('a run waiting at its gate is not stopped by a park: no stop card, the park ends, and the run is an item that stays resumable', async () => {
    const w = await bootLoop([{ text: 'did it' }]);
    const id = await w.session();
    expect((await w.say(id, 'fix it', [{ tag: 'gate' }])).status).toBe(200);
    await askedQuestion(w.store, id, 'gate', 20_000);
    await w.srv.park({ auto: true });
    expect(w.rows(id, 'run_stopped')).toEqual([]);
    expect((await parkOf(w)).items).toEqual([expect.objectContaining({ what: 'run', sessionId: id })]);
    await w.srv.close();
    expect(w.rows(id, 'run_stopped')).toEqual([]);
  });

  it('a manual park of a turn waiting on a tool question stops it at once (no wait on a call that never started)', async () => {
    const w = await bootLoop([{ tools: [HANG] }]);
    const id = await w.session();
    await w.say(id, 'go');
    await askedQuestion(w.store, id, 'tool', 20_000);
    const r = await doPark(w);
    expect(r.json.items).toEqual([expect.objectContaining({ what: 'turn', sessionId: id })]);
    await until(() => statusOf(w, id) === 'idle', 10_000);
  });

  it('a run resumed from an item and cut again comes back as a new item (review non-blocking 3)', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const flow = path.join(w.cwd, 'two.reins.md');
    fs.writeFileSync(flow, '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase one\n> do the first thing\n\n## phase two\n> do the second thing\n\n## phase three\n> do the third thing\n');
    const id = await w.session();
    expect((await w.post(id, 'run', { path: flow })).status).toBe(200);
    await until(() => hasCall(w, id), 20_000);
    await w.srv.park({ auto: true });
    const [first] = (await parkOf(w)).items;
    expect(first).toMatchObject({ what: 'run' });
    const calls = w.rows(id, 'engine').filter((r) => (r.data as { type?: string }).type === 'tool_call').length;
    w.fake.push(HANG_CALL);
    expect((await act(w, first.key, 'resume')).status).toBe(200);
    await until(() => w.rows(id, 'engine').filter((r) => (r.data as { type?: string }).type === 'tool_call').length > calls, 20_000);
    await w.srv.park({ auto: true });
    const items = (await parkOf(w)).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ what: 'run', sessionId: id });
    expect(items[0].key).not.toBe(first.key);
  });

  it('B7: a cut in a parallel task chat is one parallel item, and its Resume goes through the parallel run', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const base = tmpDir();
    const repo = path.join(base, 'repo');
    const dir = path.join(base, 'a');
    fs.mkdirSync(repo);
    fs.mkdirSync(dir);
    const made = await w.api('POST', '/api/parallel', { body: { title: 'Run', repo, tasks: [{ name: 'a', dir }] } });
    expect(made.status).toBe(200);
    const a = made.json.tasks[0].sessionId as string;
    const wf = path.join(dir, 'a.reins.md');
    fs.writeFileSync(wf, '---\nreins: 1\nname: t\nbudget: { turns: 30, minutes: 30 }\nalways: []\n---\n\n## phase one\n> do it\n\n## phase two\n> do more\n');
    expect((await w.post(a, 'run', { path: wf })).status).toBe(200);
    await until(() => hasCall(w, a), 20_000);
    await w.srv.park({ auto: true });
    const items = (await parkOf(w)).items;
    expect(items).toEqual([expect.objectContaining({ what: 'parallel', parallelId: made.json.id, key: `parallel:${made.json.id}:0` })]);
    w.fake.push({ text: 'REINS: done' }, { text: 'REINS: done' });
    expect((await act(w, items[0].key, 'resume')).status).toBe(200);
    await until(() => w.rows(a, 'run_finished').length > 0, 20_000);
    expect(w.rows(a, 'run_stopped')).toEqual([]);
  });

  it('F1 B3: a parallel run resumed from an item and cut again comes back as a new item', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const { a } = await parallelTask(w);
    await w.srv.park({ auto: true });
    const [first] = (await parkOf(w)).items;
    expect(first).toMatchObject({ what: 'parallel' });
    const calls = toolCalls(w, a);
    w.fake.push(HANG_CALL);
    expect((await act(w, first.key, 'resume')).status).toBe(200);
    await until(() => toolCalls(w, a) > calls, 20_000);
    await w.srv.park({ auto: true });
    const items = (await parkOf(w)).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ what: 'parallel', parallelId: first.parallelId });
    expect(items[0].key).not.toBe(first.key);
  });

  it('F1 B4: a parallel Resume that resumes no task answers 409 and the item stays open', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const { a } = await parallelTask(w);
    await w.srv.park({ auto: true });
    const [item] = (await parkOf(w)).items;
    // The owner stops the paused run in its chat: nothing in the run can resume now.
    const q = await askedQuestion(w.store, a, 'resume', 20_000);
    expect((await w.answer(a, q.id, 'stop')).status).toBe(200);
    await until(() => w.rows(a, 'run_stopped').length > 0 && statusOf(w, a) === 'idle', 20_000);
    const r = await act(w, item.key, 'resume');
    expect(r.status).toBe(409);
    expect(r.json.error).toContain('Nothing in this parallel run could resume');
    expect((await parkOf(w)).items.map((i: { key: string }) => i.key)).toEqual([item.key]);
  });

  it('F1 B5: after a restart, a parallel Resume goes on in each task with no second resume click', async () => {
    const fake = await startFakeProvider();
    const store = openStore(':memory:');
    const dir = tmpDir();
    fake.push(HANG_CALL);
    const w1 = await bootLoop([], { provider: fake, store, dir });
    w1.store.putSetting('autoApprove', true);
    const { a, pid } = await parallelTask(w1);
    await w1.srv.park({ auto: true });
    const [item] = (await parkOf(w1)).items;
    await w1.srv.close();

    fake.push({ text: 'REINS: done' }, { text: 'REINS: done' });
    const w2 = await bootLoop([], { provider: fake, store, dir });
    w2.store.putSetting('autoApprove', false);
    const st = await parkOf(w2);
    expect(st.items).toEqual([expect.objectContaining({ key: item.key, what: 'parallel', parallelId: pid })]);
    expect((await act(w2, item.key, 'resume')).status).toBe(200);
    await until(() => w2.rows(a, 'run_finished').length > 0, 30_000);
    expect(w2.rows(a, 'run_stopped')).toEqual([]);
  });

  it('F1 NB11: parking the chat that started a parallel run pauses the run tasks, it does not stop the run', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const { a, pid } = await parallelTask(w);
    w.store.patchParallel(pid, { phase: 'running' });
    // The owner chat: its newest note names the run, which is what the chat's Stop reaches.
    const owner = await w.session();
    w.store.appendLog(owner, { type: 'note', data: { run: pid, text: 'Started a parallel run.' } });
    w.fake.push(HANG_CALL);
    expect((await w.say(owner, 'go')).status).toBe(200);
    await until(() => hasCall(w, owner), 20_000);
    await w.srv.park({ auto: true });
    await until(() => w.rows(a, 'run_paused').length > 0 || w.rows(a, 'run_stopped').length > 0, 20_000);
    expect(w.rows(a, 'run_stopped')).toEqual([]);
    expect(w.rows(a, 'run_paused').length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 300));
    // Only the park's own card reaches the task: no plain Stop of the whole run from the owner chat (whose job would be halted).
    expect(w.rows(a, 'card_queued').map((r) => (r.data as { card: string }).card)).toEqual([PARK_STOP_TEXT]);
  });

  it('F1 NB4: while parked, a resume answer in the chat and the parallel resume route answer 409', async () => {
    const w = await bootLoop([]);
    w.fake.push(HANG_CALL);
    w.store.putSetting('autoApprove', true);
    const { a, pid } = await parallelTask(w);
    await w.srv.park({ auto: true });
    expect((await parkOf(w)).parked).toBe(true);
    const q = await askedQuestion(w.store, a, 'resume', 20_000);
    const ans = await w.api('POST', `/api/sessions/${a}/answer`, { body: { questionId: q.id, answer: 'resume' } });
    expect(ans.status).toBe(409);
    expect(ans.json.error).toBe(PARKED_WORDS);
    const route = await w.api('POST', `/api/parallel/${pid}/resume`, { body: {} });
    expect(route.status).toBe(409);
    expect(route.json.error).toBe(PARKED_WORDS);
    // Unpark: the answer goes through.
    await w.api('POST', '/api/park/unpark', { body: {} });
    expect((await w.api('POST', `/api/sessions/${a}/answer`, { body: { questionId: q.id, answer: 'resume' } })).status).toBe(200);
  });

  it('the stream sends a park event when the state changes', async () => {
    const w = await bootLoop([]);
    const ctl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${w.srv.port}/api/stream`, { headers: { authorization: `Bearer ${w.srv.token}` }, signal: ctl.signal });
    let seen = '';
    const reader = (async () => { const dec = new TextDecoder(); try { for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) seen += dec.decode(c); } catch { /* aborted */ } })();
    await until(() => seen.includes('replay_done'));
    await doPark(w);
    await until(() => seen.includes('event: park'));
    ctl.abort();
    await reader;
  });

  it('F1 NB2: a login item that fails at start prints its note', async () => {
    const said = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const login = { platform: 'win32', fs: { mkdir: () => {}, write: () => {}, rm: () => {} }, run: () => ({ status: 1, error: 'access denied' }) };
      const store = openStore(':memory:');
      store.putSetting('start.atLogin', true);
      await bootLoop([], { login, store });
      expect(said.mock.calls.map((c) => String(c[0])).join('')).toContain('Reins could not set the login item: access denied');
    } finally { said.mockRestore(); }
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
