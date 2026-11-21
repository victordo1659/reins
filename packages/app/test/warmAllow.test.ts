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
import { RestoreSettingsView, toolsFrom } from '../src/RestoreSettings.js';

const focusOf = (id: string) => {
  seen.props.length = 0;
  renderToStaticMarkup(createElement(Composer, { id, cwd: '/w', busy: false, catalogue: [], takeRefill: (i: string) => i }));
  return seen.props.find((p) => p.id === 'chat-input')!.onFocus as () => void;
};
const tag = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'");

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

describe('Settings > Safety > tools to turn back on', () => {
  const view = (values: Record<string, unknown>, save = () => undefined) => renderToStaticMarkup(createElement(RestoreSettingsView, { values, home: '/h', save }));
  it('toolsFrom splits on commas and lines, trims, drops blanks', () => {
    expect(toolsFrom(' Workflow, CronList ,,\nTaskStop\r\n')).toEqual(['Workflow', 'CronList', 'TaskStop']);
    expect(toolsFrom('')).toEqual([]);
  });
  it('the row shows the stored names, its label and the words, without a count', () => {
    const raw = view({ 'engine.allowTools': ['Workflow', 'CronList'] });
    expect(raw).toContain('aria-label="Engine tools to turn back on"');
    expect(raw).toContain('value="Workflow, CronList"');
    expect(tag(raw)).toContain('Reins turns off engine tools it replaces (schedules, worktrees, its own agent list). Name one here to turn it back on.');
    expect(tag(raw)).not.toMatch(/\b14\b/);
  });
  it('no stored value shows an empty row', () => {
    expect(view({})).toContain('value=""');
  });
  it('leaving the row saves the array; an unchanged row saves nothing', () => {
    const save = vi.fn();
    seen.props.length = 0;
    view({ 'engine.allowTools': ['Workflow'] }, save);
    const onBlur = seen.props.find((p) => p['aria-label'] === 'Engine tools to turn back on')!.onBlur as (e: unknown) => void;
    onBlur({ target: { value: 'Workflow' } });
    expect(save).not.toHaveBeenCalled();
    onBlur({ target: { value: 'Workflow, CronList' } });
    expect(save).toHaveBeenCalledWith('engine.allowTools', ['Workflow', 'CronList']);
    onBlur({ target: { value: '' } });
    expect(save).toHaveBeenLastCalledWith('engine.allowTools', []);
  });
});
