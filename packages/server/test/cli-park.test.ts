// W48 T4 (g): `reins park`, in-process through main, as cli-cron.test.ts does.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { until } from './helpers.js';
import { cleanupAll } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(cleanupAll);
const T = 60_000;

function reins(argv: string[], o: { home: string; cwd: string; stop?: Promise<void> }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said };
}

describe('reins park', () => {
  it('(g) with no server it says Reins is not running and exits 1, and starts none', async () => {
    const home = tmpDir();
    const r = reins(['park'], { home, cwd: tmpDir() });
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('Reins is not running.');
    expect(fs.existsSync(path.join(home, '.reins', 'serve.lock'))).toBe(false);
  }, T);

  it('with a server it parks, says so, and the server answers parked', async () => {
    const home = tmpDir();
    const cwd = tmpDir();
    let stop!: () => void;
    const serving = reins(['serve'], { home, cwd, stop: new Promise<void>((r) => { stop = r; }) });
    await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')));
    try {
      const r = reins(['park'], { home, cwd });
      expect(await r.done, r.said.err).toBe(0);
      expect(r.said.out).toContain('Reins is parked. Nothing was running.');
      const lock = JSON.parse(fs.readFileSync(path.join(home, '.reins', 'serve.lock'), 'utf8')) as { port: number; token: string };
      const st = await (await fetch(`http://127.0.0.1:${lock.port}/api/park`, { headers: { authorization: `Bearer ${lock.token}` } })).json() as { parked: boolean };
      expect(st.parked).toBe(true);
    } finally { stop(); await serving.done; }
  }, T);
});
