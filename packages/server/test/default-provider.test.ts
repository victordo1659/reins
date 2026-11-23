// The default provider: the user's choice, else the manifest default, else the first. A missing key or login never moves it to another provider.
import { describe, expect, it } from 'vitest';
import { defaultProviderOf, type ProviderView } from '../src/engines.js';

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
