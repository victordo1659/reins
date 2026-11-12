// W4 C2: the draft routes over real HTTP. Real in-memory store, the fake memory backend (or none), temp folders.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseWorkflow, type RunSnapshot } from '@reins/core';
import type { Draft } from '../src/growth-types.js';
import { Redactor } from '../src/secrets.js';
import { openStore } from '../src/store.js';
import { boot, cleanup, tmpDir, type World } from './http-helpers.js';
import { fakeMemory } from './memory-fake.js';

afterEach(cleanup);

const TURN = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const KEY = 'sk-test-0123456789abcdef';
const FINISHED = ['do', 'ne'].join('');
const WF = '---\nreins: 1\nname: sample\ntask: Add CSV export\nbudget: { turns: 10, minutes: 10 }\n---\n\n## phase plan\n> Plan it.\n\n## phase build\n> Build it.\n';
const RECEIPT = { workflow: 'sample', status: FINISHED, totalTurns: 3, totalTimeMs: 1000, totalCostUsd: 0.5, unpricedTurns: 0 };

/** A stored run of `sessionId` with a snapshot and a receipt row. */
function seedRun(w: World, sessionId: string, runId: string, snapshot = true) {
  w.store.createRun({ id: runId, workflowPath: path.join(w.dir, 'runs', `${runId}.reins.md`), cwd: w.cwd });
  if (snapshot) w.store.saveSnapshot(runId, { workflow: parseWorkflow(WF).workflow!, status: FINISHED, commandResults: [{ exitCode: 0 }], events: [] } as unknown as RunSnapshot);
  w.store.appendLog(sessionId, { type: 'receipt', runId, data: RECEIPT });
}
const q = (cwd: string) => encodeURIComponent(cwd);
const target = (cwd: string, name: string) => path.join(cwd, '.reins', 'workflows', `${name}.reins.md`);
const wfDraft = (id: string, store: string): Draft => ({ id, store, cwd: '/x', by: 'user', state: 'open', title: 'T', createdAt: 1,
  body: { what: 'workflow', from: { sessionId: 's', runId: 'gone', status: 'stopped', workflow: 'sample' }, name: 'g', scope: 'project', task: '', keep: [] } });
const noteDraft = (id: string, store: string): Draft => ({ id, store, cwd: '/x', by: 'agent', state: 'open', title: 'T', createdAt: 1, body: { what: 'note', title: 'T', text: 'x' } });

async function world(o: { keys?: (cwd: string) => string; redactor?: Redactor; memory?: boolean } = {}) {
  const f = fakeMemory(o.keys ? { store: o.keys } : {});
  const w = await boot([TURN], { ...(o.memory === false ? {} : { memory: f.factory }), ...(o.redactor ? { redactor: o.redactor } : {}) });
  const id = await w.session();
  seedRun(w, id, 'r1');
  return { f, w, id };
}

describe('POST /api/drafts', () => {
  it('makes a draft; refuses a run of another session, a cwd of another store, a gone run and a run with no snapshot', async () => {
    const elsewhere = tmpDir();
    const { w, id } = await world({ keys: (c) => (c === elsewhere ? 'other-store' : 'fake-store') });
    const made = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r1' } });
    expect(made.status).toBe(200);
    expect(made.json.draft).toMatchObject({ state: 'open', by: 'user', runId: 'r1', sessionId: id, cwd: w.cwd });
    expect(made.json.draft.id).toMatch(/^d_[0-9a-f]{8}$/);
    const other = await w.session({ cwd: elsewhere });
    seedRun(w, other, 'r2');
    const wrongSession = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r2' } });
    expect([wrongSession.status, wrongSession.json.error]).toEqual([404, 'No such run in this session.']);
    const wrongStore = await w.api('POST', '/api/drafts', { body: { cwd: elsewhere, sessionId: id, runId: 'r1' } });
    expect(wrongStore.status).toBe(404);
    const gone = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'nope' } });
    expect([gone.status, gone.json.error]).toEqual([404, 'That run is no longer stored.']);
    seedRun(w, id, 'r3', false);
    const bare = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r3' } });
    expect([bare.status, bare.json.error]).toEqual([404, 'That run is no longer stored.']);
    expect((await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: 5, runId: 'r1' } })).status).toBe(400);
    expect(w.store.listDrafts('fake-store', ['open'])).toHaveLength(1);
  });
});

