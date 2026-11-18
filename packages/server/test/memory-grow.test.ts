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
import { openStore, redactingStore, type LogRow, type Store } from '../src/store.js';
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
    await vi.advanceTimersByTimeAsync(15_000);   // a cold start gets the longer first-reply wait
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
    expect(memRows()).toEqual([{ op: 'recall', by: 'reins', backend: '', prefs: 1, tokens: Math.ceil(wrapped('Be brief.').length / 4), ms: expect.any(Number), prefItems: [{ id: 'p_00000001', title: 'Be brief.' }] }]);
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

  it('7: health calls are absolute: one for the first recalling turn of a folder, none after', async () => {
    const { mem, fake } = make();
    fake.items = [item('k_1', 'Recalled one')];
    await mem.beforeTurn(turn());
    await vi.waitFor(() => expect(seen(fake, 'health')).toBe(1));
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
    expect(await b.mem.remember(cwd, note(), { by: 'user' })).toEqual({ id: 'n_1', kind: 'alpha', seq: expect.any(Number) });
    expect(b.fake.writes).toHaveLength(1);
    expect(b.fake.writes[0].purpose).toBe('note');
    expect(await b.mem.remember(cwd, note({ purpose: 'outcome' }), { by: 'user' })).toEqual({ skipped: 'This memory does not take notes.' });
    expect(b.fake.writes).toHaveLength(1);
    const c = make(lacking(['write']));
    expect(await c.mem.remember(cwd, note({ purpose: 'outcome' }), { by: 'reins' })).toEqual({ id: 'n_1', kind: 'alpha', seq: expect.any(Number) });

    store.putSetting('memory.on', false);
    const off = make();
    expect(await off.mem.remember(cwd, note(), { by: 'user' })).toEqual({ error: 'Memory is off. Turn it on in Settings.' });
    expect(off.fake.calls.map((x) => x.fn).filter((f) => f !== 'check' && f !== 'configure')).toEqual([]);
    store.putSetting('memory.on', true);
    expect(await off.mem.remember(path.join(cwd, 'nope'), note(), { by: 'user' })).toEqual({ error: 'cwd must be the folder of an open session.' });
  });

  it('10: one ledger write unless duplicate', async () => {
    const { mem, fake } = make();
    expect(await mem.remember(cwd, note(), { by: 'draft', draftId: 'd_00000001' })).toEqual({ id: 'n_1', kind: 'alpha', seq: expect.any(Number) });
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

// W4 B1b: usage evidence, the ledger, undo and the tidy pass.
const DAY = 86_400_000;
const usage = (id: string) => store.listUsage('fake-store').find((u) => u.id === id);
const full = (id: string, o: Partial<{ title: string; text: string; kind: string; own: boolean; hidden: boolean; live: boolean; updated: string }> = {}) => ({ id, kind: 'beta', title: `T ${id}`, text: 'old', own: true, hidden: false, live: true, ...o });
const seed = (id: string, title: string, at: number) => store.touchUsage('fake-store', [{ id, title }], at, 'seen');

describe('usage', () => {
  it('12: items records seen for own items only', async () => {
    const { mem, fake } = make();
    fake.items = [item('k_1', 'One'), { ...item('k_2', 'Two'), own: false }];
    const r = await mem.items(cwd, { limit: 5 });
    expect('items' in r && r.items).toHaveLength(2);
    expect(usage('k_1')).toMatchObject({ title: 'One', recalls: 0 });
    expect(usage('k_2')).toBeUndefined();
  });

  it('12a: a recalling turn records used; health is 1 call, then none', async () => {
    const { mem, fake } = make(fakeMemory(), () => 5000);
    fake.items = [item('k_1', 'One')];
    await mem.beforeTurn(turn());
    await vi.waitFor(() => expect(usage('k_1')).toMatchObject({ recalls: 1, lastUsed: 5000 }));
    expect(seen(fake, 'health')).toBe(1);
    await mem.beforeTurn(turn({ owner: 'b' }));
    await vi.waitFor(() => expect(usage('k_1')?.recalls).toBe(2));
    expect(seen(fake, 'health')).toBe(1);
  });

  it('12b: an L0 line whose title matches a usage row records used for that row', async () => {
    const { mem } = make(fakeMemory(), () => 7000);
    seed('k_9', 'Standing one', 1);
    seed('k_8', 'Other title', 1);
    await mem.beforeTurn(turn());
    await vi.waitFor(() => expect(usage('k_9')).toMatchObject({ recalls: 1, lastUsed: 7000 }));
    expect(usage('k_8')?.recalls).toBe(0);
  });

  it('12c: feedback counts only after the backend took it', async () => {
    const { mem, fake } = make();
    fake.items = [item('k_1', 'One')];
    seed('k_1', 'One', 1);
    fake.throws.set('feedback', 'no');
    expect(await mem.feedback(cwd, 'k_1', false)).toHaveProperty('error');
    expect(usage('k_1')).toMatchObject({ notUseful: 0, useful: 0 });
    fake.throws.delete('feedback');
    expect(await mem.feedback(cwd, 'k_1', false)).toMatchObject({ backend: 'fake-memory' });
    expect(await mem.feedback(cwd, 'k_1', true)).toMatchObject({ backend: 'fake-memory' });
    expect(usage('k_1')).toMatchObject({ notUseful: 1, useful: 1 });
  });

  it('12d: remember records seen for the new id', async () => {
    const { mem } = make();
    await mem.remember(cwd, note(), { by: 'user' });
    expect(usage('n_1')).toMatchObject({ title: 'A note', recalls: 0 });
  });

  it('12e: a key in an id still answers the list and writes no usage row for it', async () => {
    store = redactingStore(store, redactor());
    const { mem, fake } = make();
    fake.items = [item(`k_${KEY}`, 'Bad'), item('k_2', 'Fine')];
    const r = await mem.items(cwd, { limit: 5 });
    expect('items' in r && r.items).toHaveLength(2);
    expect(usage('k_2')).toBeDefined();
    expect(store.listUsage('fake-store')).toHaveLength(1);
  });

  it('12f: item carries usage when a row exists, none otherwise', async () => {
    const { mem, fake } = make(fakeMemory(), () => 5000);
    fake.items = [item('k_1', 'One')];
    await mem.beforeTurn(turn());
    await vi.waitFor(() => expect(usage('k_1')?.recalls).toBe(1));
    fake.items.push(item('k_2', 'Two'));
    const a = await mem.item(cwd, 'k_1');
    expect(a && 'usage' in a ? a.usage : undefined).toEqual({ recalls: 1, lastUsed: 5000, useful: 0, notUseful: 0 });
    const b = await mem.item(cwd, 'k_2');
    expect(b && 'item' in b).toBe(true);
    expect(b).not.toHaveProperty('usage');
  });
});

describe('ledger and undo', () => {
  const rows = () => store.listLedger('fake-store', 20);

  it('13: edit (with before), hide, show', async () => {
    const { mem, fake } = make(fakeMemory(), () => 10);
    fake.items = [full('k_1', { title: 'T', text: 'old' })];
    expect(await mem.edit(cwd, 'k_1', { text: 'new' })).toBeUndefined();
    expect(await mem.hide(cwd, 'k_1', true)).toBeUndefined();
    expect(await mem.hide(cwd, 'k_1', false, { by: 'curator', draftId: 'd_00000001' })).toBeUndefined();
    expect(rows().map((r) => [r.op, r.by, r.id])).toEqual([['show', 'curator', 'k_1'], ['hide', 'user', 'k_1'], ['edit', 'user', 'k_1']]);
    expect(rows()[0].draftId).toBe('d_00000001');
    expect(rows()[2]).toMatchObject({ title: 'T', before: { title: 'T', text: 'old', kind: 'beta' } });
  });

  it('13a: a refused hide writes no row', async () => {
    const { mem, fake } = make();
    fake.items = [full('k_1', { own: false })];
    expect(await mem.hide(cwd, 'k_1', true)).toContain('another store');
    expect(rows()).toEqual([]);
  });

  it('13b: preference changes', async () => {
    const { mem } = make();
    const p = (await mem.addPref(cwd, 'Old.') as { preference: { id: string } }).preference;
    await mem.editPref(cwd, p.id, 'New.');
    await mem.hidePref(cwd, p.id, true);
    await mem.hidePref(cwd, p.id, false);
    expect(rows().map((r) => [r.op, r.id, r.by])).toEqual([['show', p.id, 'user'], ['hide', p.id, 'user'], ['edit', p.id, 'user'], ['write', p.id, 'user']]);
    expect(rows()[2].before?.text).toBe('Old.');
  });

  it('14: undo of hide shows the note again, keeps its usage, marks the row, adds its own row', async () => {
    const { mem, fake } = make(fakeMemory(), () => 900);
    fake.items = [full('k_1')];
    seed('k_1', 'T k_1', 1);
    store.markUsage('fake-store', 'k_1', false);
    await mem.hide(cwd, 'k_1', true);
    const seq = rows()[0].seq;
    expect(await mem.undo(cwd, seq)).toBeUndefined();
    expect(fake.calls.filter((c) => c.fn === 'hide').map((c) => c.args.slice(1))).toEqual([['k_1', true], ['k_1', false]]);
    expect(usage('k_1')).toMatchObject({ keptAt: 900, notUseful: 0 });
    expect(store.getLedger(seq)?.undone).toBe(900);
    expect(rows()[0]).toMatchObject({ op: 'show', id: 'k_1' });
    expect(await mem.undo(cwd, seq)).toBe('That change was already undone.');
    expect(rows()).toHaveLength(2);
  });

  it('14a: undo of show hides, of edit writes before back, of write hides', async () => {
    const { mem, fake } = make();
    fake.items = [full('k_1', { title: 'T', text: 'old' }), full('n_1')];
    await mem.hide(cwd, 'k_1', false);
    expect(await mem.undo(cwd, rows()[0].seq)).toBeUndefined();
    expect(fake.calls.filter((c) => c.fn === 'hide').at(-1)?.args.slice(1)).toEqual(['k_1', true]);
    await mem.edit(cwd, 'k_1', { text: 'new' });
    expect(await mem.undo(cwd, rows()[0].seq)).toBeUndefined();
    expect(fake.calls.filter((c) => c.fn === 'edit').at(-1)?.args.slice(1)).toEqual(['k_1', { title: 'T', text: 'old', kind: 'beta' }]);
    await mem.remember(cwd, note(), { by: 'user' });
    expect(await mem.undo(cwd, rows()[0].seq)).toBeUndefined();
    expect(fake.calls.filter((c) => c.fn === 'hide').at(-1)?.args.slice(1)).toEqual(['n_1', true]);
  });

  it('14b: a gone note and an unknown change', async () => {
    const { mem, fake } = make();
    const seq = store.addLedger({ at: 1, store: 'fake-store', op: 'hide', id: 'k_9', title: 'x', by: 'user' });
    expect(await mem.undo(cwd, seq)).toBe("That note is no longer in this project's memory.");
    expect(fake.calls.some((c) => c.fn === 'hide')).toBe(false);
    expect(store.getLedger(seq)?.undone).toBeUndefined();
    expect(await mem.undo(cwd, 9999)).toBe('No such change.');
  });

  it('14e: undo of an edit of a 15,000 character note puts all of it back; a longer one has nothing to put back', async () => {
    const { mem, fake } = make();
    const long = 'x'.repeat(15_000);
    fake.items = [full('k_1', { title: 'T', text: long }), full('k_2', { text: 'y'.repeat(20_001) })];
    await mem.edit(cwd, 'k_1', { text: 'new' });
    expect(rows()[0].before?.text).toHaveLength(15_000);
    expect(await mem.undo(cwd, rows()[0].seq)).toBeUndefined();
    expect(fake.calls.filter((c) => c.fn === 'edit').at(-1)?.args.slice(1)).toEqual(['k_1', { title: 'T', text: long, kind: 'beta' }]);
    await mem.edit(cwd, 'k_2', { text: 'new' });
    expect(rows()[0].before).toBeUndefined();
    expect(await mem.undo(cwd, rows()[0].seq)).toBe('There is nothing to put back.');
    expect(seen(fake, 'edit')).toBe(3);
  });

  it('14f: two undo calls on one change at once: one applies, the other says it was undone', async () => {
    const { mem, fake } = make();
    fake.items = [full('k_1')];
    await mem.hide(cwd, 'k_1', true);
    const seq = rows()[0].seq;
    const both = await Promise.all([mem.undo(cwd, seq), mem.undo(cwd, seq)]);
    expect([...both].sort()).toEqual(['That change was already undone.', undefined].sort());
    expect(fake.calls.filter((c) => c.fn === 'hide').map((c) => c.args.slice(1))).toEqual([['k_1', true], ['k_1', false]]);
    expect(rows()).toHaveLength(2);
  });

  it('14c: undo of a preference change restores it', async () => {
    const { mem } = make();
    const p = (await mem.addPref(cwd, 'Old.') as { preference: { id: string } }).preference;
    await mem.editPref(cwd, p.id, 'New.');
    expect(await mem.undo(cwd, rows()[0].seq)).toBeUndefined();
    expect((await mem.prefs(cwd, false) as Array<{ text: string }>)[0].text).toBe('Old.');
    await mem.hidePref(cwd, p.id, true);
    expect(await mem.undo(cwd, rows()[0].seq)).toBeUndefined();
    expect(await mem.prefs(cwd, false)).toHaveLength(1);
    expect(await mem.undo(cwd, rows().find((r) => r.op === 'write')!.seq)).toBeUndefined();
    expect(await mem.prefs(cwd, false)).toEqual([]);
  });

  it('14d: keepUsage and ledger answer for an open folder only', async () => {
    const { mem } = make(fakeMemory(), () => 50);
    seed('k_1', 'One', 1);
    await mem.keepUsage(cwd, ['k_1']);
    expect(usage('k_1')?.keptAt).toBe(50);
    await mem.keepUsage(path.join(cwd, 'nope'), ['k_1']);
    expect(await mem.ledger(path.join(cwd, 'nope'), 5)).toEqual({ error: 'cwd must be the folder of an open session.' });
    expect(await mem.ledger(cwd, 5)).toEqual([]);
  });
});

describe('tidy', () => {
  const T = 100 * DAY;
  const iso = (ago: number) => new Date(T - ago).toISOString();

  it('15: confirms each candidate with get', async () => {
    const { mem, fake } = make(fakeMemory(), () => T);
    fake.items = [full('k_a'), full('k_hid', { hidden: true }), full('k_dead', { live: false }), full('k_far', { own: false }), full('k_new', { updated: iso(2 * DAY) })];
    for (const id of ['k_a', 'k_hid', 'k_dead', 'k_far', 'k_new', 'k_gone']) seed(id, `T ${id}`, T - 40 * DAY);
    const r = await mem.tidy(cwd, { auto: false });
    expect(r).toMatchObject({ report: { at: T, checked: 6, stale: 6, proposed: 1 }, items: [{ id: 'k_a', kind: 'beta', title: 'T k_a', why: 'Not used for 40 days', pick: true }] });
    expect(usage('k_gone')).toBeUndefined();
    expect(usage('k_far')).toBeDefined();
    expect(usage('k_hid')).toBeDefined();
  });

  it('15a: at most 25 get calls', async () => {
    const { mem, fake } = make(fakeMemory(), () => T);
    for (let i = 0; i < 30; i++) { fake.items.push(full(`k_${i}`)); seed(`k_${i}`, `T${i}`, T - 40 * DAY); }
    const r = await mem.tidy(cwd, { auto: false });
    expect(seen(fake, 'get')).toBe(25);
    expect(r).toMatchObject({ report: { checked: 30, proposed: 25 } });
  });

  it('15b: auto asks health only; a backend not ready gives skipped and no start, no get', async () => {
    const { mem, fake } = make(fakeMemory({ health: { state: 'stopped', can: [], kinds: [], statuses: [] } }), () => T);
    fake.items = [full('k_a')];
    seed('k_a', 'T k_a', T - 40 * DAY);
    expect(await mem.tidy(cwd, { auto: true })).toMatchObject({ report: { skipped: 'Memory was not ready.', proposed: 0 }, items: [] });
    expect(seen(fake, 'start')).toBe(0);
    expect(seen(fake, 'get')).toBe(0);
    fake.health = { state: 'ready', can: [], kinds: [], statuses: [] };
    expect(await mem.tidy(cwd, { auto: true })).toMatchObject({ report: { proposed: 1 } });
    expect(seen(fake, 'start')).toBe(0);
    expect(seen(fake, 'get')).toBe(1);
  });

  it('15d: an auto pass whose health turns stopped part way asks no more notes and starts nothing', async () => {
    const { mem, fake } = make(fakeMemory(), () => T);
    const items = [full('k_a'), full('k_b'), full('k_c')];
    fake.items = items;
    // the first get turns the backend off, as a closing session would
    items.find = (...a: Parameters<typeof items.find>) => { fake.health = { state: 'stopped', can: [], kinds: [], statuses: [] }; return Array.prototype.find.apply(items, a as never); };
    for (const x of items) seed(x.id, `T ${x.id}`, T - 40 * DAY);
    const r = await mem.tidy(cwd, { auto: true });
    expect(r).toMatchObject({ report: { skipped: 'Memory was not ready.', proposed: 0 }, items: [] });
    expect(seen(fake, 'get')).toBe(1);
    expect(seen(fake, 'start')).toBe(0);
  });

  it('15e: an auto pass whose folder closes part way stops before the next note', async () => {
    const open = [cwd];
    const fake = fakeMemory();
    const mem = createMemory({ store, found: { id: 'fake-memory', factory: fake.factory }, host: host(), redactor: redactor(), openCwds: () => open, clock: () => T });
    fake.items = [full('k_a'), full('k_b')];
    const find = fake.items.find.bind(fake.items);
    fake.items.find = (...a: Parameters<typeof find>) => { open.length = 0; return find(...a); };
    for (const x of fake.items) seed(x.id, `T ${x.id}`, T - 40 * DAY);
    expect(await mem.tidy(cwd, { auto: true })).toMatchObject({ report: { skipped: 'Memory was not ready.' }, items: [] });
    expect(seen(fake, 'get')).toBe(1);
  });

  it('15c: manual starts the backend; off and unopened folders are refused', async () => {
    const { mem, fake } = make(fakeMemory(), () => T);
    expect(await mem.tidy(cwd, { auto: false })).toMatchObject({ report: { checked: 0, proposed: 0 }, items: [] });
    expect(seen(fake, 'start')).toBe(1);
    expect(await mem.tidy(path.join(cwd, 'nope'), { auto: false })).toEqual({ error: 'cwd must be the folder of an open session.' });
    store.putSetting('memory.on', false);
    expect(await mem.tidy(cwd, { auto: true })).toEqual({ error: 'Memory is off. Turn it on in Settings.' });
  });
});