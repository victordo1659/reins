// What the server stores and says when a setting cannot be taken, and what an edit of a provider keeps.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { editBody, manifestToForm } from '../../app/src/providerForm.js';
import { callCost, priceOf } from '../src/loop/cost.js';
import { FAKE_PROVIDER } from './helpers.js';
import { bootLoop, cleanup } from './http-helpers.js';

afterEach(cleanup);
const URL_ = '/api/restore/settings';

describe('start.atLogin follows the login item', () => {
  const login = (platform: string, status: number) => ({ platform, fs: { mkdir() {}, write() {}, rm() {} }, run: () => ({ status, ...(status ? { error: 'Access is denied' } : {}) }) });
  it('refused by the system: the words come back and nothing is stored', async () => {
    const w = await bootLoop([], { login: login('win32', 1) });
    const r = await w.api('PUT', URL_, { body: { key: 'start.atLogin', value: true } });
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('Reins could not set the login item: Access is denied');
    expect((await w.api('GET', URL_)).json['start.atLogin']).toBe(false);
  });
  it('a system with no login item: on is refused, off can still be saved', async () => {
    const w = await bootLoop([], { login: login('linux', 0) });
    expect((await w.api('PUT', URL_, { body: { key: 'start.atLogin', value: true } })).status).toBe(409);
    w.store.putSetting('start.atLogin', true);   // stored by an older Reins
    expect((await w.api('PUT', URL_, { body: { key: 'start.atLogin', value: false } })).status).toBe(200);
    expect(w.store.getSetting('start.atLogin')).toBe(false);
  });
});

describe('a list setting with a bad line', () => {
  it('names the bad lines and stores nothing', async () => {
    const w = await bootLoop();
    const put = (value: unknown) => w.api('PUT', URL_, { body: { key: 'loader.pinned', value } });
    const one = await put(['skill:one', 'three', 'skill:two']);
    expect(one.status).toBe(400);
    expect(one.json.error).toBe('loader.pinned does not take "three". Nothing was saved.');
    expect((await put(['a', 'skill:b', 'c d', 'e', 'f'])).json.error).toBe('loader.pinned does not take "a", "c d", "e" and 1 more. Nothing was saved.');
    expect((await put(['x'.repeat(300)])).json.error.length).toBeLessThan(140);
    // every line is good but there are too many, and a value that is no list
    expect((await put(Array.from({ length: 21 }, (_, i) => `skill:${i}`))).json.error).toBe('loader.pinned does not take that value.');
    expect((await put('skill:one')).json.error).toBe('loader.pinned does not take that value.');
    expect((await w.api('GET', URL_)).json['loader.pinned']).toEqual([]);
  });
});

describe('a provider renamed in the form', () => {
  it('keeps the price of cached tokens', async () => {
    const w = await bootLoop();
    const file = path.join(w.dir, 'mods', FAKE_PROVIDER, 'mod.json');
    const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    const price = { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25 };
    expect((await w.api('PUT', `/api/mods/${FAKE_PROVIDER}`, { body: { price, models: [{ id: 'fake-model', context: 200_000 }] } })).status).toBe(200);
    const before = read();
    const r = await w.api('PUT', `/api/mods/${FAKE_PROVIDER}`, { body: editBody({ ...manifestToForm(before), label: 'Renamed' }, before).body });
    expect(r.status, r.text).toBe(200);
    expect(read().label).toBe('Renamed');
    expect(callCost(priceOf(read(), 'fake-model')!, { input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0, reasoning: 0 })).toBe(0.1);
  });
});
