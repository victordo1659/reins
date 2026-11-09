import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CatalogModel } from '../src/catalog.js';
import { providerViews, startMods } from '../src/engines.js';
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
  it('a hint holding a direction-changing character is shown with the escape', () => {
    const [m] = listModels({ models: [{ id: 'a', label: 'A', hint: 'fast\u202e' }] }, [], 8);
    expect(m!.hint).toBe('fast<U+202E>');
  });
});

describe('the bundled Claude effort levels', () => {
  it('carry their plain hints through the provider view', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-models-'));
    const mods = await startMods({ dir: home, env: {} });
    try {
      const claude = providerViews(mods).find((p) => p.id === 'claude-code')!;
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
