import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CatalogModel } from '../src/catalog.js';
import { providerViews, startMods } from '../src/engines.js';
import { SETTINGS, contextSize, contextWindow, detachedRuns, priceFor, stillOverAfterCompaction, readSetting, readJobSettings, switchEstimate, switchCheck } from '../src/settings.js';
import { openStore, type LogRow } from '../src/store.js';
import { bootLoop, cleanup } from './http-helpers.js';
import { usePack } from './pack-helper.js';

let seq = 0;
const row = (type: string, data: unknown = null, runId?: string): LogRow =>
  ({ sessionId: 's', seq: ++seq, ts: 0, type, data, ...(runId ? { runId } : {}) });
const usage = (used: number) => row('engine', { type: 'usage', model: 'm', used, window: 1_000_000 });

describe('media settings', () => {
  const ok = (k: string, v: unknown) => (SETTINGS as Record<string, { valid: (v: unknown) => boolean }>)[k]!.valid(v);
  it('media.order is a list of ids', () => {
    expect(ok('media.order', ['speech-edge'])).toBe(true);
    expect(ok('media.order', [1])).toBe(false);
    expect(ok('media.order', 'x')).toBe(false);
  });
  it('media.rows maps a row id to one line values', () => {
    expect(ok('media.rows', { 'speech-edge': { voice: 'a', 'voice.vi': 'b' } })).toBe(true);
    expect(ok('media.rows', { 'speech-edge': { voice: 'a\nb' } })).toBe(false);
    expect(ok('media.rows', { 'speech-edge': { voice: '' } })).toBe(false);
    expect(ok('media.rows', { 'speech-edge': 'x' })).toBe(false);
    expect(ok('media.rows', [])).toBe(false);
    expect(ok('media.rows', Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`r${i}`, { voice: 'a' }])))).toBe(false);
  });
  it('media.speed is 0.25 to 4', () => {
    expect(ok('media.speed', 1)).toBe(true);
    expect(ok('media.speed', 0.25)).toBe(true);
    expect(ok('media.speed', 0.1)).toBe(false);
    expect(ok('media.speed', 5)).toBe(false);
    expect(ok('media.speed', '1')).toBe(false);
  });
});

describe('readSetting', () => {
  it('reads the default, a stored value, and falls back on an invalid one', () => {
    const store = openStore(':memory:');
    expect(readSetting(store, 'switchApprovalTokens')).toBe(200_000);
    expect(readSetting(store, 'switchApprovalUsd')).toBe(0.5);
    store.putSetting('switchApprovalTokens', 5000);
    store.putSetting('switchApprovalUsd', 1.25);
    expect(readSetting(store, 'switchApprovalTokens')).toBe(5000);
    expect(readSetting(store, 'switchApprovalUsd')).toBe(1.25);
    store.putSetting('switchApprovalTokens', -1);
    store.putSetting('switchApprovalUsd', 'x');
    expect(readSetting(store, 'switchApprovalTokens')).toBe(200_000);
    expect(readSetting(store, 'switchApprovalUsd')).toBe(0.5);
    store.close();
  });
});

describe('readSetting subagentApprovals', () => {
  it("is 'ask' by default, 'deny' once stored, and 'ask' again for anything that is not exactly ask or deny", () => {
    const store = openStore(':memory:');
    expect(readSetting(store, 'subagentApprovals')).toBe('ask');
    store.putSetting('subagentApprovals', 'deny');
    expect(readSetting(store, 'subagentApprovals')).toBe('deny');
    store.putSetting('subagentApprovals', 'ask');
    expect(readSetting(store, 'subagentApprovals')).toBe('ask');
    for (const bad of ['nope', 3, null, 'ASK', '', 'Deny']) {
      store.putSetting('subagentApprovals', 'deny');
      store.putSetting('subagentApprovals', bad as never);
      expect(readSetting(store, 'subagentApprovals')).toBe('ask');
    }
    store.close();
  });
  it('the validator itself takes only the two words', async () => {
    const { SETTINGS } = await import('../src/settings.js');
    const ok = (v: unknown) => SETTINGS.subagentApprovals.valid(v);
    expect([ok('ask'), ok('deny')]).toEqual([true, true]);
    expect([ok(3), ok(null), ok(undefined), ok('ASK'), ok(''), ok('nope'), ok(true)]).toEqual([false, false, false, false, false, false, false]);
  });
});

