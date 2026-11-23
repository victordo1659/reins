// One source of truth: /api/state says which provider new chats use and whether each provider is ready; the app only shows it.
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineProbe } from '@reins/core';
import { readinessOf } from '../src/engines.js';
import { boot, cleanup, PROBE } from './http-helpers.js';

afterEach(cleanup);

type Served = { defaultProvider: string; providers: Array<{ id: string; ready: boolean; words: string }> };
const served = async (w: Awaited<ReturnType<typeof boot>>) => (await w.api('GET', '/api/state')).json as Served;
const MISSING: EngineProbe = { ...PROBE, installed: false, loggedIn: false, problems: ['The program is not installed.'] };

describe('/api/state serves the default provider and each provider\'s readiness', () => {
  it('a working probe: with no login for Reins\' own loop, the default is the provider that works (the CLI path), named and ready', async () => {
    const w = await boot();
    const s = await served(w);
    expect(s.defaultProvider).toBe('claude-code');
    expect(s.providers.find((p) => p.id === 'claude-code')).toMatchObject({ ready: true, words: 'ready' });
  });

  it('a probe that says the program is missing: not ready, with the probe words', async () => {
    const w = await boot([], { probe: async () => MISSING });
    const s = await served(w);
    expect(s.providers.find((p) => p.id === 'claude-code')).toMatchObject({ ready: false, words: 'The program is not installed.' });
  });

  it('PUT /api/providers/default changes the served default', async () => {
    const w = await boot();
    expect((await w.api('PUT', '/api/providers/default', { body: { id: 'claude-code' } })).status).toBe(200);
    expect((await served(w)).defaultProvider).toBe('claude-code');
  });
});

describe('readinessOf', () => {
  it('a missing key says so first, with the variable names, whatever the probe says', () => {
    expect(readinessOf(PROBE, { key: 'missing', keyEnv: ['A_API_KEY', 'B_API_KEY'], label: 'Ab' })).toEqual({ ready: false, words: 'Ab has no key. Set A_API_KEY or B_API_KEY, or add a key in Settings > Providers.' });
    expect(readinessOf(PROBE, { key: 'missing', keyEnv: [], label: 'Ab' })).toEqual({ ready: false, words: 'Ab has no key. Add a key in Settings > Providers.' });
    // a provider with a login of its own says "log in", not "paste a key"
    expect(readinessOf(PROBE, { key: 'missing', keyEnv: ['A_API_KEY'], label: 'Ab', login: true })).toEqual({ ready: false, words: 'Not logged in to Ab. Log in: Settings > Providers, or reins login.' });
  });
  it('not installed or not logged in: the probe words, or a plain fallback', () => {
    expect(readinessOf(MISSING, { key: 'none', keyEnv: [], label: 'Ab' })).toEqual({ ready: false, words: 'The program is not installed.' });
    expect(readinessOf({ ...PROBE, loggedIn: false }, undefined)).toEqual({ ready: false, words: 'The engine is not ready.' });
  });
  it('a key found now outranks an old probe that said "not logged in" (a login made since)', () => {
    expect(readinessOf({ ...PROBE, loggedIn: false }, { key: 'set', keyEnv: [], label: 'Ab' })).toEqual({ ready: true, words: 'ready' });
    expect(readinessOf({ ...MISSING, loggedIn: false }, { key: 'set', keyEnv: [], label: 'Ab' })).toEqual({ ready: false, words: 'The program is not installed.' });
  });
  it('a working probe, a key set or none needed, or no probe yet: ready', () => {
    expect(readinessOf(PROBE, { key: 'set', keyEnv: [], label: 'Ab' })).toEqual({ ready: true, words: 'ready' });
    expect(readinessOf(PROBE, { key: 'none', keyEnv: [], label: 'Ab' })).toEqual({ ready: true, words: 'ready' });
    expect(readinessOf(undefined, undefined)).toEqual({ ready: true, words: 'ready' });
  });
});
