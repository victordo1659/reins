// W6 C2: the automatic memory lane (job notes) through HTTP. Real git, the real loop against the fake Messages server, the fake memory backend.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import type { LogRow, Store } from '../src/store.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { until } from './helpers.js';
import { fakeMemory } from './memory-fake.js';

const git = spawnSync('git', ['--version']).status === 0;
if (!git && process.env.REINS_REQUIRE_REAL === '1') throw new Error('git is required');

const RULE = 'always say done at the end';
// A slow runner: every wait here is long.
const wait = (pred: () => boolean) => until(pred, 45_000);
const OPEN_ROW = (store: Store, id: string, type: string): LogRow[] => store.readLog(id).filter((r) => r.type === type);

afterEach(cleanup);

/** A server over the fake Messages server; the chat rule makes `cart.js` for "make cart". */
async function world(o: { auto: boolean; memory?: boolean }) {
  const f = fakeMemory({ items: [] });
  const rules = [{ on: 'make cart', tools: [{ name: 'Write', input: { file_path: 'cart.js', content: 'one\n' } }] }, { on: 'always say done', text: 'Done.' }];
  const b = await bootLoop(Array.from({ length: 10 }, () => rules).flat(), { ...(o.memory === false ? {} : { memory: f.factory }), ...(o.auto ? { autoMemory: true } : {}) });
  const id = await b.session();
  const q = encodeURIComponent(b.cwd);
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => b.api(method, url, body === undefined ? {} : { body });
  const say = async (text: string) => { expect((await b.say(id, text)).status).toBe(200); };
  const idle = (n = 1) => wait(() => b.store.readLog(id).filter((r) => r.type === 'status' && (r.data as { status?: string }).status === 'idle').length >= n);
  return { srv: b.srv, store: b.store, dir: b.dir, cwd: b.cwd, fake: b.fake, f, api, id, q, say, idle, rows: (type: string) => OPEN_ROW(b.store, id, type) };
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
    expect(w.fake.requests).toHaveLength(2); // the write call and the answer: no lane made a model call of its own
  });

  it('with autoMemory a job that writes a file keeps one job note and logs one auto_job row', async () => {
    const w = await world({ auto: true });
    await w.say('make cart');
    await w.idle();
    await wait(() => w.rows('auto_job').length === 1);
    expect(w.f.writes).toHaveLength(1);
    expect(w.f.writes[0]!).toMatchObject({ key: expect.stringMatching(/^job-/) });
  });

  it('the one lane is jobs: a passed job leaves one job note and no suggested playbook (W19), and nothing else', async () => {
    const w = await world({ auto: true });
    expect((await w.api('PUT', '/api/check', { cwd: w.cwd, command: `"${process.execPath}" -e 0` })).status).toBe(200);
    await w.say('make cart');
    await w.idle();
    await wait(() => w.rows('auto_job').length === 1);
    await new Promise((r) => setTimeout(r, 600));
    expect(w.rows('draft')).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 600));
    expect(w.rows('auto')).toHaveLength(0);
    expect(w.rows('auto_spent')).toHaveLength(0);
    expect(w.fake.requests).toHaveLength(2);
  });
  it('the real host (serve.ts) starts no job-note lane: no "Job finished" note after a chat', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('../src/serve.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/autoMemory/);
  });
  it('GET /api/memory/auto is 404, on or off', async () => {
    const w = await world({ auto: true });
    const r = await w.api('GET', `/api/memory/auto?cwd=${w.q}`);
    expect([r.status, r.json.error]).toEqual([404, 'Not found.']);
    await w.api('PUT', '/api/memory/settings', { key: 'memory.on', value: false });
    expect((await w.api('GET', `/api/memory/auto?cwd=${w.q}`)).status).toBe(404);
  });

  it('a typed rule is kept by no lane: one model call only, no auto row, no preferences block, and the old wait setting is a 400', async () => {
    const w = await world({ auto: true });
    expect((await w.api('PUT', '/api/memory/settings', { key: 'memory.autoWaitMs', value: 0 })).status).toBe(400);
    await w.say(RULE);
    await w.idle();
    await new Promise((r) => setTimeout(r, 600));
    expect(w.rows('turn_ended').map((t) => (t.data as { text?: string }).text)).toContain('Done.');
    expect(w.rows('auto')).toHaveLength(0);
    expect(w.rows('auto_spent')).toHaveLength(0);
    expect(w.f.writes).toHaveLength(0);
    expect(w.fake.requests).toHaveLength(1);
    expect(JSON.stringify(w.fake.requests.map((r) => r.body))).not.toContain('<preferences');
  });
});

describe('the memory items and ledger routes (W6)', () => {
  const ITEMS = [{ id: 'n_1', kind: 'alpha', title: 'By Reins', text: 't', own: true, byReins: true }, { id: 'n_2', kind: 'alpha', title: 'By the program', text: 't', own: true }];

  it('items by memory is ignored: no byReins reaches the list and every note is listed; by reins keeps its filter', async () => {
    const f = fakeMemory({ items: ITEMS });
    const w = await bootLoop([], { memory: f.factory });
    await w.session();
    const q = encodeURIComponent(w.cwd);
    const mem = await w.api('GET', `/api/memory/items?cwd=${q}&by=memory&limit=25`);
    expect(mem.json.items.map((i: { id: string }) => i.id)).toEqual(['n_1', 'n_2']);
    expect(f.calls.filter((c) => c.fn === 'list').at(-1)!.args[1]).not.toHaveProperty('byReins');
    expect((await w.api('GET', `/api/memory/items?cwd=${q}&by=reins`)).json.items.map((i: { id: string }) => i.id)).toEqual(['n_1']);
    expect((await w.api('GET', `/api/memory/items?cwd=${q}`)).json.items.map((i: { id: string }) => i.id)).toEqual(['n_1', 'n_2']);
  });
});
