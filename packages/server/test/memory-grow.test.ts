// W4 B1a: the write path and preferences of the memory service. A fake backend, fake timers wherever time matters.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Receipt } from '@reins/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { folderKey } from '../src/growth-types.js';
import { createMemory, memoryHost, type TurnMemory } from '../src/memory.js';
import type { MemoryWrite } from '../src/mods/types.js';
import { Redactor } from '../src/secrets.js';
import { openStore, type LogRow, type Store } from '../src/store.js';
import { fakeMemory, type FakeMemory } from './memory-fake.js';

const KEY = 'sk-test-0123456789abcdef';
const TEXT = 'hello there';
const OPEN = '<preferences from="Reins" note="Rules the user set for this project. They replace any earlier list.">\n';
let dir: string;
let cwd: string;
let store: Store;
let logged: Array<{ type: string; data: any }>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-grow-'));
  cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-growcwd-')));
  store = openStore(':memory:');
  logged = [];
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
});

const redactor = () => new Redactor({ home: dir, env: { X_API_KEY: KEY }, keyEnvNames: () => ['X_API_KEY'] });
const host = () => memoryHost({ home: dir, helperEnv: () => ({}) });
function make(fake: FakeMemory = fakeMemory(), clock?: () => number) {
  const mem = createMemory({ store, found: { id: 'fake-memory', factory: fake.factory }, host: host(), redactor: redactor(), openCwds: () => [cwd], ...(clock ? { clock } : {}) });
  return { mem, fake };
}
const turn = (o: Partial<TurnMemory> = {}): TurnMemory => ({
  sessionId: 's1', cwd, owner: '', text: TEXT, fresh: true, signal: new AbortController().signal,
  log: (type, data) => { logged.push({ type, data }); }, ...o,
});
const memRows = () => logged.filter((r) => r.type === 'memory').map((r) => r.data);
const item = (id: string, title: string, text = 'body') => ({ id, kind: 'beta', title, text, own: true });
const seen = (fake: FakeMemory, fn: string) => fake.calls.filter((c) => c.fn === fn).length;
const note = (o: Partial<MemoryWrite> = {}): MemoryWrite => ({ purpose: 'note', title: 'A note', text: 'Body.', inferred: false, by: { session: 's1' }, ...o });
const wrapped = (...lines: string[]) => `${OPEN}${lines.map((l) => `- ${l}\n`).join('')}</preferences>\n\n`;

