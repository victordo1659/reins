// Milestone P, task 1: what the provider surfaces do, recorded from the shipped default (`claude-sub`).
// `REINS_RECORD_P=1 npx vitest run packages/server/test/p-pins.test.ts` writes golden-p/*.json; a normal run compares.
import { describe, it, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { golden as compare } from '../../core/test/golden-3a/stable.js';
import { createCatalog } from '../src/catalog.js';
import { providerViews, startMods } from '../src/engines.js';
import { priceFor } from '../src/settings.js';
import { askedQuestion, bootLoop, cleanup, tmpDir } from './http-helpers.js';

const golden = (name: string, value: unknown) => compare(`${name}.json`, value, 'REINS_RECORD_P', path.join(__dirname, 'golden-p'));
const SUB = 'claude-sub'; // the shipped default: pinning the test provider would only pin the test setup

afterEach(cleanup);

describe('P pins: the provider surfaces', () => {
  const catalogFile = () => {
    const file = path.join(tmpDir(), 'cache.json');
    const m = (name: string, date: string, context: number, extra: object = {}) => ({ name, release_date: date, tool_call: true, limit: { context }, ...extra });
    const cost = { cost: { input: 3, output: 15, tiers: [{ tier: { type: 'context', size: 5000 }, input: 7 }] } };
    fs.writeFileSync(file, JSON.stringify({ anthropic: { models: {
      'claude-opus-5-5': m('Claude Opus 5.5', '2026-06-01', 200_000),
      'claude-fable-5-1': m('Claude Fable 5.1', '2026-09-01', 1_000_000),
      'claude-extra-9': m('Extra 9', '2026-10-01', 500_000, cost),
      'claude-extra-8': m('Extra 8', '2026-08-01', 400_000),
      'claude-dated-20250101': m('Dated', '2025-01-01', 100_000),
      'claude-notool': { name: 'No tools', release_date: '2026-10-02', tool_call: false, limit: { context: 1 } },
    } } }));
    return file;
  };

  it('state: claude-sub in /api/state, describeModel and the price at 10,000 tokens, describeEffort per level', async () => {
    const file = catalogFile();
    const w = await bootLoop([], { catalog: createCatalog({ file }) });
    const sub = (await w.api('GET', '/api/state')).json.providers.find((p: { id: string }) => p.id === SUB);
    const providers = [sub];

    // describeModel is the server's own closure: read it through the switch question a settings call raises.
    w.store.putSetting('switchApprovalUsd', 0);
    const ids = [...sub.models.map((x: { id: string }) => x.id), 'made-up'];
    const describeModel = [];
    for (const model of ids) {
      const id = await w.session({ engine: SUB, model: '' });
      w.store.updateSession(id, { engineSessionId: 'seeded' });
      w.store.appendLog(id, { type: 'engine', data: { type: 'usage', model: 'm', used: 10_000, window: 1_000_000 } });
      const r = await w.post(id, 'settings', { model });
      if (r.status !== 200) { describeModel.push({ model, status: r.status, error: r.json.error }); continue; }
      const q = await askedQuestion(w.store, id, 'switch');
      describeModel.push({ model, status: r.status, prompt: q.prompt, detail: q.detail });
    }

    const describeEffort = [];
    for (const effort of [...sub.efforts.map((x: { id: string }) => x.id), 'bogus']) {
      const id = await w.session({ engine: SUB, effort: 'x' });
      const r = await w.post(id, 'settings', { effort });
      describeEffort.push({ effort, status: r.status, ...(r.status === 200 ? { note: (w.rows(id, 'note').at(-1)!.data as { text: string }).text } : { error: r.json.error }) });
    }

    const provider = providerViews(await startMods({ dir: tmpDir(), env: {} })).find((p) => p.id === SUB)!;
    const catalog = createCatalog({ file }).models('anthropic');
    const prices = Object.fromEntries([...provider.models.map((x) => x.id), 'claude-extra-9', 'claude-extra-8'].map((m) => [m, priceFor(provider, catalog, m, 10_000) ?? null]));
    golden('state', { providers, describeModel, describeEffort, prices });
  });

  it('session: the defaults POST /api/sessions answers, and the 400 for another engine', async () => {
    const w = await bootLoop();
    w.store.putSetting('defaultProvider', ''); // none chosen: the shipped default shows through (D4)
    const scrub = (j: Record<string, unknown>) => ({ ...j, id: typeof j.id, cwd: j.cwd === w.cwd ? '<CWD>' : j.cwd, createdAt: typeof j.createdAt, updatedAt: typeof j.updatedAt });
    const plain = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: SUB } });
    const named = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: SUB, model: 'claude-opus-5-5', effort: 'max', title: 'T' } });
    const other = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: 'openai' } });
    const none = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd } });
    golden('session', {
      plain: { status: plain.status, body: scrub(plain.json) },
      named: { status: named.status, body: scrub(named.json) },
      otherEngine: { status: other.status, body: other.json },
      noEngine: { status: none.status, body: none.status === 200 ? scrub(none.json) : none.json },
    });
  });
});
