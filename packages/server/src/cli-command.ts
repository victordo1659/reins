import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import type { Mods } from './mods/types.js';
import type { Redactor } from './secrets.js';

export interface Io {
  stdout: Writable;
  stderr: Writable;
  stdin: Readable;
  env: NodeJS.ProcessEnv;
  stop?: Promise<void>;
  open?: (url: string) => void;
  /**
   * W48 final review B6: `serve` hands the in-process auto park here once it serves. Calling it writes park.json and
   * parks before it returns (no HTTP round trip), for an OS event that may end the process right after its handler.
   */
  onPark?: (park: () => void) => void;
  /** Only the process entry point sets it, so no test reaches the network. */
  fetch?: typeof fetch;
  /** The entry point: process.stdin.isTTY === true. */
  tty?: boolean;
  /** Default process.on('SIGINT', h); returns the off. Tests send Ctrl-C through it. */
  onInterrupt?: (h: () => void) => () => void;
  /** The folder the command works in; default process.cwd(). Tests pass a temp folder. */
  cwd?: string;
}

export interface CliCtx {
  pos: string[];
  flags: Record<string, string | true>;
  /** The values of each flag the command lists in `lists`, in the order given. */
  lists?: Record<string, string[]>;
  argv: string[];
  io: Io;
  home: string;
  dir: string;
  mods: Mods;
  redactor: Redactor;
  /** The folder to work in: io.cwd, else process.cwd(). Commands never read process.cwd() themselves. */
  cwd: string;
  out(s: string): void;
  err(s: string): void;
  /** Prints USAGE on stderr and returns 1: for a command whose own words are missing. */
  usage(): number;
  children: () => NodeJS.ProcessEnv;
}

export interface CliCommand {
  /** The first word; '' is the bare `reins`. */
  name: string;
  /** Its USAGE lines, in order. */
  usage: string[];
  /** Its place in USAGE. */
  order: number;
  /** Flags that take one value; given twice, the last one counts. A flag in none of `booleans`, `values` and `lists` is an error, and the command does not run. */
  values?: string[];
  /** Flags that take no value. */
  booleans?: string[];
  /** Flags that may repeat: each one's values are all kept (`ctx.lists`), not only the last. */
  lists?: string[];
  /** First words of this command that are followed by another program's command line: its flags are not ours, so the command reads `ctx.argv` itself. */
  raw?: string[];
  run(c: CliCtx): Promise<number>;
}

/** Every `.js` or `.ts` file in `dir` (not `.d.ts`) must export one `command`; a missing one or a repeated name throws. */
export async function loadCommands(dir: string): Promise<Map<string, CliCommand>> {
  const found = new Map<string, CliCommand>();
  const files = fs.readdirSync(dir).filter((f) => /\.(js|ts)$/.test(f) && !f.endsWith('.d.ts')).sort();
  for (const f of files) {
    const command = ((await import(pathToFileURL(path.join(dir, f)).href)) as { command?: CliCommand }).command;
    if (!command) throw new Error(`cli/${f} exports no command.`);
    if (found.has(command.name)) throw new Error(`cli/${f}: the command "${command.name}" is already defined.`);
    found.set(command.name, command);
  }
  return found;
}