describe('list, get, change, decide', () => {
  it('lists open before decided; the preview targets the asked folder; PUT changes; approve writes the file and /api/workflows lists it; a second decide is 409', async () => {
    const { w, id } = await world();
    const a = (await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r1' } })).json.draft as Draft;
    const b = (await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r1' } })).json.draft as Draft;
    const got = await w.api('GET', `/api/drafts/${a.id}?cwd=${q(w.cwd)}`);
    expect(got.status).toBe(200);
    expect(got.json.preview.target).toBe(target(w.cwd, a.title));
    const put = await w.api('PUT', `/api/drafts/${a.id}`, { body: { cwd: w.cwd, name: 'csv-tool' } });
    expect(put.status).toBe(200);
    expect(put.json.draft.body.name).toBe('csv-tool');
    expect(put.json.preview.target).toBe(target(w.cwd, 'csv-tool'));
    const ok = await w.api('POST', `/api/drafts/${a.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(ok.status).toBe(200);
    expect(ok.json.draft).toMatchObject({ state: 'approved', words: 'Saved to .reins/workflows/csv-tool.reins.md.' });
    expect(fs.existsSync(target(w.cwd, 'csv-tool'))).toBe(true);
    const wf = await w.api('GET', `/api/workflows?cwd=${q(w.cwd)}`);
    expect(wf.json.workflows.map((x: { name: string }) => x.name)).toContain('csv-tool');
    const again = await w.api('POST', `/api/drafts/${a.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(again.status).toBe(409);
    const list = await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`);
    expect(list.json.drafts.map((x: Draft) => [x.id, x.state])).toEqual([[b.id, 'open'], [a.id, 'approved']]);
    expect((await w.api('POST', `/api/drafts/${b.id}/decide`, { body: { cwd: w.cwd, to: 'later' } })).status).toBe(400);
    expect((await w.api('POST', `/api/drafts/${b.id}/decide`, { body: { cwd: w.cwd, to: 'discarded' } })).json.draft.state).toBe('discarded');
    expect((await w.api('GET', `/api/drafts?cwd=${q(tmpDir())}`)).status).toBe(400);
  });

  it('ids: a bad id is 400, an id of another store is 404', async () => {
    const { w } = await world();
    expect((await w.api('GET', `/api/drafts/d_zz?cwd=${q(w.cwd)}`)).status).toBe(400);
    expect((await w.api('PUT', '/api/drafts/d_zz', { body: { cwd: w.cwd } })).status).toBe(400);
    expect((await w.api('PUT', '/api/memory/preferences/p_1234567g', { body: { cwd: w.cwd, text: 'x' } })).status).toBe(400);
    w.store.putDraft(wfDraft('d_00000001', 'fake-store'));
    w.store.putDraft(wfDraft('d_00000002', 'other-store'));
    expect((await w.api('GET', `/api/drafts/d_00000001?cwd=${q(w.cwd)}`)).status).toBe(200);
    const far = await w.api('GET', `/api/drafts/d_00000002?cwd=${q(w.cwd)}`);
    expect([far.status, far.json.error]).toEqual([404, 'No such draft.']);
  });

  it('a stored note draft is 404 on GET, PUT and decide, and is not listed', async () => {
    const { w } = await world();
    w.store.putDraft(noteDraft('d_00000005', 'fake-store'));
    const no = [404, 'No such draft.'];
    const get = await w.api('GET', `/api/drafts/d_00000005?cwd=${q(w.cwd)}`);
    const put = await w.api('PUT', '/api/drafts/d_00000005', { body: { cwd: w.cwd, text: 'x' } });
    const dec = await w.api('POST', '/api/drafts/d_00000005/decide', { body: { cwd: w.cwd, to: 'approved' } });
    expect([get, put, dec].map((r) => [r.status, r.json.error])).toEqual([no, no, no]);
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.drafts).toEqual([]);
  });

  it('POST with only noteFrom is 400 with the words', async () => {
    const { w, id } = await world();
    const r = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, noteFrom: 3 } });
    expect([r.status, r.json.error]).toEqual([400, 'sessionId and runId must be strings.']);
  });
});

describe('autoSave and PUT /api/drafts/settings', () => {
  it('GET /api/drafts answers { drafts, autoSave } with false first; the PUT turns it on and off', async () => {
    const { w } = await world();
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json).toEqual({ drafts: [], autoSave: false, chatPerDay: 3 });
    const on = await w.api('PUT', '/api/drafts/settings', { body: { key: 'drafts.autoSave', value: true } });
    expect([on.status, on.json]).toEqual([200, {}]);
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.autoSave).toBe(true);
    expect((await w.api('PUT', '/api/drafts/settings', { body: { key: 'drafts.autoSave', value: false } })).status).toBe(200);
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.autoSave).toBe(false);
  });

  it('refuses any other key and a value that is not a boolean; memory.on is left as it was', async () => {
    const { w } = await world();
    const other = await w.api('PUT', '/api/drafts/settings', { body: { key: 'memory.on', value: false } });
    expect([other.status, other.json.error]).toEqual([400, 'key must be a drafts setting.']);
    expect((await w.api('GET', '/api/memory/on')).json).toEqual({ on: true });
    const bad = await w.api('PUT', '/api/drafts/settings', { body: { key: 'drafts.autoSave', value: 'yes' } });
    expect([bad.status, bad.json.error]).toEqual([400, 'drafts.autoSave takes true or false.']);
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.autoSave).toBe(false);
  });

  it('chatPerDay reads 3, saves 5, refuses 21, 2.5 and "3"', async () => {
    const { w } = await world();
    const get = async () => (await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.chatPerDay;
    expect(await get()).toBe(3);
    const ok = await w.api('PUT', '/api/drafts/settings', { body: { key: 'drafts.chatPerDay', value: 5 } });
    expect([ok.status, ok.json]).toEqual([200, {}]);
    expect(await get()).toBe(5);
    for (const value of [21, 2.5, '3']) {
      const no = await w.api('PUT', '/api/drafts/settings', { body: { key: 'drafts.chatPerDay', value } });
      expect([no.status, no.json.error]).toEqual([400, 'drafts.chatPerDay takes a whole number from 0 to 20.']);
      expect(await get()).toBe(5);
    }
  });

  it('memory.on through drafts settings is refused and unchanged', async () => {
    const { w } = await world();
    const no = await w.api('PUT', '/api/drafts/settings', { body: { key: 'memory.on', value: false } });
    expect([no.status, no.json.error]).toEqual([400, 'key must be a drafts setting.']);
    expect((await w.api('GET', '/api/memory/on')).json).toEqual({ on: true });
  });

  it('POST /api/drafts with by auto makes a user draft and logs no row', async () => {
    const { w, id } = await world();
    w.store.appendLog(id, { type: 'message', data: { role: 'user', text: 'Add CSV export' } });
    const upTo = w.store.appendLog(id, { type: 'point', data: { id: 'r_00000001', files: [], before: 'x' } }).seq;
    const made = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, upTo, by: 'auto' } });
    expect(made.status).toBe(200);
    expect(made.json.draft.by).toBe('user');
    expect(w.store.readLog(id, 0).filter((r) => r.type === 'draft')).toEqual([]);
  });

  it('works with no memory option too', async () => {
    const w = await boot([TURN]);
    await w.session();
    expect((await w.api('PUT', '/api/drafts/settings', { body: { key: 'drafts.autoSave', value: true } })).status).toBe(200);
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.autoSave).toBe(true);
  });
});

describe('a server with no memory option', () => {
  it('drafts list under the folder key; on and cost answer; preferences are 404', async () => {
    const w = await boot([TURN]);
    const id = await w.session();
    seedRun(w, id, 'r1');
    const list = await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`);
    expect(list.status).toBe(200);
    expect(list.json).toEqual({ drafts: [], autoSave: false, chatPerDay: 3 });
    const made = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r1' } });
    expect(made.status).toBe(200);
    expect((await w.api('GET', `/api/drafts?cwd=${q(w.cwd)}`)).json.drafts).toHaveLength(1);
    expect((await w.api('GET', '/api/memory/on')).json).toEqual({ on: false });
    expect((await w.api('GET', '/api/memory/cost')).json).toEqual({ tokens: 0, sessions: 0, unpriced: 0 });
    const prefs = await w.api('GET', `/api/memory/preferences?cwd=${q(w.cwd)}`);
    expect([prefs.status, prefs.json.error]).toEqual([404, 'Memory is off for this server.']);
  });
});

describe('memory off', () => {
  it('a workflow draft still approves; /api/memory/on says false', async () => {
    const { w, id } = await world();
    expect((await w.api('GET', '/api/memory/on')).json).toEqual({ on: true });
    const a = (await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r1' } })).json.draft as Draft;
    expect((await w.api('PUT', '/api/memory/settings', { body: { key: 'memory.on', value: false } })).status).toBe(200);
    expect((await w.api('GET', '/api/memory/on')).json).toEqual({ on: false });
    const ok = await w.api('POST', `/api/drafts/${a.id}/decide`, { body: { cwd: w.cwd, to: 'approved' } });
    expect(ok.status).toBe(200);
    expect(ok.json.draft.state).toBe('approved');
  });
});

describe('drafts.boot', () => {
  it('an applying draft is open again, with the interrupted words, before the first request', async () => {
    const dir = tmpDir();
    const file = openStore(path.join(dir, 'reins.db'));
    file.putDraft({ ...wfDraft('d_00000009', 'fake-store'), state: 'applying' });
    const f = fakeMemory();
    const w = await boot([TURN], { store: file, memory: f.factory, dir });
    expect(w.store.getDraft('d_00000009')).toMatchObject({ state: 'open', words: 'Approval was interrupted. Check the result and approve again.' });
  });
});

describe('a key never gets in', () => {
  it('POST and PUT with the key are refused and nothing is stored; no reply holds it', async () => {
    const redactor = new Redactor({ home: tmpDir(), env: { A_API_KEY: KEY }, keyEnvNames: () => ['A_API_KEY'] });
    const { w, id } = await world({ redactor });
    const bad = await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: `r-${KEY}` } });
    expect(bad.status).toBe(400);
    expect(bad.text).not.toContain(KEY);
    expect(w.store.listDrafts('fake-store', ['open'])).toHaveLength(0);
    const a = (await w.api('POST', '/api/drafts', { body: { cwd: w.cwd, sessionId: id, runId: 'r1' } })).json.draft as Draft;
    const was = JSON.stringify(w.store.getDraft(a.id));
    for (const patch of [{ text: `x ${KEY}` }, { task: `x ${KEY}` }, { name: `${KEY}` }]) {
      const r = await w.api('PUT', `/api/drafts/${a.id}`, { body: { cwd: w.cwd, ...patch } });
      expect(r.status).toBe(400);
      expect(r.text).not.toContain(KEY);
    }
    expect(JSON.stringify(w.store.getDraft(a.id))).toBe(was);
    const ok = await w.api('PUT', `/api/drafts/${a.id}`, { body: { cwd: w.cwd, name: 'fine-name' } });
    expect(ok.status).toBe(200);
  });
});