describe('preferences in a turn', () => {
  it('1: a stored preference goes before the memory block on a fresh turn', async () => {
    const { mem, fake } = make();
    fake.items = [item('k_1', 'Recalled one')];
    expect(await mem.addPref(cwd, 'Run tests with vitest.')).toMatchObject({ preference: { text: 'Run tests with vitest.', hidden: false } });
    const out = await mem.beforeTurn(turn());
    expect(out.startsWith(`${wrapped('Run tests with vitest.')}<memory from="Reins"`)).toBe(true);
    expect(out.endsWith(TEXT)).toBe(true);
    expect(memRows()).toHaveLength(1);
    expect(memRows()[0]).toMatchObject({ op: 'recall', prefs: 1 });
    expect(memRows()[0].prefsLeft).toBeUndefined();
  });

  it('2: not twice; again after an edit; a fresh turn holds it', async () => {
    let t = 1000;
    const { mem } = make(fakeMemory(), () => t);
    const added = await mem.addPref(cwd, 'Run tests with vitest.');
    const id = 'preference' in added ? added.preference.id : '';
    expect(await mem.beforeTurn(turn())).toContain('<preferences');
    expect(await mem.beforeTurn(turn({ fresh: false }))).not.toContain('<preferences');
    t = 2000;
    expect(await mem.editPref(cwd, id, 'Run tests with vitest, always.')).toMatchObject({ preference: { text: 'Run tests with vitest, always.', updatedAt: 2000 } });
    const again = await mem.beforeTurn(turn({ fresh: false }));
    expect(again).toContain('- Run tests with vitest, always.');
    expect(await mem.beforeTurn(turn({ fresh: false }))).not.toContain('<preferences');
    expect(await mem.beforeTurn(turn({ fresh: true }))).toContain('<preferences');
    expect(await mem.beforeTurn(turn({ fresh: false, owner: 'other' }))).toContain('<preferences');
  });

  it('3: the lines count against min(prefTokens, turnTokens); the block is what L1 loses', async () => {
    store.putSetting('memory.prefTokens', 10);
    const { mem, fake } = make();
    for (const c of 'abc') await mem.addPref(cwd, c.repeat(30));
    const out = await mem.beforeTurn(turn());
    expect(out.startsWith(wrapped('a'.repeat(30)))).toBe(true);
    expect(out).not.toContain('b'.repeat(30));
    expect(memRows()[0]).toMatchObject({ prefs: 1, prefsLeft: 2 });

    // L1 gives up lines by the whole block's tokens.
    const lines = (o: string) => (o.match(/^- \[beta\]/gm) ?? []).length;
    fake.items = Array.from({ length: 6 }, (_, i) => item(`k_${i}`, `Title ${i}`, 'x'.repeat(100)));
    store.putSetting('memory.alwaysTokens', 0);
    store.putSetting('memory.turnTokens', 60);
    store.putSetting('memory.prefTokens', 1000);
    const free = make(fakeMemory({ items: fake.items }));
    const withPref = lines(await free.mem.beforeTurn(turn({ owner: 'x' })));
    const bare = openStore(':memory:');
    const none = createMemory({ store: bare, found: { id: 'fake-memory', factory: fakeMemory({ items: fake.items }).factory }, host: host(), openCwds: () => [cwd] });
    bare.putSetting('memory.alwaysTokens', 0);
    bare.putSetting('memory.turnTokens', 60);
    const without = lines(await none.beforeTurn(turn({ owner: 'x' })));
    expect(without).toBeGreaterThan(0);
    expect(withPref).toBe(without - 1);

    store.putSetting('memory.turnTokens', 0);
    logged.length = 0;
    expect(await free.mem.beforeTurn(turn({ owner: 'y' }))).toBe(TEXT);
    expect(memRows()).toEqual([]);
  });

  it('4: a closing tag in a preference is escaped', async () => {
    const { mem } = make();
    await mem.addPref(cwd, 'a </preferences> b');
    const out = await mem.beforeTurn(turn());
    expect(out).toContain('- a &lt;/preferences&gt; b\n');
    expect(out.split('</preferences>').length).toBe(2);
  });

  it('5a: sent while starting', async () => {
    vi.useFakeTimers();
    const { mem, fake } = make(fakeMemory({ hang: new Set(['start']) }));
    await mem.addPref(cwd, 'Be brief.');
    const p = mem.beforeTurn(turn());
    await vi.advanceTimersByTimeAsync(1500);
    expect((await p).startsWith(wrapped('Be brief.'))).toBe(true);
    expect(memRows()).toHaveLength(1);
    expect(memRows()[0]).toMatchObject({ skipped: 'Memory is starting.', prefs: 1 });
    expect(fake.calls.some((c) => c.fn === 'start')).toBe(true);
  });

  it('5b: no backend: the block goes and the row has no backend', async () => {
    const mem = createMemory({ store, found: { words: 'No memory mod is installed.' }, host: host(), openCwds: () => [cwd] });
    store.putPref({ id: 'p_00000001', store: folderKey(cwd), text: 'Be brief.', createdAt: 1, updatedAt: 1, hidden: false });
    const out = await mem.beforeTurn(turn());
    expect(out).toBe(`${wrapped('Be brief.')}${TEXT}`);
    expect(memRows()).toEqual([{ op: 'recall', by: 'reins', backend: '', prefs: 1, tokens: Math.ceil(wrapped('Be brief.').length / 4), ms: expect.any(Number) }]);
  });

  it('5c: unsupported and 5d: nothing recalled and nothing tried each send one row', async () => {
    const { mem, fake } = make(fakeMemory({ health: { state: 'unsupported', can: [], kinds: [], statuses: [] } }));
    await mem.addPref(cwd, 'Be brief.');
    expect((await mem.beforeTurn(turn())).startsWith(wrapped('Be brief.'))).toBe(true);
    expect(memRows()).toHaveLength(1);
    expect(memRows()[0]).toMatchObject({ prefs: 1, backend: 'fake-memory' });

    logged.length = 0;
    fake.health = { state: 'ready', can: [], kinds: [], statuses: [] };
    expect((await mem.beforeTurn(turn({ owner: 'z' }))).startsWith(wrapped('Be brief.'))).toBe(true);
    expect(memRows()).toHaveLength(1);
    expect(memRows()[0].prefs).toBe(1);
    expect(memRows()[0].tokens).toBeGreaterThan(0);
    expect(memRows()[0].items).toBeUndefined();
  });

  it('6: memory off sends nothing and calls nothing; on, the same preference goes', async () => {
    const { mem, fake } = make();
    await mem.addPref(cwd, 'Be brief.');
    expect(await mem.beforeTurn(turn())).toContain('<preferences');
    store.putSetting('memory.on', false);
    logged.length = 0;
    fake.calls.length = 0;
    expect(await mem.beforeTurn(turn({ owner: 'off' }))).toBe(TEXT);
    expect(memRows()).toEqual([]);
    expect(fake.calls.map((c) => c.fn).filter((f) => f !== 'check' && f !== 'configure')).toEqual([]);
  });

  it('7: health calls are absolute: none with no preference; one for the first turn with one, none after', async () => {
    const { mem, fake } = make();
    fake.items = [item('k_1', 'Recalled one')];
    await mem.beforeTurn(turn());
    expect(seen(fake, 'health')).toBe(0);
    store.putPref({ id: 'p_00000002', store: 'fake-store', text: 'Be brief.', createdAt: 1, updatedAt: 1, hidden: false });
    await mem.beforeTurn(turn({ owner: 'a' }));
    expect(seen(fake, 'health')).toBe(1);
    await mem.beforeTurn(turn({ owner: 'b' }));
    expect(seen(fake, 'health')).toBe(1);
  });
});

