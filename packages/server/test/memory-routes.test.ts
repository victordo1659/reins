// W3 B3: the memory routes and the server's wiring of the memory service, over real HTTP with the fake backend.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { Redactor } from '../src/secrets.js';
import { KEY_IN_IDENTITY, type Store } from '../src/store.js';
import { boot, cleanup, openStream, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';
import { fakeMemory, type FakeMemory } from './memory-fake.js';

afterEach(cleanup);

const TURN = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const KEY = 'sk-test-0123456789abcdef';
const OWN = { id: 'n_1', kind: 'alpha', title: 'Alpha note', text: 'Alpha text', own: true };
const OTHER = { id: 'n_2', kind: 'beta', title: 'Beta note', text: 'Beta text', own: false, store: 'global' };
const called = (f: FakeMemory, fn: string) => f.calls.filter((c) => c.fn === fn);

async function world(o: Partial<Omit<FakeMemory, 'factory' | 'calls'>> = {}, extra: { redactor?: Redactor } = {}) {
  const f = fakeMemory({ items: [OWN, OTHER], ...o });
  const w = await boot([TURN], { memory: f.factory, ...extra });
  const id = await w.session();
  const q = encodeURIComponent(w.cwd);
  return { f, w, id, q };
}

describe('GET /api/memory', () => {
  it('with no session: the view of the backend, the core defaults, no health', async () => {
    const f = fakeMemory();
    const w = await boot([], { memory: f.factory });
    const r = await w.api('GET', '/api/memory');
    expect(r.status).toBe(200);
    expect(r.json.on).toBe(true);
    expect(r.json.backend).toEqual({ id: 'fake-memory', label: 'Fake memory' });
    expect(r.json.core).toEqual({ on: true, scope: 'project', alwaysTokens: 500, turnTokens: 1200, recallItems: 3, timeoutMs: 1500, idleMinutes: 30, maxProjects: 4, storeRuns: true, prefTokens: 300, userTokens: 500, projectTokens: 1000, hardCap: false, draftRuns: true, curator: true, staleDays: 14, hideDays: 30, notUseful: 2, tidyHours: 24, auto: true, storeChats: true, askFolder: false, autoCentsDay: 0, autoGapMin: 15, autoMaxChars: 600, autoPauseHours: 6, autoWaitMs: 2000, autoTimeoutMs: 90000 });
    expect(r.json.settings.map((s: { key: string; value: unknown }) => [s.key, s.value])).toEqual([['mode', 'a'], ['extra', false], ['program', '']]);
    expect(r.json.actions).toEqual([{ id: 'check', label: 'Check' }]);
    expect(r.json.lines).toEqual([{ text: 'Fake memory 1.0' }]);
    expect(r.json).not.toHaveProperty('health');
  });

  it('with a session: the health of its folder; a folder that is not open is a 400 with words', async () => {
    const { w, q } = await world();
    const r = await w.api('GET', `/api/memory?cwd=${q}`);
    expect(r.status).toBe(200);
    expect(r.json.health.state).toBe('ready');
    expect(r.json.cwd).toBe(w.cwd);
    const other = await w.api('GET', `/api/memory?cwd=${encodeURIComponent(tmpDir())}`);
    expect(other.status).toBe(400);
    expect(other.json.error).toBe('cwd must be the folder of an open session.');
    // With no cwd the first open session's folder is reported (P11).
    expect((await w.api('GET', '/api/memory')).json.cwd).toBe(w.cwd);
  });
});

describe('PUT /api/memory/settings', () => {
  it('a core number out of range is 400 with the range words; a backend setting is saved; memory.on false stops the backend', async () => {
    const { f, w } = await world();
    const bad = await w.api('PUT', '/api/memory/settings', { body: { key: 'memory.turnTokens', value: 5000 } });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe('memory.turnTokens takes a whole number from 0 to 4000.');
    expect((await w.api('PUT', '/api/memory/settings', { body: { value: 1 } })).status).toBe(400);
    expect((await w.api('PUT', '/api/memory/settings', { body: { key: 'fake-memory.mode', value: 'b' } })).status).toBe(200);
    expect((await w.api('GET', '/api/memory')).json.settings.find((s: { key: string }) => s.key === 'mode').value).toBe('b');
    expect(called(f, 'stopAll')).toHaveLength(0);
    expect((await w.api('PUT', '/api/memory/settings', { body: { key: 'memory.on', value: false } })).status).toBe(200);
    expect((await w.api('GET', '/api/memory')).json.on).toBe(false);
    expect(called(f, 'stopAll')).toHaveLength(1);
  });
});

describe('GET /api/memory/items', () => {
  it('passes the text, clamps the limit to 25 (the backend is asked for one more), and refuses another folder', async () => {
    const { f, w, q } = await world();
    const r = await w.api('GET', `/api/memory/items?cwd=${q}&q=x&limit=99`);
    expect(r.status).toBe(200);
    expect(r.json.items.map((i: { id: string }) => i.id)).toEqual(['n_1', 'n_2']);
    expect(r.json.more).toBe(false);
    expect(called(f, 'list').at(-1)!.args[1]).toMatchObject({ text: 'x', limit: 26 });
    await w.api('GET', `/api/memory/items?cwd=${q}&kind=alpha&hidden=1&by=reins&limit=0`);
    expect(called(f, 'list').at(-1)!.args[1]).toEqual({ kind: 'alpha', hidden: true, byReins: true, limit: 2 });
    const other = await w.api('GET', `/api/memory/items?cwd=${encodeURIComponent(tmpDir())}`);
    expect(other.status).toBe(400);
    expect(other.json.error).toBe('cwd must be the folder of an open session.');
  });

  it('one note: found, 404 No such note., and an id with a slash is 400', async () => {
    const { w, q } = await world();
    expect((await w.api('GET', `/api/memory/items/n_1?cwd=${q}`)).json.item.title).toBe('Alpha note');
    const gone = await w.api('GET', `/api/memory/items/nope?cwd=${q}`);
    expect(gone.status).toBe(404);
    expect(gone.json.error).toBe('No such note.');
    expect((await w.api('GET', `/api/memory/items/a%2Fb?cwd=${q}`)).status).toBe(400);
  });
});

describe('PUT /api/memory/items/<id>', () => {
  it('saves an own note; refuses a long text, a key and a note of another store', async () => {
    const { f, w } = await world({}, { redactor: new Redactor({ home: tmpDir(), env: { A_API_KEY: KEY }, keyEnvNames: () => ['A_API_KEY'] }) });
    const cwd = w.cwd;
    expect((await w.api('PUT', '/api/memory/items/n_1', { body: { cwd, title: 'New', text: 'Fresh', kind: 'beta' } })).status).toBe(200);
    expect(called(f, 'edit').at(-1)!.args.slice(1)).toEqual(['n_1', { title: 'New', text: 'Fresh', kind: 'beta' }]);
    expect((await w.api('PUT', '/api/memory/items/n_1', { body: { cwd, text: 'x'.repeat(20_001) } })).status).toBe(400);
    const key = await w.api('PUT', '/api/memory/items/n_1', { body: { cwd, text: `my ${KEY}` } });
    expect(key.status).toBe(400);
    expect(key.json.error).toBe(KEY_IN_IDENTITY);
    expect(called(f, 'edit')).toHaveLength(1);
    const other = await w.api('PUT', '/api/memory/items/n_2', { body: { cwd, title: 'T' } });
    expect(other.status).toBe(400);
    expect(other.json.error).toContain('another store');
    expect((await w.api('PUT', '/api/memory/items/n_1', { body: { title: 'T' } })).status).toBe(400);
  });
});

describe('hide and feedback', () => {
  it('hide reaches the backend; feedback reaches it and appends one memory row that arrives on the stream', async () => {
    const { f, w, id } = await world();
    const cwd = w.cwd;
    const stream = openStream(w.srv);
    await stream.ready;
    expect((await w.api('POST', '/api/memory/items/n_1/hide', { body: { cwd, hidden: true } })).status).toBe(200);
    expect(called(f, 'hide').at(-1)!.args.slice(1)).toEqual(['n_1', true]);
    expect((await w.api('POST', '/api/memory/items/n_1/hide', { body: { cwd, hidden: 'yes' } })).status).toBe(400);
    expect((await w.api('POST', '/api/memory/items/n_1/feedback', { body: { cwd, useful: true, sessionId: 'nope' } })).status).toBe(404);
    expect((await w.api('POST', '/api/memory/items/n_1/feedback', { body: { cwd, useful: true, sessionId: id } })).status).toBe(200);
    expect(called(f, 'feedback').at(-1)!.args.slice(1)).toEqual(['n_1', { useful: true }]);
    const rows = w.rows(id, 'memory');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toEqual({ op: 'feedback', by: 'reins', backend: 'fake-memory', useful: true, items: [{ id: 'n_1', kind: '', title: 'Alpha note' }] });
    await until(() => stream.rows.some((r) => r.type === 'memory' && (r.data as { op?: string }).op === 'feedback'));
  });
});

describe('feedback is checked and cheap (F1 N6)', () => {
  it('does not build the whole view for the backend id; a session of another folder and a note of another store are refused', async () => {
    const { f, w, id } = await world();
    await w.api('GET', '/api/memory');
    const views = called(f, 'settingsLines').length;
    const ok = await w.api('POST', '/api/memory/items/n_1/feedback', { body: { cwd: w.cwd, useful: true, sessionId: id } });
    expect(ok.status).toBe(200);
    expect(called(f, 'settingsLines')).toHaveLength(views);
    const elsewhere = await w.session({ cwd: tmpDir() });
    const wrong = await w.api('POST', '/api/memory/items/n_1/feedback', { body: { cwd: w.cwd, useful: true, sessionId: elsewhere } });
    expect(wrong.status).toBe(400);
    expect(wrong.json.error).toBe('That session is not in this folder.');
    expect(w.rows(elsewhere, 'memory')).toHaveLength(0);
  });
  it('with memory off the page routes answer 400 in plain words', async () => {
    const { w, id, q } = await world();
    await w.api('PUT', '/api/memory/settings', { body: { key: 'memory.on', value: false } });
    const words = 'Memory is off. Turn it on in Settings.';
    for (const [method, url, body] of [
      ['GET', `/api/memory/items?cwd=${q}`], ['GET', `/api/memory/items/n_1?cwd=${q}`],
      ['PUT', '/api/memory/items/n_1', { cwd: w.cwd, title: 'x' }], ['POST', '/api/memory/items/n_1/hide', { cwd: w.cwd, hidden: true }],
      ['POST', '/api/memory/items/n_1/feedback', { cwd: w.cwd, useful: true, sessionId: id }], ['POST', '/api/memory/actions/check', { cwd: w.cwd }],
    ] as const) {
      const r = await w.api(method, url, body ? { body } : {});
      expect([method, url, r.status, r.json.error]).toEqual([method, url, 400, words]);
    }
  });
});

describe('POST /api/memory/actions/<action>', () => {
  it('runs a listed action; an unknown one is 400', async () => {
    const { w } = await world();
    const r = await w.api('POST', '/api/memory/actions/check', { body: {} });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ words: 'All good.', lines: ['line one'] });
    expect((await w.api('POST', '/api/memory/actions/zap', { body: {} })).status).toBe(400);
    expect((await w.api('POST', '/api/memory/actions/Bad!', { body: {} })).status).toBe(400);
  });
});

