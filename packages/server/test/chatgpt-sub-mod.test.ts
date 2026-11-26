// W21 T3: the bundled `chatgpt-sub` provider mod: data only, the Codex login file shape, the same login rules as `claude-sub`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import type { Mods } from '../src/mods/types.js';
import { keyFor } from '../src/secrets.js';
import { tempHome } from './mods-harness.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const man = JSON.parse(fs.readFileSync(path.join(SRC, 'src/mods/chatgpt-sub/mod.json'), 'utf8')) as Record<string, any>;
const homes: Array<ReturnType<typeof tempHome>> = [];
const opened: Mods[] = [];
afterAll(() => { for (const m of opened) m.dispose(); for (const h of homes) h.cleanup(); });

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;

describe('the chatgpt-sub mod', () => {
  it('loads as a bundled provider with no problems, and is not the default', async () => {
    const h = tempHome();
    homes.push(h);
    const m = await startMods({ dir: h.home, env: {} });
    opened.push(m);
    expect(m.problems).toEqual([]);
    expect(m.mods.find((x) => x.id === 'chatgpt-sub')).toMatchObject({ kind: 'provider', source: 'bundled', problems: [] });
    expect(man.default).toBeUndefined();
    expect(m.mods.find((x) => x.id === 'claude-sub')).toBeDefined();
  });

  it('says what the spec says: wire, addresses, headers, no env key, summary text, efforts', () => {
    expect(man).toMatchObject({
      protocol: 'openai-responses',
      baseUrl: 'https://chatgpt.com/backend-api/codex',
      modelsUrl: 'https://chatgpt.com/backend-api/codex/models?client_version=0.200.0',
      headers: { originator: 'reins', 'user-agent': 'reins' },
      body: { reasoning: { summary: 'auto' } },
      defaultModel: 'gpt-6.2-sol',
      defaultEffort: 'medium',
    });
    expect(man.auth).toMatchObject({ style: 'bearer', keyEnv: [] });
    expect(man.catalog).toBeUndefined();
    expect(man.efforts.map((e: any) => [e.id, e.body.reasoning.effort])).toEqual(['low', 'medium', 'high', 'xhigh', 'max'].map((x) => [x, x]));
    expect(Object.keys(man.auth.claimHeaders)).toEqual(['ChatGPT-Account-ID', 'x-openai-internal-codex-residency']);
  });

  it('has the ten chat models; a model with a list price has a full one, the two 6.2 models have none', () => {
    const ids = man.models.map((x: any) => x.id);
    expect(ids).toHaveLength(10);
    expect(ids).toContain(man.defaultModel);
    for (const x of man.models) {
      expect(x.tools, x.id).toBe(true);
      expect(x.context, x.id).toBeGreaterThan(0);
      if (x.id.startsWith('gpt-6.2-')) expect(x.price, x.id).toBeUndefined();
      else expect(x.price, x.id).toEqual({ input: expect.any(Number), output: expect.any(Number), cacheRead: expect.any(Number) });
    }
  });

  it('logins: Reins\' own file first, then the Codex file (CODEX_HOME), both under `tokens` with the Codex names', () => {
    const [own, codex] = man.auth.login;
    const names = { access: 'access_token', refresh: 'refresh_token' };
    const refresh = { url: 'https://auth.openai.com/oauth/token', clientId: 'app_EMoamEEZ73f0CkXaXp7hrann' };
    expect(own).toMatchObject({ path: 'logins/chatgpt-sub.json', at: 'tokens', names, refresh, authorize: { redirect: 'http://localhost:1455/auth/callback', form: true } });
    expect(codex).toEqual({ path: '~/.codex/auth.json', dirEnv: 'CODEX_HOME', at: 'tokens', names, refresh });
  });

  it('keyFor reads the Codex file from CODEX_HOME (access token a JWT with exp), and nothing without it', () => {
    const h = tempHome();
    homes.push(h);
    const codexHome = path.join(h.home, 'codex');
    fs.mkdirSync(codexHome, { recursive: true });
    const access = jwt({ exp: Math.floor(Date.now() / 1000) + 3600 });
    fs.writeFileSync(path.join(codexHome, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: 'x', access_token: access, refresh_token: 'r-0001', account_id: 'a' } }));
    const m = { id: 'chatgpt-sub', auth: man.auth };
    expect(keyFor(m, new Map(), { CODEX_HOME: codexHome }, process.platform, h.home)).toEqual({ kind: 'key', key: access, source: 'login file' });
    expect(keyFor(m, new Map(), { CODEX_HOME: path.join(h.home, 'none') }, process.platform, h.home)).toEqual({ kind: 'missing' });
  });
});
