// A server found in another app gets exactly the arguments its file lists: the line goes through the real holder and shell, as an added server's does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFound } from '../src/mcp/found.js';
import { spawnHeld } from '../src/proc.js';

const win = process.platform === 'win32';
let dir = '', show = '', shim = '';
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'found args-'));
  show = path.join(dir, 'args.mjs');
  fs.writeFileSync(show, 'console.log(JSON.stringify(process.argv.slice(2)));');
  // As `npx` is on Windows: a .cmd file, so cmd reads the arguments a second time.
  shim = path.join(dir, win ? 'shim.cmd' : 'shim');
  fs.writeFileSync(shim, win ? `@echo off\r\n"${process.execPath}" "${show}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${show}" "$@"\n`, { mode: 0o755 });
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

function run(command: string, args: string[]): Promise<string> {
  const file = path.join(dir, 'c.json');
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { fsx: { command, args } } }));
  const { child, link } = spawnHeld(readFound(file)[0]!.line, { cwd: dir });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return new Promise((ok) => child.on('close', () => { link.destroy(); ok(out.trim()); }));
}

it('a command written with forward slashes, or with = or , in its path, is found', async () => {
  const odd = path.join(dir, 'a=b,c');
  fs.mkdirSync(odd);
  fs.copyFileSync(shim, path.join(odd, path.basename(shim)));
  for (const c of [`./${path.basename(shim)}`, `./a=b,c/${path.basename(shim)}`]) expect(await run(c, ['hi'])).toBe('["hi"]');
}, 60_000);

it.each([
  ['a folder that ends in a backslash', ['C:\\My Files\\', '--read-only']],
  ['backslashes with no space', ['C:\\Files\\', '^\\d+\\.txt$']],
  ['an empty argument', ['', '--x', '']],
  ['quotes', ['say "hi" now', '"', 'C:\\a b\\"q', '{"a":"b c"}']],
  ['a percent sign: no variable is filled in', ['100%', '%PATH%', 'a b%PATH%c d\\', '\\%TEMP%', 'C:\\x y\\%TEMP%\\']],
  ['signs a shell reads', ['a & b', 'c|d', 'e>f', '(a)', "it's", '^', '!PATH!', '$HOME', 'a"b&echo x']],
])('%s', async (_name, args) => {
  expect(await run(process.execPath, [show, ...args])).toBe(JSON.stringify(args));
  expect(await run(shim, args)).toBe(JSON.stringify(args));
}, 60_000);
