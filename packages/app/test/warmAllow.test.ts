import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ post: vi.fn((..._a: unknown[]) => Promise.resolve({})) }));
vi.mock('../src/api.js', () => ({ get: vi.fn(), post: api.post, put: vi.fn(), sendCard: vi.fn(), ApiError: class extends Error {} }));

// Records the props of every element the Composer builds, so its textarea's focus handler can be called.
const { seen, wrap } = vi.hoisted(() => {
  const seen = { props: [] as Record<string, any>[] };
  const wrap = (f: (...a: any[]) => unknown) => (type: unknown, props: Record<string, any>, ...rest: unknown[]) => {
    if (type === 'textarea' || type === 'input') seen.props.push(props);
    return f(type, props, ...rest);
  };
  return { seen, wrap };
});
vi.mock('react/jsx-runtime', async (orig) => {
  const real = await orig<typeof import('react/jsx-runtime')>();
  return { ...real, jsx: wrap(real.jsx), jsxs: wrap(real.jsxs) };
});
vi.mock('react/jsx-dev-runtime', async (orig) => {
  const real = await orig<typeof import('react/jsx-dev-runtime')>();
  return { ...real, jsxDEV: wrap(real.jsxDEV) };
});

import { Composer, warmChat } from '../src/Composer.js';
import { RestoreSettingsView } from '../src/RestoreSettings.js';

const focusOf = (id: string) => {
  seen.props.length = 0;
  renderToStaticMarkup(createElement(Composer, { id, cwd: '/w', busy: false, catalogue: [], takeRefill: (i: string) => i }));
  return seen.props.find((p) => p.id === 'chat-input')!.onFocus as () => void;
};

beforeEach(() => api.post.mockClear());

describe('Composer warm', () => {
  it('a focus posts warm for its chat, once per focus; a later focus posts again', () => {
    const focus = focusOf('s1');
    expect(api.post).not.toHaveBeenCalled(); // opening the page alone posts nothing
    focus();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0]![0]).toBe('/api/sessions/s1/warm');
    focus();
    expect(api.post).toHaveBeenCalledTimes(2);
  });
  it('a failed post shows nothing and throws nothing', async () => {
    api.post.mockRejectedValueOnce(new Error('boom'));
    const focus = focusOf('s2');
    expect(() => focus()).not.toThrow();
    api.post.mockRejectedValueOnce(new Error('boom'));
    await expect(warmChat('s2')).resolves.toBeUndefined();
    expect(renderToStaticMarkup(createElement(Composer, { id: 's2', cwd: '/w', busy: false, catalogue: [], takeRefill: (i: string) => i }))).not.toContain('boom');
  });
});

describe('Settings > Safety', () => {
  it('has no engine tools field', () => {
    const raw = renderToStaticMarkup(createElement(RestoreSettingsView, { values: {}, home: '/h', save: () => undefined }));
    expect(raw).not.toContain('Engine tools to turn back on');
  });
});
