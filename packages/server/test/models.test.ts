import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CatalogModel } from '../src/catalog.js';
import { providerViews, startMods } from '../src/engines.js';
import { modelIdsFrom } from '../src/loop/wire-util.js';
import { listModels } from '../src/models.js';

describe('listModels', () => {
  const provider = { models: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] };
  const cm = (id: string, over: Partial<CatalogModel> = {}): CatalogModel => ({ id, label: `Cat ${id}`, toolCall: true, released: '2026-01-01', ...over });
  const catalog = [
    cm('x', { released: '2026-02-01' }), cm('a', { context: 1000 }), cm('y', { released: '2026-03-01' }),
    cm('z-20260101'), cm('t', { toolCall: false }), cm('u', { toolCall: undefined }),
  ];
  it('with no catalog data it is the curated list as it is', () => {
    expect(listModels(provider, [], 8)).toEqual([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]);
  });
  it('curated first in file order (its label wins), then extras newest first; dated ids and non tool-call models are dropped', () => {
    expect(listModels(provider, catalog, 8)).toEqual([
      { id: 'a', label: 'A', window: 1000, released: '2026-01-01' }, { id: 'b', label: 'B' }, { id: 'y', label: 'Cat y', released: '2026-03-01' }, { id: 'x', label: 'Cat x', released: '2026-02-01' },
    ]);
  });
  it('the limit counts the curated models too, and never cuts them', () => {
    expect(listModels(provider, catalog, 3).map((m) => m.id)).toEqual(['a', 'b', 'y']);
    expect(listModels(provider, catalog, 1).map((m) => m.id)).toEqual(['a', 'b']);
  });
  it('a price comes from the provider table (input only), with the hint of the manifest model', () => {
    const list = listModels({ models: [{ id: 'a', label: 'A', hint: 'fast' }], prices: { a: { input: 0.1 } } }, [], 8);
    expect(list).toEqual([{ id: 'a', label: 'A', price: { input: 0.1 }, hint: 'fast' }]);
  });
  it('with no table price the catalog gives the input and output price and the release date', () => {
    const list = listModels(provider, [cm('a', { price: { input: 3, output: 15 }, released: '2026-05-01' })], 8);
    expect(list[0]).toEqual({ id: 'a', label: 'A', price: { input: 3, output: 15 }, released: '2026-05-01' });
  });
  it('no price, release date or hint anywhere: the keys are not there at all', () => {
    const [m] = listModels({ models: [{ id: 'a', label: 'A' }] }, [], 8);
    expect('price' in m!).toBe(false);
    expect('released' in m!).toBe(false);
    expect('hint' in m!).toBe(false);
  });
  it('a model the provider lists itself is never cut by the limit, comes in its order, and reads as a name', () => {
    const live = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-haiku-4-5-20251001', 'claude-opus-5-5'];
    expect(listModels({ models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }] }, [], 1, live)).toEqual([
      { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-opus-5-6', label: 'Opus 5.6' }, { id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5' },
    ]);
  });
  it('a dated copy of a listed id and a model without tool calls are left out', () => {
    expect(listModels(provider, [cm('t', { toolCall: false })], 8, ['a-20260101', 't', 'n']).map((m) => m.id)).toEqual(['a', 'b', 'n']);
  });
  it('two models with one name: the second shows its id', () => {
    const labels = listModels({ models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'x1', label: 'Opus 5.6' }] }, [], 8, ['claude-opus-5-6']).map((m) => m.label);
    expect(labels).toEqual(['Opus 5.5', 'Opus 5.6', 'Opus 5.6 (claude-opus-5-6)']);
  });
  it('a hint holding a direction-changing character is shown with the escape', () => {
    const [m] = listModels({ models: [{ id: 'a', label: 'A', hint: 'fast\u202e' }] }, [], 8);
    expect(m!.hint).toBe('fast<U+202E>');
  });
});

describe('modelIdsFrom', () => {
  it('puts the newest first by the list\'s own dates, the rest by name', () => {
    expect(modelIdsFrom([{ id: 'old', created_at: '2025-01-01T00:00:00Z' }, 'z', { id: 'new', created_at: '2026-12-01T00:00:00Z' }, { slug: 'b' }, { id: 'mid', created: 1770000000 }, { id: 'new' }, 7]))
      .toEqual(['new', 'mid', 'old', 'b', 'z']);
  });
});

describe('the bundled Claude effort levels', () => {
  it('carry their plain hints through the provider view', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-models-'));
    const mods = await startMods({ dir: home, env: {} });
    try {
      const claude = providerViews(mods).find((p) => p.id === 'claude-sub')!;
      expect(claude.efforts.map((e) => e.hint)).toEqual([
        'Thinks less: faster and cheaper', 'The usual balance', 'Thinks more on hard steps',
        'Thinks the most: slowest and dearest', 'Thinks the most: slowest and dearest',
      ]);
    } finally {
      mods.dispose();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
