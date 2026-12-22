// W55 T3: a model the provider's mod does not list gets its window, longest answer and price from the model catalog.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCatalog, type CatalogModel } from '../src/catalog.js';
import { checkEnvFrom, makeEngineFrom, startMods } from '../src/engines.js';
import { withCatalog } from '../src/model-fill.js';
import type { LoadedMod, Mods, ProviderManifest } from '../src/mods/types.js';
import { Redactor, setKey } from '../src/secrets.js';
import { hostServer } from '../src/serve.js';
import { startFakeProvider } from './fake-provider.js';
import { tempHome } from './mods-harness.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

const home = () => { const h = tempHome(); cleanups.push(h.cleanup); return h; };

/** The shape of models.dev. */
const raw = (name: string, cost: Record<string, unknown>) => ({ name, tool_call: true, limit: { context: 1_000_000, output: 128_000 }, cost });
const DATA = {
  acme: { models: {
    'new-model': raw('New', { input: 4, output: 20, cache_read: 0.2, cache_write: 5 }),
    'listed': raw('Listed, catalog figures', { input: 99, output: 99 }),
    'tiered': raw('Tiered', { input: 1, output: 2, tiers: [{ input: 3, tier: { type: 'context', size: 200_000 } }] }),
  } },
  anthropic: { models: {
    'claude-opus-5-6': raw('Claude Opus 5.6', { input: 4, output: 20, cache_read: 0.2, cache_write: 5 }),
    'claude-sonnet-5-6': raw('Claude Sonnet 5.6', { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5 }),
  } },
};
const LISTED = { id: 'listed', context: 1000, maxOutput: 100, price: { input: 1, output: 2 } };
const MANIFEST: ProviderManifest = {
  reins: 1, id: 'p', kind: 'provider', version: '1', label: 'Fake', protocol: 'anthropic-messages', baseUrl: 'http://127.0.0.1:1',
  auth: { style: 'header', header: 'x-api-key', keyEnv: ['P_API_KEY'] }, catalog: 'acme', defaultModel: 'listed', models: [LISTED],
};

function catalogIn(dir: string): (key: string) => CatalogModel[] {
  const file = path.join(dir, 'models-dev-cache.json');
  fs.writeFileSync(file, JSON.stringify(DATA));
  const c = createCatalog({ file });
  return (k) => c.models(k);
}

/** One turn on `model` through the factory, with the catalog, against the fake server. */
async function turnOn(model: string) {
  const h = home();
  const fake = await startFakeProvider();
  cleanups.push(() => fake.close());
  h.writeMod('p', { ...MANIFEST, baseUrl: fake.url });
  setKey(h.home, 'p', 'sk-test-0123456789abcdef');
  const mods = await startMods({ dir: h.home, env: {} });
  cleanups.push(() => mods.dispose());
  const make = makeEngineFrom(mods, { env: {}, home: h.home }, () => true, undefined, catalogIn(h.home));
  fake.push({ text: 'ok', usage: { input_tokens: 1_000_000, output_tokens: 0 } });
  const s = await make({ provider: 'p', model, onApprove: async () => ({ behavior: 'allow' }), onLive: () => {} }).open({ cwd: h.home, policy: () => ({}) as never });
  cleanups.push(() => s.close());
  const res = await s.turn('hi');
  return { res, body: fake.requests.at(-1)!.body as { model: string; max_tokens: number } };
}

describe('withCatalog', () => {
  const list = () => catalogIn(home().home)('acme');

  it('adds a row for a model that only the catalog has', () => {
    const out = withCatalog(MANIFEST, 'new-model', list());
    expect(out.models).toEqual([LISTED, { id: 'new-model', label: 'New', context: 1_000_000, maxOutput: 128_000, price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } }]);
    expect(MANIFEST.models).toEqual([LISTED]);
  });

  it('gives the same object for a listed model (even when the catalog differs) and for a model in neither place', () => {
    const models = list();
    expect(withCatalog(MANIFEST, 'listed', models)).toBe(MANIFEST);
    expect(withCatalog(MANIFEST, 'nowhere', models)).toBe(MANIFEST);
  });

  it('leaves the price out for a tiered price and when the provider has its own default price', () => {
    const models = list();
    expect(withCatalog(MANIFEST, 'tiered', models).models.at(-1)).toEqual({ id: 'tiered', label: 'Tiered', context: 1_000_000, maxOutput: 128_000 });
    expect(withCatalog({ ...MANIFEST, price: { input: 1, output: 1 } }, 'new-model', models).models.at(-1)).not.toHaveProperty('price');
  });

  it('claude-sub gets the whole window and longest answer of the 5.6 models', async () => {
    const h = home();
    const mods: Mods = await startMods({ dir: h.home, env: {} });
    cleanups.push(() => mods.dispose());
    const sub = mods.registry.get<LoadedMod>('provider', 'claude-sub')!.manifest as ProviderManifest;
    const models = catalogIn(h.home)(sub.catalog!);
    for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
      expect(withCatalog(sub, id, models).models.at(-1), id).toMatchObject({ id, context: 1_000_000, maxOutput: 128_000 });
    }
  });
});

describe('the engine factory with the catalog', () => {
  it('a model only in the catalog gets a cost and its longest answer', async () => {
    const { res, body } = await turnOn('new-model');
    expect(res.cost).toBeCloseTo(4, 9);
    expect(body.max_tokens).toBe(128_000);
  });

  it('a tiered price gives an unknown cost, never 0, and the longest answer still holds', async () => {
    const { res, body } = await turnOn('tiered');
    expect(res.cost).toBeUndefined();
    expect(body.max_tokens).toBe(128_000);
  });

  it('guard: a model in neither place is still sent, with an unknown cost', async () => {
    const { res, body } = await turnOn('nowhere');
    expect(body.model).toBe('nowhere');
    expect(res.cost).toBeUndefined();
  });
});

describe('the run-start checks with the catalog', () => {
  it('a model only in the catalog is priced; a tiered one and an unknown one are not', async () => {
    const h = home();
    h.writeMod('p', MANIFEST);
    const mods = await startMods({ dir: h.home, env: {} });
    cleanups.push(() => mods.dispose());
    const facts = checkEnvFrom(mods, { env: {}, home: h.home }, catalogIn(h.home)).facts('p')!;
    expect(facts.model('new-model').priced).toBe(true);
    expect(facts.model('listed').priced).toBe(true);
    expect(facts.model('tiered').priced).toBe(false);
    expect(facts.model('nowhere').priced).toBe(false);
  });
});

describe('the server', () => {
  it('hands the engine factory the catalog it serves with', async () => {
    const h = home();
    const dir = path.join(h.home, '.reins');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'models-dev-cache.json'), JSON.stringify(DATA));
    const mods = await startMods({ dir, env: {} });
    cleanups.push(() => mods.dispose());
    let got: ((key: string) => CatalogModel[]) | undefined;
    const host = await hostServer({
      home: h.home, mods, env: {}, port: 0, redactor: new Redactor({ home: dir, env: {}, keyEnvNames: () => [] }),
      makeEngine: (_consent, models) => { got = models; return () => { throw new Error('not used'); }; },
      probe: async () => { throw new Error('not used'); }, out: () => {}, err: () => {},
    });
    cleanups.push(() => host.close());
    expect(got?.('acme').map((m) => m.id)).toContain('new-model');
  });
});
