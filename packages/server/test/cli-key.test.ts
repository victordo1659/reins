// W36 T7: `reins key <mod> <ENV>`, in-process through main, against a served home. The key comes from stdin only.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { readSecrets } from '../src/secrets.js';
import { until } from './helpers.js';
import { cleanupAll } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(cleanupAll);

const T = 60_000;
const KEY = 'sk-test-0123456789abcdefghij';

function reins(argv: string[], o: { home: string; cwd: string; stop?: Promise<void>; stdin?: string }) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  stdin.end(o.stdin ?? '');
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin, cwd: o.cwd, ...(o.stop ? { stop: o.stop } : {}), env: { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } });
  return { done, said };
}

async function served(o: { toy?: boolean } = {}) {
  const home = tmpDir();
  if (o.toy) { // the toy channel as a trusted user mod, so the key route knows a `channel` mod
    const folder = path.join(home, '.reins', 'mods', 'toy-channel');
    fs.cpSync(path.join(import.meta.dirname, 'fixtures', 'mods', 'toy-channel'), folder, { recursive: true });
    fs.writeFileSync(path.join(home, '.reins', 'mod-trust.json'), JSON.stringify({ 'toy-channel': hashFiles(readFolder(folder, 'toy-channel')) }));
  }
  let stop!: () => void;
  const serving = reins(['serve'], { home, cwd: tmpDir(), stop: new Promise<void>((r) => { stop = r; }) });
  await until(() => fs.existsSync(path.join(home, '.reins', 'serve.lock')), 40_000);
  return {
    home,
    async run(stdin: string | undefined, ...args: string[]) {
      const r = reins(args, { home, cwd: tmpDir(), ...(stdin === undefined ? {} : { stdin }) });
      const code = await r.done;
      return { code, out: r.said.out, err: r.said.err };
    },
    saved: (id = 'search-brave:BRAVE_API_KEY') => readSecrets(path.join(home, '.reins')).get(id),
    async end() { stop(); await serving.done; },
  };
}

describe('reins key', () => {
  it('saves the key from stdin, trims one line break, prints only "<mod>  key saved"', async () => {
    const s = await served();
    try {
      const r = await s.run(`${KEY}\r\n`, 'key', 'search-brave', 'BRAVE_API_KEY');
      expect(r).toMatchObject({ code: 0, out: 'search-brave  key saved\n', err: '' });
      expect(s.saved()).toBe(KEY);
    } finally { await s.end(); }
  }, T);

  it('saves the key of a channel mod: toy-channel:<ENV>', async () => {
    const s = await served({ toy: true });
    try {
      const r = await s.run(`${KEY}\n`, 'key', 'toy-channel', 'X_TOKEN');
      expect(r).toMatchObject({ code: 0, out: 'toy-channel  key saved\n', err: '' });
      expect(s.saved('toy-channel:X_TOKEN')).toBe(KEY);
    } finally { await s.end(); }
  }, T);

  it('refuses a key given as a word or a flag, with usage, and saves nothing', async () => {
    const s = await served();
    try {
      for (const args of [['key', 'search-brave', 'BRAVE_API_KEY', KEY], ['key', 'search-brave', 'BRAVE_API_KEY', '--key', KEY], ['key', 'search-brave']]) {
        const r = await s.run(KEY, ...args);
        expect(r.code).toBe(1);
        expect(r.err).toContain('reins key <mod> <ENV>');
        expect(r.out + r.err).not.toContain(KEY);
      }
      expect(s.saved()).toBeUndefined();
    } finally { await s.end(); }
  }, T);

  it('refuses empty and multi-line stdin', async () => {
    const s = await served();
    try {
      for (const input of ['', '\n', `${KEY}\n${KEY}\n`]) {
        const r = await s.run(input, 'key', 'search-brave', 'BRAVE_API_KEY');
        expect(r.code).toBe(1);
        expect(r.out).toBe('');
        expect(r.out + r.err).not.toContain(KEY);
      }
      expect(s.saved()).toBeUndefined();
    } finally { await s.end(); }
  }, T);

  it('shows the server error and never the key', async () => {
    const s = await served();
    try {
      const bad = await s.run(KEY, 'key', 'search-brave', 'NOT_A_KEY');
      expect(bad.code).toBe(1);
      expect(bad.err).toContain('`env` must be one of');
      const none = await s.run(KEY, 'key', 'no-such-mod', 'X');
      expect(none.code).toBe(1);
      for (const r of [bad, none]) expect(r.out + r.err).not.toContain(KEY);
    } finally { await s.end(); }
  }, T);
});
