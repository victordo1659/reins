// The command registry: one file per command under src/cli/, found by reading the folder (W12 spec 8).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli.js';
import { loadCommands } from '../src/cli-command.js';

const REAL = fileURLToPath(new URL('../src/cli/', import.meta.url));

const planted = (name: string, extra = '') => `export const command = { name: '${name}', usage: ['  reins ${name}'], order: 1, async run(c) { c.io.stdout.write('${name} ' + c.pos.join('|') + '\\n'); return 7; } };${extra}\n`;

/** A temp commands folder of self-contained files (no imports). */
function folder(files: Record<string, string>): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-cmds-'));
  fs.writeFileSync(path.join(d, 'package.json'), '{"type":"module"}');
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(d, f), text);
  return d;
}

async function cli(argv: string[], commandsDir?: string) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = '';
  let err = '';
  stdout.on('data', (d) => (out += d));
  stderr.on('data', (d) => (err += d));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-home-'));
  const code = await main(argv, { stdout, stderr, stdin: new PassThrough(), env: { ...process.env, REINS_HOME: home }, cwd: home }, ...(commandsDir ? [commandsDir] : []));
  return { code, out, err };
}

describe('the command folder', () => {
  it('every file exports one command, and the names are unique', async () => {
    const files = fs.readdirSync(REAL).filter((f) => /\.(js|ts)$/.test(f) && !f.endsWith('.d.ts'));
    const commands = await loadCommands(REAL);
    expect(commands.size).toBe(files.length);
    expect([...commands.keys()]).toEqual(expect.arrayContaining(['', 'serve', 'run', 'check', 'print', 'doctor']));
  });

  it('a second command with the same name throws', async () => {
    const d = folder({ 'a.js': planted('check'), 'b.js': planted('check') });
    await expect(loadCommands(d)).rejects.toThrow(/"check" is already defined/);
  });

  it('a file with no command throws', async () => {
    const d = folder({ 'a.js': planted('check'), 'broken.js': 'export const x = 1;\n' });
    await expect(loadCommands(d)).rejects.toThrow(/broken\.js exports no command/);
  });
});

describe('usage', () => {
  it('holds every usage line of every command', async () => {
    const r = await cli(['frobnicate']);
    for (const c of (await loadCommands(REAL)).values()) for (const line of c.usage) expect(r.err).toContain(line);
    expect(r.err).toContain('  reins --version');
  });
});

describe('what a first word means', () => {
  it('two items go to ask, with every positional word', async () => {
    const d = folder({ 'ask.js': planted('ask') });
    const r = await cli(['fix', 'the', 'test'], d);
    expect(r.code).toBe(7);
    expect(r.out).toBe('ask fix|the|test\n');
  });

  it('one item with a space, or one with a mark, is a prompt', async () => {
    const d = folder({ 'ask.js': planted('ask') });
    expect((await cli(['fix the test'], d)).out).toBe('ask fix the test\n');
    expect((await cli(['hi!'], d)).out).toBe('ask hi!\n');
  });

  it('a command word is that command; ask <word> asks', async () => {
    const d = folder({ 'ask.js': planted('ask'), 'undo.js': planted('undo') });
    expect((await cli(['undo', 'the', 'last'], d)).out).toBe('undo the|last\n');
    expect((await cli(['ask', 'undo'], d)).out).toBe('ask undo\n');
  });

  it('one plain unknown word prints usage and the ask hint, and asks nothing', async () => {
    const d = folder({ 'ask.js': planted('ask') });
    for (const w of ['hi', 'frobnicate', '--frobnicate']) {
      const r = await cli([w], d);
      expect(r.code).toBe(1);
      expect(r.out).toBe('');
      expect(r.err).toMatch(/usage/);
      expect(r.err).toContain('To ask the AI, use reins ask "<words>".');
    }
  });

  it('with no ask command, a prompt prints usage and the ask hint', async () => {
    const r = await cli(['fix', 'the', 'test'], folder({}));
    expect(r.code).toBe(1);
    expect(r.err).toContain('To ask the AI, use reins ask "<words>".');
  });
});

describe('--version', () => {
  it('prints the version and never reads the folder', async () => {
    const d = folder({ 'broken.js': 'export const x = 1;\n' });
    const r = await cli(['--version'], d);
    expect(r.code).toBe(0);
    expect(r.out.trim()).toBe(JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version);
  });
});
