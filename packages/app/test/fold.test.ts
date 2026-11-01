import { describe, expect, it } from 'vitest';
import type { Step } from '@reins/core';
import { foldCount, isFolded, liveInside, settingTags } from '../src/fold.js';
import type { KindView } from '../src/canvasKinds.js';

const step = (id: string, over: Partial<Step> = {}) => ({ id, kind: 'k', attrs: {}, cards: [], links: [], ...over }) as Step;

describe('isFolded', () => {
  it('folds only in Compact, and only until the user opens it', () => {
    expect(isFolded('a', 'compact', new Set())).toBe(true);
    expect(isFolded('a', 'compact', new Set(['a']))).toBe(false);
    expect(isFolded('a', 'compact', new Set(['b']))).toBe(true);
    expect(isFolded('a', undefined, new Set())).toBe(false);
    expect(isFolded('a', 'full', new Set())).toBe(false);
  });
});

describe('foldCount', () => {
  it('counts the steps of a loop and says branches for an if', () => {
    expect(foldCount(step('a', { kids: [step('b'), step('c')] }), 'kids')).toBe('2 steps');
    expect(foldCount(step('a', { kids: [step('b')] }), 'kids')).toBe('1 step');
    expect(foldCount(step('a'), 'kids')).toBe('0 steps');
    expect(foldCount(step('a', { kids: [step('b')], else: [] }), 'kids+else')).toBe('2 branches');
  });
});

describe('liveInside', () => {
  it('finds a live step at any depth, in either branch', () => {
    const tree = step('a', { kids: [step('b', { kids: [step('c')] })], else: [step('d')] });
    expect(liveInside(tree, (id) => id === 'c')).toBe(true);
    expect(liveInside(tree, (id) => id === 'd')).toBe(true);
    expect(liveInside(tree, (id) => id === 'a')).toBe(false);
    expect(liveInside(tree, () => false)).toBe(false);
  });
});

describe('settingTags', () => {
  const view = {
    kind: 'k', order: 0, colour: 'soft',
    fields: [
      { key: 'title', label: 'Title', input: 'text' }, { key: 'prompt', label: 'Prompt', input: 'textarea' },
      { key: 'model', label: 'Model', input: 'model' }, { key: 'cmd', label: 'Command', input: 'mono' }, { key: 'max', label: 'Max', input: 'number' },
    ],
    line: ['do', { field: 'title' }, { field: 'cmd' }],
  } as KindView;
  it('lists the fields that have a value and are not already on the line', () => {
    expect(settingTags(step('a', { title: 't', prompt: 'p', attrs: { model: 'm1', cmd: 'ls', max: '4' } }), view)).toEqual(['Model: m1', 'Max: 4']);
  });
  it('is empty when nothing is set', () => {
    expect(settingTags(step('a', { title: 't' }), view)).toEqual([]);
  });
});
