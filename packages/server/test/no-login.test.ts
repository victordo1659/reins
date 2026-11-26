// W18 T3, W21 T3: each bundled login provider (its own login, its own loop) against the fake server of its wire. No login, a login that ended, an expired sub
// (the API answers 401) and a refusal (403) each give one plain line in the chat with the provider to log in to, and the status bar's flag
// (`/api/state`: ready false, login true). Never another provider.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEngineFrom, probeFrom, startMods } from '../src/engines.js';
import type { LoadedMod, ProviderManifest } from '../src/mods/types.js';
import { setKey } from '../src/secrets.js';
import { startServer } from '../src/server.js';
import { openStore } from '../src/store.js';
import { startFakeProvider } from './fake-provider.js';
import { until } from './helpers.js';
import { cleanup, idleMachine, request, rowsOf, tmpDir } from './http-helpers.js';

afterEach(cleanup);

const jwt = (expMs: number, tag: string) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(expMs / 1000), tag })).toString('base64url')}.s`;

/** What differs per provider: the words, the shape of its login file, the path its wire posts to, the login origin, the 401 and 403 bodies. */
const PROVIDERS = [
  {
    id: 'claude-sub', label: 'Claude', sentPath: '/v1/messages', loginOrigin: 'https://claude.ai',
    token: (n: string, _exp: number) => `sk-ant-oat-own-login-${n}`,
    file: (access: string, expiresAt: number) => ({ claudeAiOauth: { accessToken: access, refreshToken: 'rt-own-0001', expiresAt, scopes: ['user:inference'] } }),
    dead: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid bearer token' } }),
    refused: JSON.stringify({ type: 'error', error: { type: 'permission_error', message: 'not for this plan' } }),
    deadWords: 'invalid bearer token',
  },
  {
    id: 'chatgpt-sub', label: 'ChatGPT', sentPath: '/responses', loginOrigin: 'https://auth.openai.com',
    // The Codex file has no expiry field: the access token's own `exp` is the expiry, so the token is a JWT.
    token: (n: string, exp: number) => jwt(exp, n),
    file: (access: string) => ({ auth_mode: 'chatgpt', tokens: { id_token: 'x', access_token: access, refresh_token: 'rt-own-0001', account_id: 'acct' } }),
    dead: JSON.stringify({ error: { message: 'Your authentication token has expired', code: 'token_expired' } }),
    refused: JSON.stringify({ detail: 'not for this plan' }),
    deadWords: 'token has expired',
  },
];
type P = (typeof PROVIDERS)[number];
const lineOf = (p: P) => `Not logged in to ${p.label}. Log in: Settings > Providers, or reins login.`;
const writeLogin = (p: P, home: string, o: { tag?: string; expiresAt?: number } = {}) => {
  fs.mkdirSync(path.join(home, 'logins'), { recursive: true });
  const expiresAt = o.expiresAt ?? Date.now() + 3_600_000;
  fs.writeFileSync(path.join(home, 'logins', `${p.id}.json`), JSON.stringify(p.file(p.token(o.tag ?? '0001', expiresAt), expiresAt)));
};

/** A token address that refuses every refresh the way a ended grant is refused. */
async function deadTokenServer() {
  const srv = http.createServer((_req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid_grant' })); });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/token`, close: () => new Promise<void>((ok) => { srv.close(() => ok()); srv.closeAllConnections(); }) };
}

/**
 * The shipped provider (its real manifest, bundled, so its login and its own address need no consent question) with only its addresses changed
 * (the wire's and, where it has one, the model list's: `send` refuses a list on another origin), and the refresh address when given. The loaded
 * manifest is the test's to change: the registry hands the same object to every reader.
 */
async function boot(p: P, o: { refreshUrl?: string; other?: boolean } = {}) {
  const home = tmpDir();
  const cwd = tmpDir();
  const fake = await startFakeProvider();
  if (o.other) {
    const dir = path.join(home, 'mods', 'other');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify({
      reins: 1, id: 'other', kind: 'provider', version: '1', label: 'Other', protocol: 'anthropic-messages', baseUrl: fake.url,
      auth: { style: 'header', header: 'x-api-key', keyEnv: ['OTHER_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm', context: 200_000, maxOutput: 8_000, price: { input: 1, output: 2 } }],
    }));
    setKey(home, 'other', 'sk-test-0123456789abcdef');
  }
  const env = { ...process.env, CLAUDE_CONFIG_DIR: tmpDir(), CODEX_HOME: tmpDir(), CLAUDE_CODE_OAUTH_TOKEN: '' }; // never the real login or token of the machine running the tests
  const mods = await startMods({ dir: home, env });
  const manifest = mods.registry.get<LoadedMod>('provider', p.id)!.manifest as ProviderManifest;
  manifest.baseUrl = fake.url;
  if (manifest.modelsUrl) manifest.modelsUrl = `${fake.url}/codex/models`;
  if (o.refreshUrl) for (const l of [manifest.auth!.login!].flat()) l.refresh.url = o.refreshUrl;
  const store = openStore(':memory:');
  const host = { env, home };
  const srv = await startServer({
    store, dir: home, mods, env, machine: idleMachine,
    probe: (provider) => probeFrom(mods, provider, host),
    makeEngine: makeEngineFrom(mods, host, (id, origin) => store.hasConsent(id, origin)),
  });
  const api = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => request(srv, method, url, body === undefined ? {} : { body });
  const session = async () => ((await api('POST', '/api/sessions', { cwd, engine: p.id })).json.id as string);
  const failed = async (id: string, text = 'hello') => {
    await api('POST', `/api/sessions/${id}/message`, { text });
    await until(() => rowsOf(store, id, 'turn_failed').length > 0 || rowsOf(store, id, 'turn_ended').length > 0);
    return rowsOf(store, id, 'turn_failed')[0]?.data as { error: string; login?: string } | undefined;
  };
  const state = async () => {
    const s = (await api('GET', '/api/state')).json as { defaultProvider: string; providers: Array<{ id: string; ready: boolean; words: string; login?: boolean }> };
    return { ...s, sub: s.providers.find((x) => x.id === p.id)! };
  };
  const sent = () => fake.requests.filter((r) => r.path.endsWith(p.sentPath));
  const closers = [() => srv.close(), () => mods.dispose(), () => store.close(), () => fake.close()];
  return { home, api, session, failed, state, fake, sent, close: async () => { for (const c of closers) await c(); } };
}

