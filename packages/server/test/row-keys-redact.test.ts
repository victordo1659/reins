// A key a search or media mod reads from the env (`keys: [{ env }]`) is hidden like a provider key: masked in text, and out of every child's env.
import { describe, it, expect, afterEach } from 'vitest';
import path from 'node:path';
import { redactEnvNames, shellEnvFrom, startMods } from '../src/engines.js';
import { Redactor } from '../src/secrets.js';
import { cleanup, tmpDir } from './http-helpers.js';

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const f of closers.splice(0).reverse()) await f(); await cleanup(); });

describe('row keys from the env', () => {
  it('OPENAI_API_KEY (speech-openai, image-openai) and TAVILY_API_KEY (search-tavily) are masked and never reach a child', async () => {
    const home = tmpDir();
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, OPENAI_API_KEY: 'sk-row-key-1234567890', TAVILY_API_KEY: 'tvly-row-key-0987654321', USERPROFILE: home, HOME: home };
    const mods = await startMods({ dir: path.join(home, '.reins'), env });
    closers.push(() => mods.dispose());
    const names = redactEnvNames(mods);
    expect(names).toEqual(expect.arrayContaining(['OPENAI_API_KEY', 'TAVILY_API_KEY']));
    const redactor = new Redactor({ home: path.join(home, '.reins'), env, keyEnvNames: () => redactEnvNames(mods) });
    expect(redactor.redact('key sk-row-key-1234567890 and tvly-row-key-0987654321')).not.toMatch(/row-key/);
    const child = shellEnvFrom(mods, env, redactor.has)();
    expect(child.OPENAI_API_KEY).toBeUndefined();
    expect(child.TAVILY_API_KEY).toBeUndefined();
    expect(child.PATH).toBe(env.PATH);
  });
});