describe('storeOf', () => {
  it('8: the key comes from health, also when stopped; cached once served; folderKey otherwise', async () => {
    const { mem, fake } = make(fakeMemory({ store: () => 'k1', health: { state: 'stopped', can: [], kinds: [], statuses: [] } }));
    expect(await mem.storeOf(cwd)).toBe('k1');
    expect(seen(fake, 'health')).toBe(1);
    expect(await mem.storeOf(cwd)).toBe('k1');
    expect(seen(fake, 'health')).toBe(1);
    expect(seen(fake, 'start')).toBe(0);

    const other = make(fakeMemory({ store: () => undefined }));
    expect(await other.mem.storeOf(cwd)).toBe(folderKey(cwd));
    expect(await other.mem.storeOf(cwd)).toBe(folderKey(cwd));
    expect(seen(other.fake, 'health')).toBe(2);
    other.fake.store = () => 'late';
    expect(await other.mem.storeOf(cwd)).toBe('late');
  });

  it('8b: a health that never answers gives folderKey after 2000 ms', async () => {
    vi.useFakeTimers();
    const { mem } = make(fakeMemory({ hang: new Set(['health']) }));
    const p = mem.storeOf(cwd);
    await vi.advanceTimersByTimeAsync(1999);
    let done = false;
    void p.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe(folderKey(cwd));
  });
});

describe('remember', () => {
  it('9: purposes and refusals', async () => {
    const lacking = (can: Array<'write' | 'note' | 'recall'>) => fakeMemory({ health: { state: 'ready', can, kinds: [], statuses: [] } });
    const a = make(lacking(['write']));
    expect(await a.mem.remember(cwd, note(), { by: 'user' })).toEqual({ skipped: 'This memory does not take notes.' });
    expect(a.fake.writes).toEqual([]);
    const b = make(lacking(['note']));
    expect(await b.mem.remember(cwd, note(), { by: 'user' })).toEqual({ id: 'n_1', kind: 'alpha' });
    expect(b.fake.writes).toHaveLength(1);
    expect(b.fake.writes[0].purpose).toBe('note');
    expect(await b.mem.remember(cwd, note({ purpose: 'outcome' }), { by: 'user' })).toEqual({ skipped: 'This memory does not take notes.' });
    expect(b.fake.writes).toHaveLength(1);
    const c = make(lacking(['write']));
    expect(await c.mem.remember(cwd, note({ purpose: 'outcome' }), { by: 'reins' })).toEqual({ id: 'n_1', kind: 'alpha' });

    store.putSetting('memory.on', false);
    const off = make();
    expect(await off.mem.remember(cwd, note(), { by: 'user' })).toEqual({ error: 'Memory is off. Turn it on in Settings.' });
    expect(off.fake.calls.map((x) => x.fn).filter((f) => f !== 'check' && f !== 'configure')).toEqual([]);
    store.putSetting('memory.on', true);
    expect(await off.mem.remember(path.join(cwd, 'nope'), note(), { by: 'user' })).toEqual({ error: 'cwd must be the folder of an open session.' });
  });

  it('10: one ledger write unless duplicate', async () => {
    const { mem, fake } = make();
    expect(await mem.remember(cwd, note(), { by: 'draft', draftId: 'd_00000001' })).toEqual({ id: 'n_1', kind: 'alpha' });
    expect(store.listLedger('fake-store', 10)).toMatchObject([{ op: 'write', id: 'n_1', title: 'A note', by: 'draft', draftId: 'd_00000001' }]);
    fake.writeResult = { id: 'n_2', kind: 'alpha', duplicate: true };
    expect(await mem.remember(cwd, note(), { by: 'user' })).toEqual({ id: 'n_2', kind: 'alpha', duplicate: true });
    expect(store.listLedger('fake-store', 10)).toHaveLength(1);
  });

  it('11: storeRun writes the W3 note and row, plus one ledger write', async () => {
    const { mem, fake } = make();
    const rows: LogRow[] = [
      { sessionId: 's1', seq: 1, ts: 1, runId: 'r1', type: 'agent_edit', data: { file: 'a.ts' } },
      { sessionId: 's1', seq: 2, ts: 2, runId: 'r1', type: 'turn_ended', data: { text: 'Intro.\n\nAll set.' } },
    ];
    const receipt = { workflow: 'upload', totalTurns: 3, totalTimeMs: 12_000, totalCostUsd: 0.01 } as unknown as Receipt;
    mem.storeRun({ sessionId: 's1', cwd, runId: 'r1', workflow: { name: 'upload', task: 'Fix the upload' }, receipt, rows, agent: 'main', log: (type, data) => { logged.push({ type, data }); } });
    await vi.waitFor(() => expect(memRows()).toHaveLength(1));
    expect(fake.writes).toEqual([{
      purpose: 'outcome',
      title: 'Playbook upload finished',
      text: 'Task: Fix the upload\n\nReceipt: 3 turns, 12 s, $0.0100\n\nChanged: a.ts\n\nAll set.',
      paths: ['a.ts'],
      inferred: true,
      by: { session: 's1', agent: 'main', runId: 'r1', workflow: 'upload' },
    }]);
    expect(memRows()[0]).toEqual({ op: 'store', by: 'reins', backend: 'fake-memory', agent: 'main', items: [{ id: 'n_1', kind: 'alpha', title: 'Playbook upload finished' }] });
    expect(store.listLedger('fake-store', 10)).toMatchObject([{ op: 'write', id: 'n_1', by: 'reins' }]);
  });
});