describe.each(PROVIDERS)('$label with no working login says so, and never moves to another provider', (p) => {
  const LINE = lineOf(p);

  it('no login at all: the chat row says to log in, nothing is sent, and the state says the same', async () => {
    const w = await boot(p);
    try {
      expect((await w.state()).sub).toMatchObject({ ready: false, login: true, words: LINE });
      const row = await w.failed(await w.session());
      expect(row).toEqual({ error: LINE, login: p.id });
      expect(w.sent()).toHaveLength(0);
    } finally { await w.close(); }
  });

  it('only the login made in Reins is there (no env token, no other app\'s file): the turn is sent with it', async () => {
    const w = await boot(p);
    try {
      const expiresAt = Date.now() + 3_600_000;
      writeLogin(p, w.home, { expiresAt });
      w.fake.push({ text: 'hello back' });
      const id = await w.session();
      expect(await w.failed(id)).toBeUndefined();
      expect(w.sent()).toHaveLength(1);
      expect(w.sent()[0]!.headers.authorization).toBe(`Bearer ${p.token('0001', expiresAt)}`);
      expect((await w.state()).sub).toMatchObject({ ready: true, words: 'ready' });
    } finally { await w.close(); }
  });

  it('a login that dies on refresh during the turn gives the same row, and the state follows', async () => {
    const token = await deadTokenServer();
    const w = await boot(p, { refreshUrl: token.url });
    try {
      writeLogin(p, w.home, { expiresAt: Date.now() - 1000 });
      const row = await w.failed(await w.session());
      expect(row).toEqual({ error: LINE, login: p.id });
      expect(w.sent()).toHaveLength(0);
      expect((await w.state()).sub).toMatchObject({ ready: false, login: true });
    } finally { await w.close(); await token.close(); }
  });

  it('an expired sub (the API answers 401): the row has the line and the provider body, the state turns red, a new login turns it green', async () => {
    const w = await boot(p);
    try {
      writeLogin(p, w.home);
      w.fake.push({ status: 401, headers: { 'content-type': 'application/json' }, body: p.dead });
      const row = await w.failed(await w.session());
      expect(row?.login).toBe(p.id);
      expect(row?.error.startsWith(LINE)).toBe(true);
      expect(row?.error).toContain(p.deadWords);
      expect((await w.state()).sub).toMatchObject({ ready: false, login: true, words: LINE });
      writeLogin(p, w.home, { tag: '0002-longer' }); // Log in again: the file is new
      expect((await w.state()).sub).toMatchObject({ ready: true, login: true, words: 'ready' });
    } finally { await w.close(); }
  });

  it('a 403 gives the row with the login and leaves the key set (it can be a model the plan lacks)', async () => {
    const w = await boot(p);
    try {
      writeLogin(p, w.home);
      w.fake.push({ status: 403, headers: { 'content-type': 'application/json' }, body: p.refused });
      const row = await w.failed(await w.session());
      expect(row?.login).toBe(p.id);
      expect(row?.error).toContain('not for this plan');
      expect((await w.state()).sub).toMatchObject({ ready: true, login: true });
    } finally { await w.close(); }
  });

  it(`POST /api/mods/${p.id}/login: {} gives the address to open, a code before any start is refused with words`, async () => {
    const w = await boot(p);
    try {
      const start = await w.api('POST', `/api/mods/${p.id}/login`, {});
      expect(start.status).toBe(200);
      expect(new URL(start.json.url).origin).toBe(p.loginOrigin);
      const bad = await w.api('POST', `/api/mods/${p.id}/login`, { code: '   ' });
      expect(bad.status).toBe(400);
      expect((await w.api('POST', '/api/mods/other/login', {})).status).toBeGreaterThanOrEqual(400);
    } finally { await w.close(); }
  });
});

describe('the default provider', () => {
  it('another provider with a key does not take over: the default stays Claude, with ChatGPT installed too, and the line stays', async () => {
    const claude = PROVIDERS[0]!;
    const w = await boot(claude, { other: true });
    try {
      const s = await w.state();
      expect(s.defaultProvider).toBe('claude-sub');
      expect(s.sub.ready).toBe(false);
      expect(s.providers.some((x) => x.id === 'chatgpt-sub')).toBe(true);
      expect(s.providers.find((x) => x.id === 'other')).toMatchObject({ ready: true });
      expect(s.providers.find((x) => x.id === 'other')?.login).toBeUndefined();
    } finally { await w.close(); }
  });
});
