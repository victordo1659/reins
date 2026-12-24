#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { showText } from '@reins/core';
import { loadCommands, type CliCommand, type Io } from './cli-command.js';
import { redactEnvNames, redactLogins, shellEnvFrom, startMods } from './engines.js';
import { Redactor } from './secrets.js';

interface Args { pos: string[]; flags: Record<string, string | true>; lists: Record<string, string[]>; help?: true; bad?: string }

/**
 * Split argv into positionals and the --flags this command declares: `--name value` or `--name=value`; a boolean takes no word.
 * `help`: --help was asked. `bad`: words about a flag it does not know; the command must not run.
 */
function parseArgs(argv: string[], k: CliCommand): Args {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  const lists: Record<string, string[]> = {};
  const isHelp = (i: number) => argv[i] === '--help' || (i === 0 && argv[i] === '-h');
  if (k.raw?.includes(argv[0] ?? '')) return { pos: [argv[0]!], flags, lists, ...(isHelp(1) ? { help: true } : {}) };
  const nameOf = (a: string) => a.slice(2).split('=', 1)[0]!;
  const isFlag = (a: string) => /^--([a-z][a-z-]*(=|$)|$)/.test(a);
  let bad: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }   // a lone `--` ends the flags: the rest is the prompt
    if (isHelp(i)) return { pos, flags, lists, help: true };
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const name = nameOf(a);
    const inline = a.includes('=') ? a.slice(a.indexOf('=') + 1) : undefined;
    // `--` and a word that looks like a flag are never a value: `--goal --yes` is a goal with no text, and yes. `--goal=--yes` says it is one.
    const value = () => { const next = argv[i + 1]; return inline ?? (next === undefined || isFlag(next) ? '' : argv[++i]!); };
    if (k.booleans?.includes(name)) {
      if (inline === undefined || inline === 'true') flags[name] = true;
      else if (inline === 'false') delete flags[name];
      else bad ??= `--${name} takes no value.`;
    } else if (k.lists?.includes(name)) (lists[name] ??= []).push(value());
    else if (k.values?.includes(name)) flags[name] = value();
    else bad ??= `Unknown flag --${name}. Nothing was done.`;
  }
  return { pos, flags, lists, ...(bad ? { bad } : {}) };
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
    const usage = usageOf(commands);
    if (argv[0] === '--help' || argv[0] === '-h') { out(usage); return 0; }
    const base = { io, home, dir, mods, redactor, cwd: io.cwd ?? process.cwd(), out, err, usage: () => { err(usage); return 1; },
      // The one scrubbed env of every child a command starts, worked out when the child starts.
      children: shellEnvFrom(mods, io.env, redactor.has) };
    const start = async (k: CliCommand, rest: string[]): Promise<number> => {
      const { help, bad, ...args } = parseArgs(rest, k);
      const own = ['usage:', ...k.usage].join('\n');
      if (help) { out(own); return 0; }
      if (bad) { err(`${bad}\n${own}`); return 1; }
      return await k.run({ ...base, argv, ...args });
    };

    // No word: the bare command. A command word: that command. Else a prompt for `ask`, except one lone plain word (a typo), which gets usage.
    const first = argv[0];
    const named = argv.length === 0 ? commands.get('') : first ? commands.get(first) : undefined;
    if (named) return await start(named, argv.slice(1));
    const lone = argv.length === 1 && !first!.includes(' ') && /^-?-?[a-z][a-z-]*$/.test(first!);
    const ask = commands.get('ask');
    if (lone || !ask) {
      err(usage);
      err(ASK_HINT);
      return 1;
    }
    return await start(ask, argv);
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