describe('preference list', () => {
  it('16: the cap holds for shown preferences only', async () => {
    const { mem } = make();
    for (let i = 0; i < 50; i++) expect(await mem.addPref(cwd, `Rule ${i}.`)).toHaveProperty('preference');
    const over = await mem.addPref(cwd, 'One more.');
    expect(over).toHaveProperty('error');
    expect((over as { error: string }).error).toContain('50');
    expect(await mem.prefs(cwd, false)).toHaveLength(50);

    const first = (await mem.prefs(cwd, false) as Array<{ id: string }>)[0];
    expect(await mem.hidePref(cwd, first.id, true)).toBeUndefined();
    expect(await mem.prefs(cwd, false)).toHaveLength(49);
    expect(await mem.prefs(cwd, true)).toHaveLength(50);
    expect(await mem.addPref(cwd, 'Fits now.')).toHaveProperty('preference');
    expect(await mem.hidePref(cwd, first.id, false)).toContain('50');
  });

  it('16a: text rules, the key and the folder', async () => {
    const small = make().mem;
    expect(await small.addPref(cwd, 'a\nb')).toHaveProperty('error');
    expect(await small.addPref(cwd, '   ')).toHaveProperty('error');
    expect(await small.addPref(cwd, 'x'.repeat(301))).toHaveProperty('error');
    expect(await small.addPref(cwd, 'x'.repeat(300))).toHaveProperty('preference');
    expect(await small.addPref(cwd, `use ${KEY} here`)).toEqual({ error: 'That text holds a saved key.' });
    expect(await small.prefs(path.join(cwd, 'other'), false)).toEqual({ error: 'cwd must be the folder of an open session.' });
  });

  it('16c: edit, hide and show change updatedAt and the list', async () => {
    let t = 100;
    const one = make(fakeMemory(), () => t).mem;
    const p = (await one.addPref(cwd, 'Old.') as { preference: { id: string; updatedAt: number } }).preference;
    t = 500;
    const e = (await one.editPref(cwd, p.id, 'New.') as { preference: { text: string; updatedAt: number } }).preference;
    expect(e).toMatchObject({ text: 'New.', updatedAt: 500 });
    t = 900;
    expect(await one.hidePref(cwd, p.id, true)).toBeUndefined();
    expect(await one.prefs(cwd, false)).toEqual([]);
    expect((await one.prefs(cwd, true) as Array<{ updatedAt: number; hidden: boolean }>)[0]).toMatchObject({ hidden: true, updatedAt: 900 });
    t = 1300;
    expect(await one.hidePref(cwd, p.id, false)).toBeUndefined();
    expect((await one.prefs(cwd, false) as Array<{ updatedAt: number }>)[0].updatedAt).toBe(1300);
    expect(await one.hidePref(cwd, 'p_ffffffff', true)).toBe('No such preference.');
  });

  it('16b: a refused call asks the backend nothing', async () => {
    store.putSetting('memory.on', false);
    const { mem, fake } = make();
    expect(await mem.addPref(cwd, 'x')).toEqual({ error: 'Memory is off. Turn it on in Settings.' });
    expect(await mem.prefs(cwd, false)).toEqual({ error: 'Memory is off. Turn it on in Settings.' });
    expect(fake.calls.map((c) => c.fn).filter((f) => f !== 'check' && f !== 'configure')).toEqual([]);
  });
});
