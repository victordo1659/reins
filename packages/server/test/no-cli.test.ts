// W18 T10: the CLI path is gone. A protocol is a wire; an old CLI provider id is retired; one provider has one conversation kind.
import { describe, expect, it } from 'vitest';
import { checkEnvFrom, makeEngineFrom, providerGeneration, providerOrigin } from '../src/engines.js';
import { Registry } from '../src/mods/registry.js';
import { retiredProviders } from '../src/mods/retired.js';
import type { Mods } from '../src/mods/types.js';
import { providerStatus } from '../src/run-checks.js';

/** Just enough of `Mods`: one provider on the protocol `proto`, which is registered as given (a third-party mod written for another kind has no `wire`). */
const modsOf = (impl: object): Mods => {
  const registry = new Registry();
  registry.register('protocol-impl', 'proto', impl);
  const manifest = { reins: 1, id: 'p', kind: 'provider', version: '1', label: 'P', protocol: 'proto', baseUrl: 'https://api.example.test/v1', auth: { style: 'bearer', keyEnv: ['P_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm' }] };
  registry.register('provider', 'p', { id: 'p', kind: 'provider', source: 'user', manifest });
  return { mods: [], registry, problems: [], dispose: () => {}, reload: async () => [], codeRan: () => undefined } as unknown as Mods;
};

describe('a protocol is a wire', () => {
  it('a protocol with no wire (written for another kind of engine) reads as not installed, and nothing is built for it', () => {
    const mods = modsOf({ id: 'proto', conversation: 'own', engine: () => ({}) });
    expect(checkEnvFrom(mods, { env: {}, home: process.cwd() }).installed('p')).toBe(false);
    expect(providerGeneration(mods, 'p')).toBeUndefined();
    expect(providerOrigin(mods, 'p')).toBeUndefined();
    expect(() => makeEngineFrom(mods, { env: {}, home: process.cwd() })({ provider: 'p', onApprove: async () => ({ behavior: 'deny' }), onLive: () => {} })).toThrow('The provider "p" is not installed.');
  });

  it('a protocol with a wire is installed, has a generation and an origin', () => {
    const mods = modsOf({ id: 'proto', wire: {} });
    expect(checkEnvFrom(mods, { env: {}, home: process.cwd() }).installed('p')).toBe(true);
    expect(providerGeneration(mods, 'p')).toMatch(/^[0-9a-f]{64}$/);
    expect(providerOrigin(mods, 'p')).toBe('https://api.example.test');
  });
});

describe('the retired CLI provider ids', () => {
  it('claude and claude-code are retired, so a session on either is gone (read-only), not missing', () => {
    expect(retiredProviders).toEqual(['claude', 'claude-code']);
    for (const id of ['claude', 'claude-code']) {
      expect(providerStatus(id, () => false)).toEqual({ status: 'gone', words: `This session uses ${id}, which no longer exists. Start a new session.` });
    }
    expect(providerStatus('zz', () => false)).toMatchObject({ status: 'missing' });
    expect(providerStatus('claude-sub', () => true)).toEqual({ status: 'ok' });
  });
});
