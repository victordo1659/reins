// W34 O3b (spec D8): a new chat with no engine and no model opens on the orchestrator role; a model or an engine in the body is a pin; an empty map is today.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootLoop, cleanup } from './http-helpers.js';

vi.setConfig({ testTimeout: 30_000 });
afterEach(cleanup);

const MODELS = ['fake-model', 'fake-big'];
const map = { orchestrator: { provider: 'fake', model: 'fake-big', effort: 'high' } };
const modelOf = (w: Awaited<ReturnType<typeof bootLoop>>, id: string) => w.store.getSession(id)!;

describe('create on the orchestrator role', () => {
  it('no engine and no model opens on the orchestrator model and effort', async () => {
    const w = await bootLoop([], { models: MODELS });
    w.store.putSetting('roles.map', map);
    const r = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd } });
    expect(r.status).toBe(200);
    expect(modelOf(w, r.json.id)).toMatchObject({ engine: 'fake', model: 'fake-big', effort: 'high' });
  });

  it('a model in the body is a pin, and so is an engine', async () => {
    const w = await bootLoop([], { models: MODELS });
    w.store.putSetting('roles.map', map);
    const a = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, model: 'fake-model' } });
    expect(modelOf(w, a.json.id).model).toBe('fake-model');
    const b = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd, engine: 'fake' } });
    expect(modelOf(w, b.json.id).model).toBe('fake-model');
  });

  it('an empty map is today', async () => {
    const w = await bootLoop([], { models: MODELS });
    const r = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd } });
    expect(modelOf(w, r.json.id)).toMatchObject({ engine: 'fake', model: 'fake-model' });
  });

  it('a role whose model is resting opens on the default, not on the role', async () => {
    const w = await bootLoop([], { models: MODELS });
    w.store.putSetting('roles.map', { orchestrator: { provider: 'fake', model: 'fake-big' } });
    const { sharedFallback } = await import('../src/fallback.js');
    sharedFallback.pick({ provider: 'fake', model: 'fake-big' }, 'limit', 60_000, true, [], () => false);
    const r = await w.api('POST', '/api/sessions', { body: { cwd: w.cwd } });
    expect(modelOf(w, r.json.id).model).toBe('fake-model');
  });
});