describe('replies are redacted', () => {
  it('a note whose title holds a key comes back without it', async () => {
    const { w, q } = await world({ items: [{ ...OWN, title: `Key ${KEY}` }] }, { redactor: new Redactor({ home: tmpDir(), env: { A_API_KEY: KEY }, keyEnvNames: () => ['A_API_KEY'] }) });
    const r = await w.api('GET', `/api/memory/items?cwd=${q}`);
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(KEY);
    expect(r.json.items[0].title).toContain('Key ');
  });
});

describe('a server with no memory option', () => {
  it('answers off, 404 elsewhere, and a message goes through with no memory row', async () => {
    const w = await boot([TURN]);
    const r = await w.api('GET', '/api/memory');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ on: false, backend: null, words: 'Memory is off for this server.' });
    expect((await w.api('GET', '/api/memory/items')).status).toBe(404);
    const id = await w.session();
    await w.say(id, 'hello');
    await w.settled(id, 1);
    expect(w.rows(id, 'memory')).toHaveLength(0);
    expect(w.fake.log().find((e) => e.kind === 'user')!.text).toBe('hello');
  });
});

describe('the server starts and stops the backend', () => {
  it('a new session and each message warm the folder (health, then start); the last close stops the unused; close stops all after the sessions', async () => {
    const f = fakeMemory({ items: [OWN] });
    const w = await boot([TURN], { memory: f.factory });
    expect(called(f, 'health')).toHaveLength(0);
    const id = await w.session();
    await until(() => called(f, 'start').length >= 1);
    expect(f.calls.findIndex((c) => c.fn === 'health')).toBeGreaterThanOrEqual(0);
    expect(f.calls.findIndex((c) => c.fn === 'health')).toBeLessThan(f.calls.findIndex((c) => c.fn === 'start'));
    expect(called(f, 'start')).toHaveLength(1);
    const before = called(f, 'health').length;
    await w.say(id, 'hello');
    await w.settled(id, 1);
    expect(called(f, 'health').length).toBeGreaterThan(before);
    expect((await w.post(id, 'close')).status).toBe(200);
    await until(() => called(f, 'stopUnused').length >= 1);
    expect(called(f, 'stopUnused').at(-1)!.args[0]).toEqual([]);
    expect(called(f, 'stopAll')).toHaveLength(0);
    await w.srv.close();
    expect(f.calls.at(-1)!.fn).toBe('stopAll');
  });
});

