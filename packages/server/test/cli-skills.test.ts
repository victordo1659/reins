// W23 T6: `reins skills`, in-process through main, against a served home (the same /api/mods rows the Marketplace reads).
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
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CODEX_HOME: path.join(o.home, 'no-codex'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said };
}

const skill = (root: string, name: string, desc: string) => {
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\nBody.\n`);
};

/** A server on a fresh home; `stop` ends it. */
async function served(home: string) {
  let stop!: () => void;
  const serving = reins(['serve'], { home, cwd: tmpDir(), stop: new Promise<void>((r) => { stop = r; }) });
  await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 40_000);
  return async () => { stop(); await serving.done; };
}

describe('reins skills', () => {
  it('lists Reins\' own skills and this folder\'s, each with its source and description; a word finds lines', async () => {
    const home = tmpDir();
    const cwd = tmpDir();
    skill(path.join(home, '.reins', 'skills'), 'release-notes', 'Write release notes from the git log');
    skill(path.join(cwd, '.agents', 'skills'), 'cart-rules', 'How the cart prices things');
    const end = await served(home);
    try {
      const r = reins(['skills'], { home, cwd });
      expect(await r.done).toBe(0);
      expect(r.said.out).toMatch(/^release-notes\s+Yours\s+Write release notes from the git log$/m);
      expect(r.said.out).toMatch(/^cart-rules\s+From this project\s+How the cart prices things$/m);
      const one = reins(['skills', 'CART'], { home, cwd });
      expect(await one.done).toBe(0);
      expect(one.said.out).toMatch(/^cart-rules\s/m);
      expect(one.said.out).not.toMatch(/release-notes/);
    } finally { await end(); }
  }, T);

  it('a skill in another app\'s folder is listed as available, and a hidden one says it is hidden', async () => {
    const home = tmpDir();
    const cwd = tmpDir();
    skill(path.join(home, 'no-claude', 'skills'), 'from-claude', 'A skill from the other app');
    skill(path.join(home, '.reins', 'skills'), 'twin', 'Mine');
    skill(path.join(cwd, '.agents', 'skills'), 'twin', 'Theirs');
    const end = await served(home);
    try {
      const r = reins(['skills'], { home, cwd });
      expect(await r.done).toBe(0);
      expect(r.said.out).toMatch(/^from-claude\s+From Claude Code\s+available\s+A skill from the other app/m);
      expect(r.said.out).toMatch(/^twin\s.*Theirs\s+\(hidden by your skill of the same name\)/m);
    } finally { await end(); }
  }, T);
});
