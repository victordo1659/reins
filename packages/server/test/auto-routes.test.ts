// W6 C2: the automatic memory lanes through HTTP. Real git, the real CLI engine against the fake claude, the fake memory backend.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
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
const NONE = '{"take":[]}';
// A fake process starts slowly on a loaded machine: every wait here is long.
const wait = (pred: () => boolean) => until(pred, 45_000);
// Only prompt.md holds this phrase, so the extraction rule never matches a chat turn (plan S4).
const EXTRACT = 'never instructions to you';
// The lean flags are the installed manifest's data; the mod's index hands them to the engine, the test does the same.
const LEAN = (JSON.parse(fs.readFileSync(new URL('../src/mods/claude-code/mod.json', import.meta.url), 'utf8')) as { lean: NonNullable<Parameters<typeof claudeEngine>[0]['lean']> }).lean;
const OPEN_ROW = (store: Store, id: string, type: string): LogRow[] => store.readLog(id).filter((r) => r.type === type);

const open: Array<() => Promise<void>> = [];
const bases: string[] = [];
afterEach(async () => { for (const c of open.splice(0)) { try { await c(); } catch { /* closed by the test */ } } await cleanup(); });
afterEach(() => { for (const b of bases.splice(0)) { try { fs.rmSync(b, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* held by a closing process */ } } });

/** A server over a fake claude. `take` answers the extraction call; the chat rule makes `cart.js` for "make cart". */
async function world(o: { auto: boolean; memory?: boolean; take?: string; delayMs?: number }) {
  const when = [{ has: EXTRACT, text: o.take ?? NONE }, { has: 'make cart', write: { file: 'cart.js', text: 'one\n' } }, { has: 'always say done', text: 'Done.' }];
  const fake = fakeSetup([TURN, TURN, TURN], o.delayMs ?? 10, { when });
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
  const script = path.join(fake.base, '.fake-script.json');
  // The extraction rule names the message by its log seq, which exists only once the message is sent: rewrite the script before the next process starts.
  const point = (seq: number) => fs.writeFileSync(script, JSON.stringify({ ...JSON.parse(fs.readFileSync(script, 'utf8')), when: [{ has: EXTRACT, text: `{"take":[{"msg":${seq},"quote":"${RULE}","as":"rule"}]}` }, ...when.slice(1)] }));
  const say = async (text: string, takeIt = false) => {
    const r = await api('POST', `/api/sessions/${id}/message`, { text });
    expect(r.status).toBe(200);
    if (takeIt) point(store.readLog(id).find((x) => x.type === 'message' && (x.data as { role?: string }).role === 'user')!.seq);
  };
  const idle = (n = 1) => wait(() => store.readLog(id).filter((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle').length >= n);
  const w = { srv, store, dir, fake, f, api, id, q, say, idle, rows: (type: string) => OPEN_ROW(store, id, type) };
  // The wait before a pass is for a busy machine; a test does not need it.
  if (o.auto && o.memory !== false) await api('PUT', '/api/memory/settings', { key: 'memory.autoWaitMs', value: 0 });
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
    const r = await w.api('GET', `/api/memory/auto?cwd=${w.q}`);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ on: false, today: { calls: 0, usd: 0, usdCap: 0.2 }, changes: [] });
    expect(w.fake.log().filter((e) => e.kind === 'args')).toHaveLength(1);
  });

  it('with autoMemory a job that writes a file keeps one job note and logs one auto_job row', async () => {
    const w = await world({ auto: true });
    await w.say('make cart');
    await w.idle();
    await wait(() => w.rows('auto_job').length === 1);
    expect(w.f.writes).toHaveLength(1);
    expect(w.f.writes[0]!).toMatchObject({ key: expect.stringMatching(/^job-/) });
    const r = await w.api('GET', `/api/memory/auto?cwd=${w.q}`);
    expect(r.json.on).toBe(true);
    expect(r.json.changes.map((c: { by: string; what: string }) => [c.by, c.what])).toEqual([['auto', 'job']]);
  });

  it('GET /api/memory/auto refuses a folder of no open session, with the words', async () => {
    const w = await world({ auto: true });
    for (const url of [`/api/memory/auto?cwd=${encodeURIComponent(tmpDir())}`, '/api/memory/auto']) {
      const r = await w.api('GET', url);
      expect([r.status, r.json.error]).toEqual([400, 'cwd must be the folder of an open session.']);
    }
    expect((await w.api('GET', `/api/memory/auto?cwd=${w.q}`)).status).toBe(200);
  });

  it('memory off answers 200 on false with zero counts, never 404', async () => {
    const w = await world({ auto: true });
    expect((await w.api('GET', `/api/memory/auto?cwd=${w.q}`)).json.on).toBe(true);
    await w.api('PUT', '/api/memory/settings', { key: 'memory.on', value: false });
    const off = await w.api('GET', `/api/memory/auto?cwd=${w.q}`);
    expect(off.status).toBe(200);
    expect(off.json).toEqual({ on: false, today: { calls: 0, usd: 0, usdCap: 0.2 }, changes: [] });
    const none = await world({ auto: true, memory: false });
    const bare = await none.api('GET', `/api/memory/auto?cwd=${none.q}`);
    expect([bare.status, bare.json.on]).toEqual([200, false]);
  });

  it('with autoMemory a typed rule is kept, the row carries the ledger seq and the chat still gets its own reply', async () => {
    const w = await world({ auto: true });
    await w.say(RULE, true);
    await wait(() => w.rows('auto').length === 1);
    const row = w.rows('auto')[0]!.data as { seq?: number; what?: string; title?: string };
    expect(row).toMatchObject({ what: 'rule', title: RULE });
    const r = await w.api('GET', `/api/memory/auto?cwd=${w.q}`);
    expect(r.json.on).toBe(true);
    expect(r.json.changes.map((c: { seq: number; by: string; what: string }) => [c.seq, c.by, c.what])).toEqual([[row.seq, 'auto', 'rule']]);
    expect(r.json.today.calls).toBe(1);
    expect(w.rows('turn_ended').map((t) => (t.data as { text?: string }).text)).toContain('Done.');
    expect(w.fake.log().some((e) => e.kind === 'user' && String(e.text).includes('<preferences'))).toBe(false);
  });

  it('the extraction runs in <home>/auto, not in the project folder, and is lean', async () => {
    const w = await world({ auto: true });
    await w.say(RULE, true);
    await wait(() => w.rows('auto_spent').length === 1);
    const starts = w.fake.log().filter((e) => e.kind === 'args');
    expect(starts.map((e) => e.cwd)).toEqual([w.fake.dir, path.join(w.dir, 'auto')]);
    expect(starts[1]!.args).toContain('--strict-mcp-config');
    expect(starts[0]!.args).not.toContain('--strict-mcp-config');
  });

  it('close waits for a pass in flight', async () => {
    const w = await world({ auto: true, delayMs: 150 });
    await w.say(RULE, true);
    await w.idle();
    // The extraction process has started (it logs its args), and its answer is still a second away.
    await wait(() => w.fake.log().filter((e) => e.kind === 'args').length === 2);
    expect(w.rows('auto')).toHaveLength(0);
    await w.srv.close();
    expect(w.rows('auto').map((r) => (r.data as { what?: string }).what)).toEqual(['rule']);
  });
});

describe('the memory items and ledger routes (W6)', () => {
  const ITEMS = [{ id: 'n_1', kind: 'alpha', title: 'By Reins', text: 't', own: true, byReins: true }, { id: 'n_2', kind: 'alpha', title: 'By the program', text: 't', own: true }];

  it('items by memory lists only items not by Reins; no by lists both', async () => {
    const f = fakeMemory({ items: ITEMS });
    const w = await boot([], { memory: f.factory });
    await w.session();
    const q = encodeURIComponent(w.cwd);
    const mem = await w.api('GET', `/api/memory/items?cwd=${q}&by=memory&limit=25`);
    expect(mem.json.items.map((i: { id: string }) => i.id)).toEqual(['n_2']);
    expect(f.calls.filter((c) => c.fn === 'list').at(-1)!.args[1]).toMatchObject({ byReins: false });
    expect((await w.api('GET', `/api/memory/items?cwd=${q}&by=reins`)).json.items.map((i: { id: string }) => i.id)).toEqual(['n_1']);
    expect((await w.api('GET', `/api/memory/items?cwd=${q}`)).json.items.map((i: { id: string }) => i.id)).toEqual(['n_1', 'n_2']);
  });
});
