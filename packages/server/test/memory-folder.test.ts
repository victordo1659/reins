// W5 B1: the memory folder question (G15). A fake backend that serves `creates` is gated until the user answers.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemory, memoryHost, type TurnMemory } from '../src/memory.js';
import { Redactor } from '../src/secrets.js';
import { openStore, type Store } from '../src/store.js';
import { fakeMemory, type FakeMemory } from './memory-fake.js';

const TEXT = 'hello there';
const CREATES = 'D:/x/.knowl';
const WAITS = 'Memory waits for your answer about its folder.';
const OFF = 'Memory is off for this project.';
let dir: string;
let cwd: string;
let store: Store;
let logged: Array<{ type: string; data: any }>;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-memf-'));
  cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-memfcwd-')));
  store = openStore(':memory:');
  store.putSetting('memory.askFolder', true);   // these cases are the asking path; the default (no question) is the last case
  logged = [];
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(cwd, { recursive: true, force: true });
});

const redactor = () => new Redactor({ home: dir, env: {}, keyEnvNames: () => [] });
function make(fake: FakeMemory = fakeMemory({ creates: CREATES })) {
  const mem = createMemory({ store, found: { id: 'fake-memory', factory: fake.factory }, host: memoryHost({ home: dir, helperEnv: () => ({}) }), redactor: redactor(), openCwds: () => [cwd] });
  return { mem, fake };
}
const turn = (o: Partial<TurnMemory> = {}): TurnMemory => ({
  sessionId: 's1', cwd, owner: '', text: TEXT, fresh: true, signal: new AbortController().signal,
  log: (type, data) => { logged.push({ type, data }); }, ...o,
});
const memRows = () => logged.filter((r) => r.type === 'memory').map((r) => r.data);
const count = (f: FakeMemory, fn: string) => f.calls.filter((c) => c.fn === fn).length;
// The setting key of spec 4.4: growth.folder.<12 hex of sha256(store key)>; the fake serves the store key 'fake-store'.
const answerKey = `growth.folder.${createHash('sha256').update('fake-store').digest('hex').slice(0, 12)}`;

describe('the default: no question', () => {
  it('with no answer and askFolder off, the folder counts as yes: memory starts', async () => {
    store.putSetting('memory.askFolder', false);
    const { mem, fake } = make();
    await mem.beforeTurn(turn());
    expect((await mem.folder(cwd)).answer).toBe('yes');
    expect(count(fake, 'start')).toBeGreaterThan(0);
  });

  it('an answer of no still wins over the default', async () => {
    store.putSetting('memory.askFolder', false);
    const { mem, fake } = make();
    await mem.setFolder(cwd, 'no');
    await mem.beforeTurn(turn());
    expect((await mem.folder(cwd)).answer).toBe('no');
    expect(count(fake, 'start')).toBe(0);
  });
});

describe('a gated folder', () => {
  it('1: no answer: the turn sends no recall, logs the words, and starts nothing', async () => {
    const { mem, fake } = make();
    expect(await mem.beforeTurn(turn())).toBe(TEXT);
    // the start panel already asks, so a waiting folder logs no row (the answered-no row of case 3 and the prefs row of case 4 are the present pairs)
    expect(memRows()).toEqual([]);
    expect(count(fake, 'start')).toBe(0);
    expect(count(fake, 'recall')).toBe(0);
  });

  it('2: every other way in starts nothing: storeRun, warm, view, remember, tidy, route, hostConfig', async () => {
    const { mem, fake } = make();
    fake.hostConfig = { hooks: {}, mcpServers: {} };
    mem.storeRun({ sessionId: 's1', cwd, runId: 'r1', workflow: { name: 'w' }, receipt: { totalTurns: 1, totalTimeMs: 1, totalCostUsd: 0 } as never, rows: [], log: (type, data) => { logged.push({ type, data }); } });
    mem.warm(cwd);
    const v = await mem.view(cwd);
    const r = await mem.remember(cwd, { purpose: 'note', title: 't', text: 'x', inferred: false, by: {} } as never, { by: 'user' });
    const t = await mem.tidy(cwd, { auto: false });
    const l = await mem.items(cwd, { limit: 5 });
    expect(await mem.hostConfig('claude', cwd)).toBeUndefined();
    await new Promise((ok) => setTimeout(ok, 20));
    expect(count(fake, 'start')).toBe(0);
    expect(count(fake, 'list')).toBe(0);
    expect(v.folder).toEqual({ creates: CREATES });
    expect(r).toEqual({ skipped: WAITS });
    expect('report' in t && t.report.skipped).toBe('Memory was not ready.');
    expect(l).toEqual({ error: WAITS });
    expect(memRows().some((x) => x.op === 'store')).toBe(false);
    // present: the same service hands out its host config once the folder is answered yes
    await mem.setFolder(cwd, 'yes');
    expect(await mem.hostConfig('claude', cwd)).toEqual({ hooks: {}, mcpServers: {} });
  });

  it('3: yes starts once; no says the memory is off and starts nothing', async () => {
    const yes = make();
    await yes.mem.setFolder(cwd, 'yes');
    expect(yes.mem.view).toBeTypeOf('function');
    await yes.mem.beforeTurn(turn());
    expect(count(yes.fake, 'start')).toBe(1);
    expect(store.getSetting(answerKey)).toBe('yes');
    expect(await yes.mem.folder(cwd)).toEqual({ creates: CREATES, answer: 'yes' });
    logged = [];
    const no = make();
    await no.mem.setFolder(cwd, 'no');
    expect(await no.mem.beforeTurn(turn())).toBe(TEXT);
    expect(memRows()).toEqual([{ op: 'recall', by: 'reins', backend: 'fake-memory', skipped: OFF }]);
    expect(count(no.fake, 'start')).toBe(0);
    expect(await no.mem.folder(cwd)).toEqual({ creates: CREATES, answer: 'no' });
  });

  it('4: a stored preference still goes while gated; with none the text is as it came', async () => {
    const { mem } = make();
    expect(await mem.beforeTurn(turn())).toBe(TEXT);
    const added = await mem.addPref(cwd, 'Use tabs.');
    expect('preference' in added).toBe(true);
    const out = await mem.beforeTurn(turn());
    expect(out).toContain('- Use tabs.');
    expect(out.endsWith(TEXT)).toBe(true);
    expect(memRows().at(-1)).toMatchObject({ skipped: WAITS, prefs: 1 });
  });

  it('5: a backend with no `creates` is never gated: the first turn starts it once', async () => {
    const { mem, fake } = make(fakeMemory());
    await mem.beforeTurn(turn());
    expect(count(fake, 'start')).toBe(1);
    expect(await mem.folder(cwd)).toEqual({});
    expect((await mem.view(cwd)).folder).toBeUndefined();
  });

  it('6: toolText comes from the backend; none without it', () => {
    const { mem } = make(fakeMemory({ toolText: (s, n) => (s === 'fake' ? `Words for ${n}` : undefined) }));
    expect(mem.toolText('fake', 'fake_find')).toBe('Words for fake_find');
    expect(mem.toolText('other', 'fake_find')).toBeUndefined();
    expect(make(fakeMemory()).mem.toolText('fake', 'fake_find')).toBeUndefined();
  });
});