// W4 C2: preferences, tidy, ledger, cost, the auto tidy and the usage on an item.
const DAY = 86_400_000;
const OFF = 'Memory is off. Turn it on in Settings.';
const NOTES = [1, 2, 3].map((n) => ({ id: `k_${n}`, kind: 'alpha', title: `Note ${n}`, text: `Text ${n}`, own: true, live: true }));
const tidyKey = (store: string) => `growth.tidy.${createHash('sha256').update(store).digest('hex').slice(0, 12)}`;
const seedUsage = (w: { store: Store }, store: string, at = Date.now() - 40 * DAY) =>
  w.store.touchUsage(store, NOTES.map((n) => ({ id: n.id, title: n.title })), at, 'seen');
const curatorRows = (w: { store: Store }, store: string) => w.store.listLedger(store, 50, 'curator');

describe('preferences routes', () => {
  it('add, list (with max), edit, hide and show; a bad body or a key is 400; the next turn starts with the block', async () => {
    const { w, id, q } = await world({}, { redactor: new Redactor({ home: tmpDir(), env: { A_API_KEY: KEY }, keyEnvNames: () => ['A_API_KEY'] }) });
    const cwd = w.cwd;
    const add = await w.api('POST', '/api/memory/preferences', { body: { cwd, text: 'Be brief.', from: { sessionId: id, seq: 3 } } });
    expect(add.status).toBe(200);
    expect(add.json.preference).toMatchObject({ text: 'Be brief.', hidden: false, from: { sessionId: id, seq: 3 } });
    const pid = add.json.preference.id as string;
    expect(pid).toMatch(/^p_[0-9a-f]{8}$/);
    const list = await w.api('GET', `/api/memory/preferences?cwd=${q}`);
    expect(list.json.max).toBe(50);
    expect(list.json.preferences.map((p: { id: string }) => p.id)).toEqual([pid]);
    expect((await w.api('PUT', `/api/memory/preferences/${pid}`, { body: { cwd, text: 'Be very brief.' } })).json.preference.text).toBe('Be very brief.');
    expect((await w.api('POST', `/api/memory/preferences/${pid}/hide`, { body: { cwd, hidden: true } })).json).toEqual({});
    expect((await w.api('GET', `/api/memory/preferences?cwd=${q}`)).json.preferences).toEqual([]);
    expect((await w.api('GET', `/api/memory/preferences?cwd=${q}&hidden=1`)).json.preferences.map((p: { id: string }) => p.id)).toEqual([pid]);
    expect((await w.api('POST', `/api/memory/preferences/${pid}/hide`, { body: { cwd, hidden: 'no' } })).status).toBe(400);
    expect((await w.api('POST', `/api/memory/preferences/${pid}/hide`, { body: { cwd, hidden: false } })).status).toBe(200);
    expect((await w.api('POST', '/api/memory/preferences', { body: { cwd } })).status).toBe(400);
    expect((await w.api('POST', '/api/memory/preferences', { body: { cwd, text: 'a', from: { sessionId: id, seq: 'x' } } })).status).toBe(400);
    const key = await w.api('POST', '/api/memory/preferences', { body: { cwd, text: `use ${KEY}` } });
    expect([key.status, key.json.error]).toEqual([400, KEY_IN_IDENTITY]);
    expect((await w.api('PUT', '/api/memory/preferences/p_00000000', { body: { cwd, text: 'x' } })).status).toBe(404);
    await w.say(id, 'hello');
    await w.settled(id, 1);
    expect(w.fake.log().find((e) => e.kind === 'user')!.text.startsWith('<preferences from="Reins"')).toBe(true);
  });

  it('memory off: preference, tidy and ledger routes are 400 with the words', async () => {
    const { w, q } = await world();
    await w.api('PUT', '/api/memory/settings', { body: { key: 'memory.on', value: false } });
    for (const [method, url, body] of [
      ['GET', `/api/memory/preferences?cwd=${q}`], ['POST', '/api/memory/preferences', { cwd: w.cwd, text: 'x' }],
      ['POST', '/api/memory/tidy', { cwd: w.cwd }], ['GET', `/api/memory/ledger?cwd=${q}`],
    ] as const) {
      const r = await w.api(method, url, body ? { body } : {});
      expect([method, url, r.status, r.json.error]).toEqual([method, url, 400, OFF]);
    }
  });
});