describe('contextSize', () => {
  it('is the newest usage, and unknown once anything else happened after it', () => {
    expect(contextSize([])).toBeUndefined();
    expect(contextSize([usage(10), usage(30)])).toBe(30);
    expect(contextSize([usage(30), row('note', { text: 'x' })])).toBe(30);
    expect(contextSize([usage(30), row('engine', { type: 'text', text: 'hi' })])).toBeUndefined();
    expect(contextSize([usage(30), row('engine', { type: 'tool_call', tool: 'Read', input: {} })])).toBeUndefined();
    expect(contextSize([usage(30), row('engine', { type: 'error', message: 'x' })])).toBeUndefined();
    expect(contextSize([usage(30), row('turn_failed', { error: 'x' })])).toBeUndefined();
    expect(contextSize([usage(10), row('engine', { type: 'text', text: 'hi' }), usage(5)])).toBe(5);
    expect(contextSize([usage(10), row('turn_failed', { error: 'x' }), row('engine', { type: 'text', text: 'hi' })])).toBeUndefined();
  });
});

describe('autoCompressAt and the compaction helpers (B)', () => {
  const compacted = () => row('engine', { type: 'compacted', trigger: 'manual', before: 30, after: 5 });

  it('autoCompressAt: 0.9 by default, a stored fraction up to 1 (off) is kept, anything else falls back', () => {
    const store = openStore(':memory:');
    expect(readSetting(store, 'autoCompressAt')).toBe(0.9);
    store.putSetting('autoCompressAt', 0.5);
    expect(readSetting(store, 'autoCompressAt')).toBe(0.5);
    store.putSetting('autoCompressAt', 1);
    expect(readSetting(store, 'autoCompressAt')).toBe(1);
    for (const bad of [0, 1.5, 'x']) {
      store.putSetting('autoCompressAt', bad);
      expect(readSetting(store, 'autoCompressAt')).toBe(0.9);
    }
    store.close();
  });

  it('a compaction makes the size unknown (the rule the deviation relies on)', () => {
    expect(contextSize([usage(30), compacted()])).toBeUndefined();
  });

  it('contextWindow is the newest usage row\'s window, whatever came after it', () => {
    expect(contextWindow([])).toBeUndefined();
    expect(contextWindow([row('engine', { type: 'usage', model: 'm', used: 5 })])).toBeUndefined();
    expect(contextWindow([usage(10), row('engine', { type: 'usage', model: 'm', used: 5, window: 200_000 })])).toBe(200_000);
    expect(contextWindow([usage(10), row('engine', { type: 'text', text: 'hi' }), compacted(), row('turn_failed', {})])).toBe(1_000_000);
  });

  it('contextWindow is unknown once the model was changed after the usage row', () => {
    const w = (n: number) => row('engine', { type: 'usage', model: 'm', used: 1, window: n });
    expect(contextWindow([w(200_000), row('settings', { model: 'x' })])).toBeUndefined();
    expect(contextWindow([row('settings', { model: 'x' }), w(1_000_000)])).toBe(1_000_000);
    expect(contextWindow([w(200_000), row('settings', { title: 't' })])).toBe(200_000);
  });

  it('stillOverAfterCompaction: a compaction, then usage rows that are all at or over the limit', () => {
    const f = (rows: LogRow[]) => stillOverAfterCompaction(rows, 10);
    expect(f([usage(20), compacted(), usage(10)])).toBe(true);
    expect(f([usage(20), compacted(), usage(10), usage(30), usage(11)])).toBe(true);
    expect(f([usage(20), compacted(), usage(10), usage(5)])).toBe(false);
    expect(f([usage(20), compacted(), usage(5), usage(30)])).toBe(false);
    expect(f([usage(20), compacted(), usage(5), compacted(), usage(30)])).toBe(true);
    expect(f([usage(20), compacted()])).toBe(false);
    expect(f([usage(20), usage(30)])).toBe(false);
    expect(f([])).toBe(false);
  });
});

