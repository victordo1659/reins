// The default provider: the user's choice, else the manifest default, else the first. A missing key or login never moves it to another provider.
import { describe, expect, it } from 'vitest';
import { defaultProviderOf, providerViews, startMods, type ProviderView } from '../src/engines.js';
import { tempHome } from './mods-harness.js';

const v = (id: string, def = false) => ({ id, ...(def ? { default: true } : {}) }) as unknown as ProviderView;
const views = [v('cli'), v('loop', true), v('api')];

describe('defaultProviderOf', () => {
  it('picks the manifest default, and the user choice always wins', () => {
    expect(defaultProviderOf(views, '')?.id).toBe('loop');
    expect(defaultProviderOf(views, 'api')?.id).toBe('api');
  });

  it('a choice that is not installed passes to the manifest default, then to the first', () => {
    expect(defaultProviderOf(views, 'claude-code')?.id).toBe('loop');
    expect(defaultProviderOf([v('cli'), v('api')], 'gone')?.id).toBe('cli');
    expect(defaultProviderOf([], '')).toBeUndefined();
  });

  it('takes no key check: the default stays the default whoever has a key (D4)', () => {
    // an old caller that still passes a third argument changes nothing
    expect((defaultProviderOf as (...a: unknown[]) => ProviderView | undefined)(views, '', () => false)?.id).toBe('loop');
  });
});

describe('with the shipped providers', () => {
  it('Claude stays the default with chatgpt-sub installed, and ChatGPT is chosen only by the user', async () => {
    const h = tempHome();
    const mods = await startMods({ dir: h.home, env: {} });
    try {
      const all = providerViews(mods);
      expect(all.map((x) => x.id)).toEqual(expect.arrayContaining(['claude-sub', 'chatgpt-sub']));
      expect(defaultProviderOf(all, '')?.id).toBe('claude-sub');
      expect(defaultProviderOf(all, 'chatgpt-sub')?.id).toBe('chatgpt-sub');
    } finally { mods.dispose(); h.cleanup(); }
  });
});