describe('tidy and ledger routes', () => {
  it('tidy hides what it picked: a report and no draft, one curator hide row each, Undo shows a note again and keeps its usage', async () => {
    const { f, w, q } = await world({ items: [...NOTES] });
    seedUsage(w, 'fake-store');
    const t = await w.api('POST', '/api/memory/tidy', { body: { cwd: w.cwd } });
    expect(t.status).toBe(200);
    expect(t.json.tidy).toMatchObject({ checked: 3, proposed: 3 });
    expect(t.json).not.toHaveProperty('draft');
    expect(w.store.listDrafts('fake-store', ['open'])).toEqual([]);
    const rows = (await w.api('GET', `/api/memory/ledger?cwd=${q}&by=curator`)).json.changes as Array<{ seq: number; op: string; id: string; by: string; draftId?: string; undone?: number }>;
    expect(rows.map((r) => [r.op, r.id, r.by]).sort()).toEqual([['hide', 'k_1', 'curator'], ['hide', 'k_2', 'curator'], ['hide', 'k_3', 'curator']]);
    expect(rows.some((r) => r.draftId !== undefined)).toBe(false);
    expect(called(f, 'hide').map((c) => c.args.slice(1)).sort()).toEqual([['k_1', true], ['k_2', true], ['k_3', true]]);
    const first = rows.find((r) => r.id === 'k_1')!;
    expect((await w.api('POST', `/api/memory/ledger/${first.seq}/undo`, { body: { cwd: w.cwd } })).json).toEqual({});
    expect(called(f, 'hide').at(-1)!.args.slice(1)).toEqual(['k_1', false]);
    expect(w.store.listUsage('fake-store').find((u) => u.id === 'k_1')?.keptAt).toEqual(expect.any(Number));
    expect(w.store.listUsage('fake-store').find((u) => u.id === 'k_2')?.keptAt).toBeUndefined();
  });

  it('a hide is in the ledger and its undo shows the note again; the undo of a gone note is 400 with the words', async () => {
    const { f, w, q } = await world({ items: [...NOTES] });
    expect((await w.api('POST', '/api/memory/items/k_1/hide', { body: { cwd: w.cwd, hidden: true } })).status).toBe(200);
    const ledger = await w.api('GET', `/api/memory/ledger?cwd=${q}`);
    expect(ledger.json.changes).toHaveLength(1);
    expect(ledger.json.changes[0]).toMatchObject({ op: 'hide', id: 'k_1', by: 'user' });
    const seq = ledger.json.changes[0].seq as number;
    expect((await w.api('POST', `/api/memory/ledger/${seq}/undo`, { body: { cwd: w.cwd } })).json).toEqual({});
    expect(called(f, 'hide').at(-1)!.args.slice(1)).toEqual(['k_1', false]);
    expect((await w.api('POST', '/api/memory/items/k_2/hide', { body: { cwd: w.cwd, hidden: true } })).status).toBe(200);
    const next = (await w.api('GET', `/api/memory/ledger?cwd=${q}`)).json.changes[0].seq as number;
    f.items.splice(0, f.items.length);
    const gone = await w.api('POST', `/api/memory/ledger/${next}/undo`, { body: { cwd: w.cwd } });
    expect([gone.status, gone.json.error]).toEqual([400, "That note is no longer in this project's memory."]);
    expect((await w.api('POST', '/api/memory/ledger/abc/undo', { body: { cwd: w.cwd } })).status).toBe(404);
  });
});

