// W34 O1: `reins roles`, in-process through main with the bundled providers and the roles pack.
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { openStore } from '../src/store.js';
import { readSetting } from '../src/settings.js';
import { tmpDir } from './http-helpers.js';

const T = 60_000;

async function reins(argv: string[], home: string) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const code = await main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: home, env: { ...process.env, REINS_HOME: home, CLAUDE_CONFIG_DIR: path.join(home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { code, said };
}
const mapOf = (home: string) => { const s = openStore(path.join(home, '.reins', 'reins.db')); try { return readSetting(s, 'roles.map'); } finally { s.close(); } };

describe('reins roles', () => {
  it('lists every role as not set at first', async () => {
    const home = tmpDir();
    const r = await reins(['roles'], home);
    expect(r.code, r.said.err).toBe(0);
    expect(r.said.out).toMatch(/orchestrator {2}Orchestrator: .* not set/);
    expect(r.said.out).toContain("Not set: everything uses the chat's model, as today.");
  }, T);

  it('set, list, clear', async () => {
    const home = tmpDir();
    const set = await reins(['roles', 'set', 'build', 'claude-sub:claude-sonnet-5-5', 'medium'], home);
    expect(set.code, set.said.err).toBe(0);
    expect(mapOf(home)).toEqual({ build: { provider: 'claude-sub', model: 'claude-sonnet-5-5', effort: 'medium' } });
    const list = await reins(['roles'], home);
    expect(list.said.out).toMatch(/build {2}Build: .* claude-sub:claude-sonnet-5-5 medium/);
    const one = await reins(['roles', 'set', 'easy', 'claude-sub:claude-haiku-5-5'], home);
    expect(one.code, one.said.err).toBe(0);
    expect((await reins(['roles', 'clear', 'build'], home)).code).toBe(0);
    expect(Object.keys(mapOf(home))).toEqual(['easy']);
    expect((await reins(['roles', 'clear'], home)).code).toBe(0);
    expect(mapOf(home)).toEqual({});
  }, T);

  it('refuses a bad role, provider, model and effort with words and saves nothing', async () => {
    const home = tmpDir();
    const bad = async (argv: string[], words: RegExp) => {
      const r = await reins(['roles', 'set', ...argv], home);
      expect(r.code).toBe(1);
      expect(r.said.err).toMatch(words);
    };
    await bad(['nope', 'claude-sub:claude-sonnet-5-5'], /No role `nope`. The roles are: orchestrator/);
    await bad(['build', 'nothere:m'], /no provider `nothere` is installed/);
    await bad(['build', 'claude-sub:not-a-model'], /Unknown model for claude-sub: not-a-model/);
    await bad(['build', 'claude-sub:claude-sonnet-5-5', 'turbo'], /Unknown reasoning level for claude-sub: turbo/);
    expect(mapOf(home)).toEqual({});
  }, T);
});
