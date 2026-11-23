// The default provider: the user's choice, else the manifest default with its key, else the first with a key, else the default, else the first.
import { describe, expect, it } from 'vitest';
import { defaultProviderOf, type ProviderView } from '../src/engines.js';

const v = (id: string, def = false) => ({ id, ...(def ? { default: true } : {}) }) as unknown as ProviderView;
const views = [v('cli'), v('loop', true), v('api')];

describe('defaultProviderOf', () => {
  it('picks the default when it has its key, passes over it when not, and the user choice always wins', () => {
    expect(defaultProviderOf(views, '', () => true)?.id).toBe('loop');
    expect(defaultProviderOf(views, '', (id) => id !== 'loop')?.id).toBe('cli');
    expect(defaultProviderOf(views, 'api', () => false)?.id).toBe('api');
    expect(defaultProviderOf(views, '', () => false)?.id).toBe('loop');
    expect(defaultProviderOf(views, '')?.id).toBe('loop');
  });
});