describe('the auto tidy (G18)', () => {
  it('a new session of a store with old usage makes one pass and hides what it picked; the next session of the folder makes none; a backend that is not ready records no report and asks no note', async () => {
    const f = fakeMemory({ items: [...NOTES] });
    const w = await boot([TURN], { memory: f.factory });
    seedUsage(w, 'fake-store');
    await w.session();
    await until(() => curatorRows(w, 'fake-store').length === 3);
    const gets = called(f, 'get').length;
    expect(gets).toBe(6);   // three reads to confirm the picks, three more as each hide reads its note for the ledger row
    await w.session();
    // the second call finds a good report and answers before any backend call (no I/O between: it has settled when the request returned)
    expect(called(f, 'get')).toHaveLength(gets);
    expect(curatorRows(w, 'fake-store')).toHaveLength(3);
    f.health = { ...f.health, state: 'stopped' };
    f.store = () => 'new-store';
    seedUsage(w, 'new-store');
    const asked = called(f, 'health').length;
    await w.session({ cwd: tmpDir() });
    await until(() => called(f, 'health').length > asked);
    // N3: the pass answered not ready, so it records no report (it has settled once the I/O queue turns twice)
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(w.store.getSetting(tidyKey('new-store'))).toBeUndefined();
    expect(called(f, 'get')).toHaveLength(gets);
    expect(curatorRows(w, 'new-store')).toHaveLength(0);
  });
});

