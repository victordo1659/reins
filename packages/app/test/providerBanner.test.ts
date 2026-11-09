import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderBanner } from '../src/ProviderBanner.js';

const providers = [
  { id: 'first', ready: false, words: 'first is broken' },
  { id: 'second', ready: true, words: 'ready' },
  { id: 'third', ready: false, words: 'third needs a login' },
];
const html = (engine: string | undefined) => renderToStaticMarkup(createElement(ProviderBanner, { providers, engine }));

describe('the provider banner', () => {
  it('shows the words of the selected session\'s provider, not of the first one', () => {
    expect(html('third')).toContain('third needs a login');
    expect(html('third')).not.toContain('first is broken');
  });
  it('is an item of the status bar, not a banner above the app', () => {
    expect(html('third')).toContain('class="it bad"');
    expect(html('third')).toContain('role="alert"');
    expect(html('third')).not.toContain('banner');
  });
  it('is empty for a ready provider even when another one has a problem', () => {
    expect(html('second')).toBe('');
  });
  it('is empty with no session selected, or one the server did not list', () => {
    expect(html(undefined)).toBe('');
    expect(html('unknown')).toBe('');
  });
});
