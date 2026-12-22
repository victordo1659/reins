// W17 T5: the bundled `claude-sub` provider mod and the catalog entry for the same API.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import type { Mods } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = (p: string) => JSON.parse(fs.readFileSync(path.join(SRC, p), 'utf8')) as Record<string, any>;
const homes: Array<ReturnType<typeof tempHome>> = [];
const opened: Mods[] = [];
afterAll(() => { for (const m of opened) m.dispose(); for (const h of homes) h.cleanup(); });

describe('the claude-sub mod', () => {
  it('loads as a bundled provider with no problems', async () => {
    const h = tempHome();
    homes.push(h);
    const m = await startMods({ dir: h.home, env: {} });
    opened.push(m);
    expect(m.problems).toEqual([]);
    expect(m.mods.find((x) => x.id === 'claude-sub')).toMatchObject({ kind: 'provider', source: 'bundled', problems: [] });
  });

  it('says what the spec says: login, identity line, caching, models and efforts', () => {
    const c = json('src/mods/claude-sub/mod.json');
    expect(c).toMatchObject({
      protocol: 'anthropic-messages',
      baseUrl: 'https://api.anthropic.com',
      systemFirst: "You are Claude Code, Anthropic's official CLI for Claude.",
      instructions: ['AGENTS.md', 'CLAUDE.md'],
      body: { cache_control: { type: 'ephemeral' }, thinking: { type: 'adaptive', display: 'summarized' } },
      auth: { style: 'bearer', keyEnv: ['CLAUDE_CODE_OAUTH_TOKEN'], login: [
          // Reins' own login (values as the spec took them from Hermes' code; not re-read from that file by this build, see the T1 report)
          { path: 'logins/claude-sub.json', at: 'claudeAiOauth', refresh: { url: 'https://platform.claude.com/v1/oauth/token', clientId: '9d1c250a-e61b-44d9-88ed-5944d1962f5e' },
            authorize: { url: 'https://claude.ai/oauth/authorize', redirect: 'https://console.anthropic.com/oauth/code/callback', scope: 'org:create_api_key user:profile user:inference', query: { code: 'true' } } },
          // and the other app's file, read as an extra source
          { path: '~/.claude/.credentials.json', dirEnv: 'CLAUDE_CONFIG_DIR', at: 'claudeAiOauth', refresh: { url: 'https://platform.claude.com/v1/oauth/token', clientId: '9d1c250a-e61b-44d9-88ed-5944d1962f5e' } },
        ] },
      defaultModel: 'claude-sonnet-5-5',
      cacheWritePerInput: 1.25,
    });
    expect(c.default).toBe(true); // Reins' own loop is the default
    expect(c.headers['anthropic-beta']).toBe('claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14');
    expect(c.headers['x-app']).toBe('cli');
    expect(c.efforts.map((e: any) => [e.id, e.body.output_config.effort])).toEqual(['low', 'medium', 'high', 'xhigh', 'max'].map((x) => [x, x]));
    // the default model is listed, and every model has a full price
    expect(c.models.map((x: any) => x.id)).toContain(c.defaultModel);
    // Cache reads are 0.05x the input price on Opus 5.5 and Sonnet 5.5 (provider price page, 2026-12-22), 0.1x on the others.
    const share: Record<string, number> = { 'claude-opus-5-5': 20, 'claude-sonnet-5-5': 20 };
    for (const x of c.models) expect(x.price, x.id).toEqual({ input: expect.any(Number), output: x.price.input * 5, cacheRead: x.price.input / (share[x.id] ?? 10), cacheWrite: x.price.input * 1.25 });
  });
});

describe('the catalog entry for the same API', () => {
  it("caches by manifest and has the price page's cache read prices", () => {
    const a = json('catalog/anthropic/mod.json');
    expect(a.body).toEqual({ cache_control: { type: 'ephemeral' } });
    expect(a.instructions).toEqual(['AGENTS.md', 'CLAUDE.md']);
    const read = Object.fromEntries(a.models.map((x: any) => [x.id, x.price?.cacheRead]));
    expect(read).toMatchObject({ 'claude-sonnet-5-5': 0.1, 'claude-opus-5-5': 0.2, 'claude-fable-5-1': 1 });
  });
});