describe('GET /api/memory/cost', () => {
  it('sums the memory rows of open sessions; a session whose model has no price counts as unpriced', async () => {
    const { w, id } = await world();
    const memoryRow = (sid: string, tokens: number) => w.store.appendLog(sid, { type: 'memory', data: { op: 'recall', by: 'reins', backend: 'fake-memory', tokens, items: [] } });
    memoryRow(id, 1000);
    memoryRow(id, 2000);
    const other = await w.session({ model: 'claude-no-price-9' });
    memoryRow(other, 500);
    await w.session();
    const r = await w.api('GET', '/api/memory/cost');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ tokens: 3500, sessions: 2, unpriced: 1 });
    expect(r.json.usd).toBeCloseTo(0.006, 8);
    const closed = await w.post(other, 'close');
    expect(closed.status).toBe(200);
    expect((await w.api('GET', '/api/memory/cost')).json).toEqual({ tokens: 3000, usd: 0.006, sessions: 1, unpriced: 0 });
  });
});

describe('GET /api/memory/ledger by (W6)', () => {
  const seed = (w: { store: Store }, by: 'user' | 'auto') => w.store.addLedger({ at: Date.now(), store: 'fake-store', op: 'hide', id: `k_${by}`, title: `By ${by}`, by });

  it('by=auto answers only the automatic rows; no by answers both', async () => {
    const { w, q } = await world();
    seed(w, 'user');
    seed(w, 'auto');
    const auto = await w.api('GET', `/api/memory/ledger?cwd=${q}&by=auto`);
    expect(auto.status).toBe(200);
    expect(auto.json.changes.map((c: { by: string }) => c.by)).toEqual(['auto']);
    expect((await w.api('GET', `/api/memory/ledger?cwd=${q}`)).json.changes.map((c: { by: string }) => c.by).sort()).toEqual(['auto', 'user']);
  });

  it('a by that is not one of the five is 400 with the words', async () => {
    const { w, q } = await world();
    const r = await w.api('GET', `/api/memory/ledger?cwd=${q}&by=robot`);
    expect([r.status, r.json.error]).toEqual([400, 'by must be one of: user, reins, draft, curator, auto.']);
  });
});

describe('GET /api/memory/items/<id> usage', () => {
  it('a note with usage rows has `usage`; one without has none', async () => {
    const { w, q } = await world({ items: [{ ...OWN }, { ...OWN, id: 'n_3', title: 'Third' }] });
    w.store.touchUsage('fake-store', [{ id: 'n_1', title: 'Alpha note' }], 5_000, 'seen');
    w.store.touchUsage('fake-store', [{ id: 'n_1', title: 'Alpha note' }], 6_000, 'used');
    const has = await w.api('GET', `/api/memory/items/n_1?cwd=${q}`);
    expect(has.json.usage).toMatchObject({ recalls: 1, lastUsed: 6_000, useful: 0, notUseful: 0 });
    const none = await w.api('GET', `/api/memory/items/n_3?cwd=${q}`);
    expect(none.json.item.id).toBe('n_3');
    expect(none.json).not.toHaveProperty('usage');
  });
});
