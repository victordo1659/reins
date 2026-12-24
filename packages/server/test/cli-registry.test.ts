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

describe('flags', () => {
  const probe = (name: string) => `export const command = { name: '${name}', usage: ['  reins ${name} its own line'], order: 1, booleans: ['yes', 'dry-run'], values: ['cap', 'goal'], lists: ['file'],
    async run(c) { c.io.stdout.write(JSON.stringify({ pos: c.pos, flags: c.flags, lists: c.lists })); return 0; } };\n`;
  const probes = () => folder({ 'ask.js': probe('ask'), 'import.js': probe('import') });

  it('--name=value is --name value, for a value, a boolean and a list, before or after the prompt', async () => {
    const d = probes();
    const got = async (...argv: string[]) => JSON.parse((await cli(argv, d)).out);
    expect(await got('fix it', '--cap=5')).toEqual({ pos: ['fix it'], flags: { cap: '5' }, lists: {} });
    expect(await got('--cap=5', 'fix it')).toEqual({ pos: ['fix it'], flags: { cap: '5' }, lists: {} });
    expect(await got('import', 'hermes', '--dry-run=true', '--file=a=b', '--file', 'c')).toEqual({ pos: ['hermes'], flags: { 'dry-run': true }, lists: { file: ['a=b', 'c'] } });
    expect(await got('import', 'hermes', '--dry-run=false')).toEqual({ pos: ['hermes'], flags: {}, lists: {} });
    expect(await got('fix it', '--goal', '--yes')).toEqual({ pos: ['fix it'], flags: { goal: '', yes: true }, lists: {} });
    expect(await got('ask', '--', '--nope', '--help')).toEqual({ pos: ['--nope', '--help'], flags: {}, lists: {} });
  });

  it('an unknown flag, or a boolean with a value it cannot have, is an error and the command does not run', async () => {
    const d = probes();
    for (const argv of [['fix it', '--nope'], ['--nope=5', 'fix it'], ['import', 'hermes', '--dry-runn'], ['import', 'hermes', '--cap', '--dry-runn'], ['import', 'hermes', '--dry-run=maybe']]) {
      const r = await cli(argv, d);
      expect([r.code, r.out], argv.join(' ')).toEqual([1, '']);
      expect(r.err).toMatch(/Unknown flag --(nope|dry-runn)\.|--dry-run takes no value\./);
      expect(r.err).toContain('its own line');
    }
  });

  it('--help prints the usage of that command and runs nothing; alone it prints all of it', async () => {
    const d = probes();
    for (const argv of [['import', '--help'], ['import', '-h'], ['import', 'hermes', '--nope', '--help'], ['import', '--cap', '--help']]) {
      const r = await cli(argv, d);
      expect([r.code, r.out], argv.join(' ')).toEqual([0, 'usage:\n  reins import its own line\n']);
    }
    const all = await cli(['--help'], d);
    expect(all.code).toBe(0);
    expect(all.out).toContain('reins ask its own line');
    for (const [name, k] of await loadCommands(REAL)) {
      if (!name) continue;
      const r = await cli([name, '--help']);
      expect([r.code, r.out], name).toEqual([0, `usage:\n${k.usage.join('\n')}\n`]);
    }
  }, 180_000);   // it starts the command line once per command

  it('every flag a command names in its usage is one it declares', async () => {
    for (const k of (await loadCommands(REAL)).values()) {
      if (k.raw) continue;
      const named = k.usage.join('\n').match(/--[a-z][a-z-]*/g) ?? [];
      const declared = [...(k.booleans ?? []), ...(k.values ?? []), ...(k.lists ?? [])];
      for (const f of named) expect(declared, `reins ${k.name} ${f}`).toContain(f.slice(2));
    }
  });

  it('reins mods add-mcp: a flag of the server\'s own command line is not ours; --key-from=VAR before it is', async () => {
    const r = await cli(['mods', 'add-mcp', 'x', '--key-from=NOT_SET_ANYWHERE', 'node', 'x.mjs', '--flag', '--help']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('NOT_SET_ANYWHERE is not set in this shell');
  });

  it('the usage says only what is true: no default cap for parallel, no page that login opens', async () => {
    const r = await cli(['frobnicate']);
    expect(r.err).not.toContain('default 5');
    expect(r.err).not.toContain('opens a page');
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