describe('detachedRuns', () => {
  it('lists runs whose last row is run_detached', () => {
    expect(detachedRuns([row('run_started', {}, 'r1'), row('run_detached', {}, 'r1')])).toEqual(['r1']);
    expect(detachedRuns([row('run_detached', {}, 'r1'), row('note', {}, 'r1')])).toEqual([]);
    expect(detachedRuns([row('run_detached', {}, 'r1'), row('run_detached', {}, 'r2'), row('run_finished', {}, 'r1')])).toEqual(['r2']);
  });
});

describe('switchEstimate', () => {
  it('is tokens times the cache-write price, else the input price, per million', () => {
    expect(switchEstimate(37_000, { input: 5, cacheWrite: 10 })).toBeCloseTo(0.37, 10);
    expect(switchEstimate(1_000_000, { input: 5 })).toBe(5);
    expect(switchEstimate(37_000)).toBeUndefined();
  });
});

describe('switchCheck', () => {
  const base = { busy: false, detached: false, hasSession: true, used: 1000, target: 'm', label: 'Test model', estimate: 0.01, limits: { tokens: 200_000, usd: 0.5 } };
  const ask = (c: ReturnType<typeof switchCheck>) => (c && 'ask' in c ? c.ask : undefined);
  const SIZE = 'Asked because the context is at or over the 200,000-token switch limit.';
  it('busy and detached refuse with their words; busy beats detached', () => {
    expect(switchCheck({ ...base, busy: true })).toEqual({ refuse: 'Switch the model when the session is idle.' });
    expect(switchCheck({ ...base, detached: true })).toEqual({ refuse: 'A run is left paused in this session. Resume or stop it before switching the model.' });
    expect(switchCheck({ ...base, busy: true, detached: true })).toEqual({ refuse: 'Switch the model when the session is idle.' });
  });
  it('the other four ask, with the card words', () => {
    expect(switchCheck({ ...base, used: undefined })).toEqual({ ask: {
      prompt: 'Switch to Test model?',
      detail: 'The whole conversation goes to Test model as input. Reins does not know its size, so the cost cannot be estimated.',
    } });
    expect(ask(switchCheck({ ...base, used: 523_112, label: 'Opus 5.5', estimate: 4.184896 }))?.detail).toBe(
      `The whole conversation, 523,112 tokens, goes to Opus 5.5 as input. Estimate: about $4.18 (an estimate from the provider's price table).\n${SIZE}`);
    expect(ask(switchCheck({ ...base, used: 37_000, label: 'Fable 5.1', estimate: 0.7 }))?.detail).toBe(
      "The whole conversation, 37,000 tokens, goes to Fable 5.1 as input. Estimate: about $0.70 (an estimate from the provider's price table).\nAsked because the estimate is at or over the $0.50 switch limit.");
    expect(ask(switchCheck({ ...base, label: 'Fable 5.1', estimate: undefined }))?.detail).toBe(
      'The whole conversation, 1,000 tokens, goes to Fable 5.1 as input. No price is known for Fable 5.1, so the cost cannot be estimated.');
    expect(ask(switchCheck({ ...base, used: 523_112, estimate: undefined, label: 'Fable 5.1' }))?.detail).toBe(
      `The whole conversation, 523,112 tokens, goes to Fable 5.1 as input. No price is known for Fable 5.1, so the cost cannot be estimated.\n${SIZE}`);
  });
  it('both limits are "at or over": exactly the limit asks, one step under does not', () => {
    expect(ask(switchCheck({ ...base, used: 200_000 }))?.detail).toContain(SIZE);
    expect(switchCheck({ ...base, used: 199_999 })).toBeUndefined();
    expect(ask(switchCheck({ ...base, estimate: 0.5 }))?.detail).toContain('Asked because the estimate is at or over the $0.50 switch limit.');
    expect(switchCheck({ ...base, estimate: 0.49 })).toBeUndefined();
  });
  it('no session asks nothing whatever the size; under both limits is fine', () => {
    expect(switchCheck({ ...base, hasSession: false, used: undefined, estimate: undefined })).toBeUndefined();
    expect(switchCheck({ ...base, hasSession: false, used: 900_000, estimate: 9 })).toBeUndefined();
    expect(switchCheck(base)).toBeUndefined();
  });
});

