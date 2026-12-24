// W25 I: `--file` on `reins ask`, the list flag, and media printed as saved paths.
import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import type { CliCtx } from '../src/cli-command.js';
import type { Host } from '../src/cli-host.js';
import { watch } from '../src/cli-terminal.js';
import type { LogRow } from '../src/store.js';
import { cleanupAll, fakeHome } from './cli-fake.js';
import { tmpDir } from './http-helpers.js';

afterEach(cleanupAll);

const T = 60_000;
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function run(argv: string[], o: { home: string; cwd: string; env?: NodeJS.ProcessEnv }, commandsDir?: string) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const said = { out: '', err: '' };
  stdout.on('data', (d) => (said.out += d));
  stderr.on('data', (d) => (said.err += d));
  const done = main(argv, { stdout, stderr, stdin: new PassThrough(), cwd: o.cwd, env: o.env ?? { ...process.env, REINS_HOME: o.home, CLAUDE_CONFIG_DIR: path.join(o.home, 'no-claude'), CLAUDE_CODE_OAUTH_TOKEN: '' } }, ...(commandsDir ? [commandsDir] : []));
  return { done, said };
}

describe('a list flag', () => {
  it('--file twice gives two values, in order; a plain flag still keeps the last', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'probe.ts'), `export const command = { name: 'probe', usage: [], order: 1, lists: ['file'], values: ['cap'],
      async run(c) { c.out(JSON.stringify({ lists: c.lists, flags: c.flags, pos: c.pos })); return 0; } };`);
    const home = tmpDir();
    const r = run(['probe', 'a', '--file', 'one.png', '--cap', '1', '--file', 'two.pdf', '--cap', '2'], { home, cwd: home }, dir);
    expect(await r.done).toBe(0);
    expect(JSON.parse(r.said.out)).toEqual({ lists: { file: ['one.png', 'two.pdf'] }, flags: { cap: '2' }, pos: ['a'] });
  });
});

describe('reins ask --file', () => {
  it('a missing file is an error before anything starts', async () => {
    const f = await fakeHome([{}]);
    const r = run(['ask', 'look', '--file', 'nope.png'], f);
    expect(await r.done).toBe(1);
    expect(r.said.err).toContain('--file nope.png: Reins cannot read that file.');
    expect(fs.existsSync(path.join(f.dir, 'serve.lock'))).toBe(false);
    expect(f.fake.requests.length).toBe(0);
  }, T);

  it('uploads each file to the store, then sends the message', async () => {
    const f = await fakeHome([{}]);
    const text = Buffer.from('hello notes');
    fs.writeFileSync(path.join(f.cwd, 'shot.png'), PNG);
    fs.writeFileSync(path.join(f.cwd, 'notes.txt'), text);
    const r = run(['ask', 'look', '--file', 'shot.png', '--file', 'notes.txt'], f);
    expect(await r.done).toBe(0);
    expect(fs.readFileSync(path.join(f.dir, 'media', sha(PNG)))).toEqual(PNG);
    expect(fs.readFileSync(path.join(f.dir, 'media', sha(text)))).toEqual(text);
    expect(f.fake.requests.length).toBeGreaterThan(0);
  }, T);
});

describe('media in the terminal', () => {
  const rows: Array<Partial<LogRow> & { type: string }> = [
    { type: 'message', data: { text: 'look', media: [{ kind: 'image', name: 'shot.png', sha: 'a'.repeat(64) }] } },
    { type: 'engine', data: { type: 'tool_result', media: [{ kind: 'file', name: 'x.pdf', sha: 'b'.repeat(64) }] } },
    { type: 'status', data: { status: 'idle' } },
  ];
  it('prints each as its kind, name and saved path', async () => {
    const host = {
      own: true, url: '', call: async () => ({ status: 200, json: {} }), release: async () => {}, close: async () => {},
      rows: (_o: string[], onRow: (r: LogRow) => void) => { setTimeout(() => rows.forEach((r, i) => onRow({ sessionId: 's1', seq: i + 1, ts: 1000 + i, data: {}, ...r } as LogRow)), 0); return () => {}; },
    } as unknown as Host;
    let out = '';
    const c = { dir: path.join('home', '.reins'), io: { tty: false, stdin: new PassThrough(), env: {} }, out: (s: string) => { out += s + '\n'; }, err: () => {} } as unknown as CliCtx;
    await watch(host, c, ['s1'], { since: 0 });
    expect(out).toContain(`  image shot.png: ${path.join('home', '.reins', 'media', 'a'.repeat(64))}`);
    expect(out).toContain(`  file x.pdf: ${path.join('home', '.reins', 'media', 'b'.repeat(64))}`);
  });
});
