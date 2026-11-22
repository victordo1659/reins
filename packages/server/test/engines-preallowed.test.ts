import { describe, expect, it } from 'vitest';
import { consentFrom, hostSend, preAllowed } from '../src/engines.js';
import { Registry } from '../src/mods/registry.js';
import type { Mods, ModSource } from '../src/mods/types.js';
import { ConsentNeeded } from '../src/send.js';

const ORIGIN = 'https://api.example.test';

/** Just enough of `Mods` for the consent code: one provider on a wire protocol, from the given source. */
const modsOf = (source: ModSource): Mods => {
  const registry = new Registry();
  registry.register('protocol-impl', 'wire', { conversation: 'reins' });
  const manifest = { reins: 1, id: 'p', kind: 'provider', version: '1', label: 'P', protocol: 'wire', baseUrl: `${ORIGIN}/v1`, auth: { style: 'bearer', keyEnv: ['P_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm' }] };
  registry.register('provider', 'p', { id: 'p', kind: 'provider', source, manifest });
  return { mods: [], registry, problems: [], dispose: () => {}, reload: async () => [], codeRan: () => undefined } as unknown as Mods;
};
const store = { hasConsent: () => false, grantConsent: () => {} };

describe('a bundled provider is allowed to send to its own host without a question', () => {
  it('preAllowed: bundled and the same origin only', () => {
    expect(preAllowed(modsOf('bundled'), 'p', ORIGIN)).toBe(true);
    expect(preAllowed(modsOf('bundled'), 'p', 'https://other.example.test')).toBe(false);
    expect(preAllowed(modsOf('bundled'), 'q', ORIGIN)).toBe(false);
    expect(preAllowed(modsOf('user'), 'p', ORIGIN)).toBe(false); // a user copy of a bundled mod still asks
  });

  it('the session asks nothing for a bundled provider and asks for a user one', () => {
    expect(consentFrom(modsOf('bundled'), store)('p')).toBeUndefined();
    expect(consentFrom(modsOf('user'), store)('p')).toMatchObject({ prompt: expect.stringContaining('example.test') });
  });

  it('send agrees with the session: a bundled provider gets past consent (and stops at the missing key), a user one is refused', async () => {
    const url = `${ORIGIN}/v1/chat/completions`;
    const run = (source: ModSource) => {
      const mods = modsOf(source);
      const m = (mods.registry.get('provider', 'p') as { manifest: never }).manifest;
      return hostSend(mods, { env: {}, home: process.cwd() }).send!(m, url, { method: 'POST', body: '{}' }).then(() => undefined, (e: Error) => e);
    };
    expect((await run('bundled'))?.message).toMatch(/No key for P/);
    expect(await run('user')).toBeInstanceOf(ConsentNeeded);
  });
});