describe('priceFor', () => {
  const provider = { prices: { t: { input: 2, cacheWrite: 4 } }, cacheWritePerInput: 2 };
  const cat = (price?: CatalogModel['price']): CatalogModel[] => [{ id: 'c', label: 'C', ...(price ? { price } : {}) }];
  it('the provider table comes first and is labelled table', () => {
    expect(priceFor(provider, cat({ input: 9, output: 9 }), 't', 1000)).toEqual({ input: 2, cacheWrite: 4, source: 'table' });
  });
  it('else the catalog input times cacheWritePerInput, labelled catalog', () => {
    expect(priceFor(provider, cat({ input: 3, output: 9, cacheWrite: 3.75 }), 'c', 1000)).toEqual({ input: 3, cacheWrite: 6, source: 'catalog' });
  });
  it('a context tier at or under the tokens is used; its missing input refuses', () => {
    const tiered = cat({ input: 1, output: 9, tiers: [{ size: 100, input: 5 }, { size: 500 }] });
    expect(priceFor(provider, tiered, 'c', 99)).toEqual({ input: 1, cacheWrite: 2, source: 'catalog' });
    expect(priceFor(provider, tiered, 'c', 100)).toEqual({ input: 5, cacheWrite: 10, source: 'catalog' });
    expect(priceFor(provider, tiered, 'c', 500)).toBeUndefined();
  });
  it('is undefined with no table row and no catalog price, or no cacheWritePerInput', () => {
    expect(priceFor(provider, [], 'c', 1)).toBeUndefined();
    expect(priceFor(provider, cat(), 'c', 1)).toBeUndefined();
    expect(priceFor({ prices: {} }, cat({ input: 3, output: 9 }), 'c', 1)).toBeUndefined();
  });

  // Milestone P, Task 15 (spec 6.1, 6.2): a provider's default price, and no cacheWritePerInput needed for it.
  it('the provider default price is the last resort: a cache write is billed as input, and no cacheWritePerInput is needed', () => {
    const local = { prices: {}, price: { input: 0, output: 0 } };
    expect(priceFor(local, [], 'any-model', 1000)).toEqual({ input: 0, cacheWrite: 0, source: 'table' });
    expect(priceFor({ prices: {}, price: { input: 0.5, output: 1 } }, [], 'x', 1)).toEqual({ input: 0.5, cacheWrite: 0.5, source: 'table' });
    // a catalog price without cacheWritePerInput cannot be priced from the catalog: the default is used
    expect(priceFor(local, cat({ input: 3, output: 9 }), 'c', 1)).toEqual({ input: 0, cacheWrite: 0, source: 'table' });
  });
  it('the model\'s table row and the catalog come before the provider default', () => {
    const p = { ...provider, price: { input: 0, output: 0 } };
    expect(priceFor(p, cat({ input: 9, output: 9 }), 't', 1000)).toEqual({ input: 2, cacheWrite: 4, source: 'table' });
    expect(priceFor(p, cat({ input: 3, output: 9 }), 'c', 1000)).toEqual({ input: 3, cacheWrite: 6, source: 'catalog' });
    expect(priceFor(p, [], 'unlisted', 1000)).toEqual({ input: 0, cacheWrite: 0, source: 'table' });
  });
  it('a provider with no default price and no table row still has no price (a USD budget on it is refused)', () => {
    expect(priceFor({ prices: {} }, [], 'c', 1)).toBeUndefined();
  });
  it('the claude manifest\'s estimate is what pin 4 recorded', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-settings-'));
    const mods = await startMods({ dir, env: {} });
    try {
      const claude = providerViews(mods).find((p) => p.id === 'claude-sub')!;
      expect(claude.price).toBeUndefined();
      const pin = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden-p', 'state.json'), 'utf8')).prices as Record<string, unknown>;
      for (const m of ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-1']) expect(priceFor(claude, [], m, 10_000)).toEqual(pin[m]);
      expect(priceFor(claude, [], 'claude-extra-8', 10_000)).toBeUndefined();
    } finally {
      mods.dispose();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe('switchCheck source', () => {
  const o = { busy: false, detached: false, hasSession: true, used: 37_000, target: 'm', label: 'Fable 5.1', estimate: 0.7, limits: { tokens: 200_000, usd: 0.5 } };
  const detail = (c: ReturnType<typeof switchCheck>) => (c && 'ask' in c ? c.ask.detail : '');
  it('words the estimate by where its price came from', () => {
    expect(detail(switchCheck({ ...o, source: 'table' }))).toContain("(an estimate from the provider's price table)");
    expect(detail(switchCheck({ ...o, source: 'catalog' }))).toContain('(an estimate from catalog prices, 1-hour cache write)');
  });
});

describe('pickerLimit', () => {
  it('defaults to 8 and falls back on an invalid value', () => {
    const store = openStore(':memory:');
    expect(readSetting(store, 'pickerLimit')).toBe(8);
    store.putSetting('pickerLimit', 3);
    expect(readSetting(store, 'pickerLimit')).toBe(3);
    store.putSetting('pickerLimit', 0);
    expect(readSetting(store, 'pickerLimit')).toBe(8);
    store.close();
  });
});

describe('jobs settings', () => {
  const ceiling = { pct: 50, min: 2, max: 16 };
  it('read the spec defaults when nothing is stored', () => {
    const store = openStore(':memory:');
    expect(readJobSettings(store)).toEqual({
      ceiling, cpuFree: { pct: 10, min: 1, max: 4 }, ramFree: { pct: 10, min: 1, max: 8 },
      limited: { pct: 10, min: 1, max: 2 }, limitApps: [], groups: {},
    });
    store.close();
  });
  it('a good value reads back', () => {
    const store = openStore(':memory:');
    store.putSetting('jobs.ceiling', { pct: 25, min: 1, max: 8 });
    store.putSetting('jobs.ramFree', { pct: 5, min: 0.5, max: 2.5 });
    store.putSetting('jobs.limitApps', ['game.exe', 'editor']);
    store.putSetting('jobs.groups', { heavy: 2, slow: 1 });
    const s = readJobSettings(store);
    expect(s.ceiling).toEqual({ pct: 25, min: 1, max: 8 });
    expect(s.ramFree).toEqual({ pct: 5, min: 0.5, max: 2.5 });
    expect(s.limitApps).toEqual(['game.exe', 'editor']);
    expect(s.groups).toEqual({ heavy: 2, slow: 1 });
    store.close();
  });
  it('each bad shape falls to the default', () => {
    const store = openStore(':memory:');
    const bad: [string, unknown][] = [
      ['jobs.cpuFree', { pct: 10, min: 5, max: 4 }],
      ['jobs.cpuFree', { pct: 101, min: 1, max: 4 }],
      ['jobs.cpuFree', { pct: -1, min: 1, max: 4 }],
      ['jobs.cpuFree', { pct: Number.NaN, min: 1, max: 4 }],
      ['jobs.cpuFree', { pct: 10, min: -1, max: 4 }],
      ['jobs.cpuFree', { pct: 10, min: 1 }],
      ['jobs.cpuFree', { pct: '10', min: 1, max: 4 }],
      ['jobs.cpuFree', { pct: 10, min: 1, max: 4, extra: 1 }],
      ['jobs.cpuFree', 'x'],
      ['jobs.ceiling', { pct: 50, min: 1.5, max: 16 }],
      ['jobs.ceiling', { pct: 50, min: 2, max: 16.5 }],
      ['jobs.ceiling', { pct: 50, min: 0, max: 16 }],
      ['jobs.limited', { pct: 10, min: 0, max: 2 }],
      ['jobs.limitApps', 'game.exe'],
      ['jobs.limitApps', ['game.exe', '']],
      ['jobs.limitApps', ['a\nb']],
      ['jobs.limitApps', ['x'.repeat(401)]],
      ['jobs.groups', { heavy: 0 }],
      ['jobs.groups', { heavy: 1.5 }],
      ['jobs.groups', { '': 1 }],
      ['jobs.groups', []],
    ];
    for (const [k, v] of bad) {
      store.putSetting(k, v);
      const d = SETTINGS[k as keyof typeof SETTINGS].default;
      expect(readJobSettings(store)[k.slice(5) as keyof ReturnType<typeof readJobSettings>], `${k} ${JSON.stringify(v)}`).toEqual(d);
      store.putSetting(k, d);
    }
    store.close();
  });
});

describe('fix and resume counts', () => {
  const keys = ['jobs.fixTries', 'jobs.redirects', 'autoResumes'] as const;
  const read = (store: ReturnType<typeof openStore>) => keys.map((k) => readSetting(store, k));
  it('read null, null, 3 when nothing is stored (null is no limit)', () => {
    const store = openStore(':memory:');
    expect(read(store)).toEqual([null, null, 3]);
    store.close();
  });
  it('0 and 10 read back', () => {
    const store = openStore(':memory:');
    for (const n of [0, 10]) {
      for (const k of keys) store.putSetting(k, n);
      expect(read(store)).toEqual([n, n, n]);
    }
    store.close();
  });
  it('each bad value reads as the default', () => {
    const store = openStore(':memory:');
    for (const v of [-1, 11, 1.5, '2', { pct: 1, min: 1, max: 1 }]) {
      for (const k of keys) store.putSetting(k, v);
      expect(read(store), JSON.stringify(v)).toEqual([null, null, 3]);
    }
    store.close();
  });
});

describe('the restore settings route', () => {
  usePack();
  afterEach(cleanup);
  it('an old engine.allowTools is not a setting any more: not served, and a PUT of it is refused; an unknown key gets the words', async () => {
    const w = await bootLoop([]);
    w.store.putSetting('engine.allowTools', ['Workflow']);
    const put = (key: string, value: unknown) => w.api('PUT', '/api/restore/settings', { body: { key, value } });
    expect((await w.api('GET', '/api/restore/settings')).json).not.toHaveProperty('engine.allowTools');
    expect((await put('engine.allowTools', ['Workflow'])).status).toBe(400);
    const bad = await put('nope', 1);
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).toContain('key must be a known setting.');
  });
});

describe('loader.pinned', () => {
  const ok = SETTINGS['loader.pinned'].valid;
  it('defaults to the two web tools and takes up to 20 ids of the form kind:name, each up to 200 characters', () => {
    expect(SETTINGS['loader.pinned'].default).toEqual(['tool:web_search', 'tool:web_fetch']);
    expect(ok(['mcp:mcp__ledger__balance', 'skill:invoice-tidy'])).toBe(true);
    expect(ok(Array.from({ length: 20 }, (_, i) => `skill:s${i}`))).toBe(true);
    expect(ok([`skill:${'x'.repeat(194)}`])).toBe(true);
  });
  it('refuses 21 ids, a bad id, a long id, a control character and a non-list', () => {
    expect(ok(Array.from({ length: 21 }, (_, i) => `skill:s${i}`))).toBe(false);
    for (const bad of ['', 'noColon', ':name', 'kind:', 'a b:c', `skill:${'x'.repeat(195)}`, 'skill:a\nb', 5]) expect(ok([bad])).toBe(false);
    expect(ok('skill:a')).toBe(false);
  });
  it('a stored bad value reads as the default', () => {
    const store = openStore(':memory:');
    store.putSetting('loader.pinned', ['skill:a']);
    expect(readSetting(store, 'loader.pinned')).toEqual(['skill:a']);
    store.putSetting('loader.pinned', ['nope']);
    expect(readSetting(store, 'loader.pinned')).toEqual(['tool:web_search', 'tool:web_fetch']);
    store.close();
  });
});

describe('memory file settings (W14)', () => {
  it('the budgets and the hard cap have their defaults, and a budget takes any whole number from 0', () => {
    expect([SETTINGS['memory.userTokens'].default, SETTINGS['memory.projectTokens'].default, SETTINGS['memory.hardCap'].default]).toEqual([2000, 3000, false]);
    expect(SETTINGS['memory.hardCap'].valid('no')).toBe(false);
    expect(SETTINGS['memory.userTokens'].valid(0)).toBe(true);
  });
});
