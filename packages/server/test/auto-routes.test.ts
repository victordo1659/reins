// W6 C2: the automatic memory lanes (job notes, workflow suggestions) through HTTP. Real git, the real CLI engine against the fake claude, the fake memory backend.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { claudeEngine } from '../src/mods/claude-code-cli/engine.js';
import { startServer, type Server } from '../src/server.js';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { boot, cleanup, idleMachine, PROBE, request, tmpDir } from './http-helpers.js';
import { FAKE_CLAUDE, fakeSetup, until, type FakeTurn } from './helpers.js';
import { fakeMemory } from './memory-fake.js';

const git = spawnSync('git', ['--version']).status === 0;
if (!git && process.env.REINS_REQUIRE_REAL === '1') throw new Error('git is required');

const TURN: FakeTurn = { fixture: 'claude-2.1.281-turns.jsonl', turn: 0 };
const RULE = 'always say done at the end';
// A fake process starts slowly on a loaded machine: every wait here is long.
const wait = (pred: () => boolean) => until(pred, 45_000);
// The lean flags are the installed manifest's data; the mod's index hands them to the engine, the test does the same.
const LEAN = (JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code/mod.json', import.meta.url), 'utf8')) as { lean: NonNullable<Parameters<typeof claudeEngine>[0]['lean']> }).lean;
const OPEN_ROW = (store: Store, id: string, type: string): LogRow[] => store.readLog(id).filter((r) => r.type === type);

const open: Array<() => Promise<void>> = [];
const bases: string[] = [];
afterEach(async () => { for (const c of open.splice(0)) { try { await c(); } catch { /* closed by the test */ } } await cleanup(); });
afterEach(() => { for (const b of bases.splice(0)) { try { fs.rmSync(b, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* held by a closing process */ } } });

/** A server over a fake claude; the chat rule makes `cart.js` for "make cart". */
async function world(o: { auto: boolean; memory?: boolean }) {
  const when = [{ has: 'make cart', write: { file: 'cart.js', text: 'one\n' } }, { has: 'always say done', text: 'Done.' }];
  const fake = fakeSetup([TURN, TURN, TURN], 10, { when });
  bases.push(fake.base);
  const store = openStore(':memory:');
  const dir = tmpDir();
  const f = fakeMemory({ items: [] });
  const srv: Server = await startServer({
    store, dir, probe: async () => PROBE, machine: idleMachine,
    ...(o.memory === false ? {} : { memory: f.factory }), ...(o.auto ? { autoMemory: true } : {}),
    makeEngine: ({ model, effort, onApprove, onLive }) => claudeEngine({ bin: FAKE_CLAUDE, lean: LEAN, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onApprove, onLive }),
  });
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
  const made = await api('POST', '/api/sessions', { cwd: fake.dir, engine: 'claude-code' });
  const id = made.json.id as string;
  const q = encodeURIComponent(fake.dir);
  const say = async (text: string) => { expect((await api('POST', `/api/sessions/${id}/message`, { text })).status).toBe(200); };
  const idle = (n = 1) => wait(() => store.readLog(id).filter((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle').length >= n);
  const w = { srv, store, dir, fake, f, api, id, q, say, idle, rows: (type: string) => OPEN_ROW(store, id, type) };
  open.push(async () => { await srv.close(); store.close(); });
  return w;
}

describe('the automatic memory wiring', { timeout: 90_000 }, () => {
  it('without autoMemory no lane runs', async () => {
    const w = await world({ auto: false });
    await w.say('make cart');
    await w.idle();
    await wait(() => w.rows('point').length === 1);
    await new Promise((r) => setTimeout(r, 600));
    expect(w.rows('auto_job')).toHaveLength(0);
    expect(w.rows('auto_spent')).toHaveLength(0);
    expect(w.f.writes).toHaveLength(0);
    expect(w.fake.log().filter((e) => e.kind === 'args')).toHaveLength(1);
  });

  it('with autoMemory a job that writes a file keeps one job note and logs one auto_job row', async () => {
    const w = await world({ auto: true });
    await w.say('make cart');
    await w.idle();
    await wait(() => w.rows('auto_job').length === 1);
    expect(w.f.writes).toHaveLength(1);
    expect(w.f.writes[0]!).toMatchObject({ key: expect.stringMatching(/^job-/) });
  });

  it('the lanes are jobs and suggest: a passed job leaves one job note and one suggested playbook, and nothing else', async () => {
    const w = await world({ auto: true });
    expect((await w.api('PUT', '/api/check', { cwd: w.fake.dir, command: `"${process.execPath}" -e 0` })).status).toBe(200);
    await w.say('make cart');
    await w.idle();
    await wait(() => w.rows('auto_job').length === 1);
    await wait(() => w.rows('draft').length === 1);
    expect(w.rows('draft')[0]!.data).toMatchObject({ what: 'workflow', by: 'auto' });
    await new Promise((r) => setTimeout(r, 600));
    expect(w.rows('auto')).toHaveLength(0);
    expect(w.rows('auto_spent')).toHaveLength(0);
    expect(w.fake.log().filter((e) => e.kind === 'args')).toHaveLength(1);
  });
  it('GET /api/memory/auto is 404, on or off', async () => {
    const w = await world({ auto: true });
    const r = await w.api('GET', `/api/memory/auto?cwd=${w.q}`);
    expect([r.status, r.json.error]).toEqual([404, 'Not found.']);
    await w.api('PUT', '/api/memory/settings', { key: 'memory.on', value: false });
    expect((await w.api('GET', `/api/memory/auto?cwd=${w.q}`)).status).toBe(404);
  });

  it('a typed rule is kept by no lane: one process only, no auto row, no preferences block, and the old wait setting is a 400', async () => {
    const w = await world({ auto: true });
    expect((await w.api('PUT', '/api/memory/settings', { key: 'memory.autoWaitMs', value: 0 })).status).toBe(400);
    await w.say(RULE);
    await w.idle();
    await new Promise((r) => setTimeout(r, 600));
    expect(w.rows('turn_ended').map((t) => (t.data as { text?: string }).text)).toContain('Done.');
    expect(w.rows('auto')).toHaveLength(0);
    expect(w.rows('auto_spent')).toHaveLength(0);
    expect(w.f.writes).toHaveLength(0);
    expect(w.fake.log().filter((e) => e.kind === 'args')).toHaveLength(1);
    expect(w.fake.log().some((e) => e.kind === 'user' && String(e.text).includes('<preferences'))).toBe(false);
  });
});

describe('the memory items and ledger routes (W6)', () => {
  const ITEMS = [{ id: 'n_1', kind: 'alpha', title: 'By Reins', text: 't', own: true, byReins: true }, { id: 'n_2', kind: 'alpha', title: 'By the program', text: 't', own: true }];

  it('items by memory is ignored: no byReins reaches the list and every note is listed; by reins keeps its filter', async () => {
    const f = fakeMemory({ items: ITEMS });
    const w = await boot([], { memory: f.factory });
    await w.session();
    const q = encodeURIComponent(w.cwd);
    const mem = await w.api('GET', `/api/memory/items?cwd=${q}&by=memory&limit=25`);
    expect(mem.json.items.map((i: { id: string }) => i.id)).toEqual(['n_1', 'n_2']);
    expect(f.calls.filter((c) => c.fn === 'list').at(-1)!.args[1]).not.toHaveProperty('byReins');
    expect((await w.api('GET', `/api/memory/items?cwd=${q}&by=reins`)).json.items.map((i: { id: string }) => i.id)).toEqual(['n_1']);
    expect((await w.api('GET', `/api/memory/items?cwd=${q}`)).json.items.map((i: { id: string }) => i.id)).toEqual(['n_1', 'n_2']);
  });
});
