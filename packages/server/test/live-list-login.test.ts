// W21 T3: a provider with a login (the bundled ChatGPT one) gets its live model list only when it is the default or a session uses it,
// so a user with a Codex login file who never picked ChatGPT never has that token sent, or refreshed, by Reins. A keyed provider is asked as before.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEngineFrom, probeFrom, startMods } from '../src/engines.js';
import type { LoadedMod, ProviderManifest } from '../src/mods/types.js';
import { setKey } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { until } from './helpers.js';
import { cleanup, idleMachine, request, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const SUB = 'chatgpt-sub';
const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

async function boot(o: { other?: boolean } = {}) {
  const home = tmpDir();
  const cwd = tmpDir();
  const codexHome = tmpDir();
  fs.writeFileSync(path.join(codexHome, 'auth.json'), JSON.stringify({ tokens: { access_token: jwt({ exp: Math.floor(Date.now() / 1000) + 3600 }), refresh_token: 'rt-codex-0001' } }));
  const fake = await startFakeProvider();
  if (o.other) {
    const dir = path.join(home, 'mods', 'other');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify({
      reins: 1, id: 'other', kind: 'provider', version: '1', label: 'Other', protocol: 'openai-chat', baseUrl: fake.url, modelsUrl: `${fake.url}/v1/models`,
      auth: { style: 'bearer', keyEnv: ['OTHER_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm', context: 200_000, maxOutput: 8_000, price: { input: 1, output: 2 } }],
    }));
    setKey(home, 'other', 'sk-test-0123456789abcdef');
  }
  const env = { ...process.env, CLAUDE_CONFIG_DIR: tmpDir(), CLAUDE_CODE_OAUTH_TOKEN: '', CODEX_HOME: codexHome };
  const mods = await startMods({ dir: home, env });
  const manifest = mods.registry.get<LoadedMod>('provider', SUB)!.manifest as ProviderManifest;
  manifest.baseUrl = fake.url;
  manifest.modelsUrl = `${fake.url}/codex/models`;
  const store = openStore(':memory:');
  const host = { env, home };
  if (o.other) store.grantConsent('other', new URL(fake.url).origin);
  const srv = await startServer({
    store, dir: home, mods, env, machine: idleMachine,
    probe: (provider) => probeFrom(mods, provider, host),
    makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
  });
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
  const closers = [() => srv.close(), () => mods.dispose(), () => store.close(), () => fake.close()];
  return { cwd, api, fake, close: async () => { for (const c of closers) await c(); } };
}

describe('live model lists and a login the user never chose', () => {
  it('no ChatGPT session: /api/state asks for no ChatGPT list, so the Codex token is never sent', async () => {
    const w = await boot();
    try {
      for (let i = 0; i < 3; i++) await w.api('GET', '/api/state');
      await new Promise((r) => setTimeout(r, 150));
      expect(w.fake.listRequests()).toHaveLength(0);
      expect(w.fake.requests.filter((r) => r.headers.authorization)).toHaveLength(0);
    } finally { await w.close(); }
  });

  it('with a ChatGPT session the list is asked for', async () => {
    const w = await boot();
    try {
      expect((await w.api('POST', '/api/sessions', { cwd: w.cwd, engine: SUB })).status).toBe(200);
      await w.api('GET', '/api/state');
      await until(() => w.fake.listRequests().length > 0);
      expect(w.fake.listRequests()[0]!.path).toMatch(/\/codex\/models$/);
    } finally { await w.close(); }
  });

  it('a keyed (API) provider is still asked with no session', async () => {
    const w = await boot({ other: true });
    try {
      await w.api('GET', '/api/state');
      await until(() => w.fake.listRequests().some((r) => r.path.endsWith('/v1/models')));
      expect(w.fake.listRequests().every((r) => !r.path.endsWith('/codex/models'))).toBe(true);
    } finally { await w.close(); }
  });
});
