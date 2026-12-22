#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { showText } from '@reins/core';
import { loadCommands, type CliCommand, type CliCtx, type Io } from './cli-command.js';
import { redactEnvNames, redactLogins, shellEnvFrom, startMods } from './engines.js';
import { Redactor } from './secrets.js';

/** Split argv into positionals and --flags; a flag takes the next word unless it is boolean. */
function parseArgs(argv: string[], booleans: string[], listed: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  const lists: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }   // a lone `--` ends the flags: the rest is the prompt
    const value = () => (argv[i + 1] === '--' ? '' : argv[++i] ?? '');   // `--` is never a flag's value: it ends the flags
    if (!a.startsWith('--')) pos.push(a);
    else if (booleans.includes(a.slice(2))) flags[a.slice(2)] = true;
    else if (listed.includes(a.slice(2))) (lists[a.slice(2)] ??= []).push(value());
    else flags[a.slice(2)] = value();
  }
  return { pos, flags, lists };
}

/** The lines of every command by `order`; `--version` has no command (it is answered before any is loaded), so its line sits at 140. */
function usageOf(commands: Map<string, CliCommand>): string {
  const parts: Array<[number, string[]]> = [...commands.values()].map((k) => [k.order, k.usage]);
  parts.push([140, ['  reins --version']]);
  return ['usage:', ...parts.sort((a, b) => a[0] - b[0]).flatMap((p) => p[1])].join('\n');
}

const ASK_HINT = 'To ask the AI, use reins ask "<words>".';

export async function main(argv: string[], io: Io, commandsDir = fileURLToPath(new URL('./cli/', import.meta.url))): Promise<number> {
  // The Reins folder: mods, the code cache, the store and the lock live here.
  const home = io.env.REINS_HOME ?? os.homedir();
  const dir = path.join(home, '.reins');

  if (argv[0] === '--version' || argv[0] === '-v') {
    // src/ and dist/ both sit one level under the package root
    io.stdout.write(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version + '\n');
    return 0;
  }

  // The mods are loaded first for every command: the redactor needs the key names of all of them (a rejected mod included), because
  // everything the CLI prints, an error message too, passes through it.
  const mods = await startMods({ dir, env: io.env });
  const redactor = new Redactor({ home: dir, env: io.env, keyEnvNames: () => redactEnvNames(mods), logins: () => redactLogins(mods) });
  try {
    // What the CLI says shows control, direction and zero-width characters written out (a path or a message can hold them), then hides keys.
    // Keys are hidden FIRST, on the original text: an escape inside a key (a soft hyphen) would otherwise stop the redactor from seeing it.
    const out = (s: string) => io.stdout.write(showText(redactor.redact(s), { lines: true }) + '\n');
    const err = (s: string) => io.stderr.write(showText(redactor.redact(s), { lines: true }) + '\n');
    const commands = await loadCommands(commandsDir);
    const booleans = [...new Set([...commands.values()].flatMap((k) => k.booleans ?? []))];
    const listed = [...new Set([...commands.values()].flatMap((k) => k.lists ?? []))];
    const usage = usageOf(commands);
    const base = { io, home, dir, mods, redactor, cwd: io.cwd ?? process.cwd(), out, err, usage: () => { err(usage); return 1; },
      // The one scrubbed env of every child a command starts, worked out when the child starts.
      children: shellEnvFrom(mods, io.env, redactor.has) };
    const ctx = (rest: string[]): CliCtx => ({ ...base, argv, ...parseArgs(rest, booleans, listed) });

    // No word: the bare command. A command word: that command. Else a prompt for `ask`, except one lone plain word (a typo), which gets usage.
    const first = argv[0];
    const named = argv.length === 0 ? commands.get('') : first ? commands.get(first) : undefined;
    if (named) return await named.run(ctx(argv.slice(1)));
    const lone = argv.length === 1 && !first!.includes(' ') && /^-?-?[a-z][a-z-]*$/.test(first!);
    const ask = commands.get('ask');
    if (lone || !ask) {
      err(usage);
      err(ASK_HINT);
      return 1;
    }
    return await ask.run(ctx(argv));
  } catch (e) {
    // The entry point prints a rejection's message; it must not carry a key.
    throw new Error(redactor.redact(e instanceof Error ? e.message : String(e)));
  } finally {
    mods.dispose();
  }
}

// argv[1] is not always a path (a packaged app gets its first flag there): a name that does not resolve is not this file.
const isEntry = (): boolean => {
  try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; }
};
/** `reins cron list | head -1`: the reader closed the pipe. Every command writes through io.stdout, so one handler covers them all. */
export function ignoreEpipe(out: NodeJS.WritableStream): void {
  // EIO: a closed terminal on macOS or Linux. EOF: a Windows pipe.
  out.on('error', (e: NodeJS.ErrnoException) => { if (!['EPIPE', 'EIO', 'EOF'].includes(e.code ?? '')) throw e; });
}

if (isEntry()) {
  ignoreEpipe(process.stdout);
  ignoreEpipe(process.stderr);   // W58: the parent that held the pipe ended; the next line must not stop the server
  main(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin, env: process.env, fetch: globalThis.fetch, tty: process.stdin.isTTY === true }).then(
    (code) => { process.exitCode = code; },
    (e) => { process.stderr.write(`reins: ${e?.message ?? e}\n`); process.exitCode = 1; }
  );
}
