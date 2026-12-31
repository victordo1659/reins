// Runs the script of a scheduled job: one file, no arguments, by the program for its kind. It starts, reads and ends the program as the agent's shell
// does (loop/shell.ts): under the holder, so the whole tree goes on a limit, a stop or the end of the server, with the key-free env and each stream redacted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { chooseShell, Collector } from './loop/shell.js';
import { killTree, spawnHeld, stopHeld } from './proc.js';
import { envGet } from './secrets.js';

export interface JobScript {
  file: string; cwd: string; ms: number; signal: AbortSignal;
  env(): NodeJS.ProcessEnv;
  redactStream(): { push(text: string): string; end(): string };
}
/** `text`: what it printed (stdout) when it went well, else the end of both streams. */
export interface ScriptEnd { ok: boolean; text: string; why?: string }

/** After the script exits, how long its pipes get to drain before a child that holds them open is let go. */
const DRAIN_MS = 1000;
/** How much of the end of each stream a failure tells. */
const END = 1500;
export const KINDS = 'a script is a .sh, .py, .js, .mjs, .cjs or .ps1 file.';
export const isScript = (file: string): boolean => /\.(sh|py|[cm]?js|ps1)$/i.test(file);

/** The program for a script and its arguments, by absolute path only, or why there is none. */
export function programFor(file: string, env: NodeJS.ProcessEnv, o: { platform?: NodeJS.Platform; exists?: (p: string) => boolean; sysRoot?: string } = {}): { file: string; args: string[]; msys?: boolean } | { error: string } {
  const { platform = process.platform, exists = fs.existsSync, sysRoot = process.env.SystemRoot ?? 'C:\\Windows' } = o;
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const get = (name: string) => envGet(env, name, platform);
  // A relative entry would find a program in the job's folder. The Store's folder holds stubs, and its bash is WSL's.
  const dirs = [...(get('PATH') ?? '').split(P.delimiter).map((d) => d.replace(/^"|"$/g, '')), ...(win ? [] : ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin'])]
    .filter((d) => P.isAbsolute(d) && !/[\\/]WindowsApps[\\/]?$/i.test(d));
  const onPath = (...names: string[]) => dirs.flatMap((d) => names.map((n) => P.join(d, win ? `${n}.exe` : n))).find(exists);
  const kind = P.extname(file).toLowerCase();
  if (kind === '.sh') {
    if (!win) {
      const sh = chooseShell(platform, exists, sysRoot);
      return sh ? { file: sh.file, args: [file] } : { error: 'A .sh script needs bash or sh, and none was found.' };
    }
    // Only a bash in a folder of Git: the one in System32 is WSL, another system with other paths.
    const usual = [['ProgramFiles', 'Git'], ['ProgramW6432', 'Git'], ['ProgramFiles(x86)', 'Git'], ['LOCALAPPDATA', 'Programs\\Git']].flatMap(([name, under]) => { const d = get(name!); return d && P.isAbsolute(d) ? [P.join(d, under!)] : []; });
    const found = dirs.filter((d) => exists(P.join(d, 'git.exe'))).map((d) => d.replace(/[\\/]+$/, '').replace(/[\\/](cmd|((mingw|ucrt|clangarm)\d\d[\\/])?bin)$/i, ''));
    const bash = [...usual, ...found].map((r) => P.join(r, 'bin', 'bash.exe')).find(exists);
    return bash ? { file: bash, args: [file.replace(/\\/g, '/')], msys: true } : { error: 'A .sh script needs Git Bash, and Git for Windows was not found.' };
  }
  if (kind === '.py') {
    const py = win ? onPath('python', 'python3') : onPath('python3', 'python');
    return py ? { file: py, args: [file] } : { error: 'A .py script needs Python, and none was found on PATH.' };
  }
  if (/^\.[cm]?js$/.test(kind)) {
    const node = onPath('node');
    return node ? { file: node, args: [file] } : { error: `A ${kind} script needs Node.js, and none was found on PATH.` };
  }
  if (kind === '.ps1') {
    const ps = win ? chooseShell(platform, exists, sysRoot)?.file : onPath('pwsh');
    if (!ps) return { error: 'A .ps1 script needs PowerShell, and none was found.' };
    // Bypass: Windows runs no .ps1 file as it comes, and a person chose this one. UTF-8 out, as in the agent's shell. PowerShell takes curly quotes for quotes.
    // `$?` is false when the script gave its own exit code; the code of a program inside it alone is not the script's.
    const quoted = `'${file.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
    return { file: ps, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding;& ${quoted};if(!$? -and $LASTEXITCODE){exit $LASTEXITCODE};exit 0`] };
  }
  return { error: `A${KINDS.slice(1)}` };
}

/** Never throws. An abort answers at once, while the tree is being ended. */
export function runJobScript(o: JobScript): Promise<ScriptEnd> {
  const no = (why: string): ScriptEnd => ({ ok: false, why, text: '' });
  return new Promise((resolve) => {
    let held: ReturnType<typeof spawnHeld>;
    try {
      const env = o.env();
      const program = programFor(o.file, env);
      if ('error' in program) return resolve(no(program.error));
      // Python writes to a pipe in the code page of Windows, and stops at the first letter that has none.
      held = spawnHeld({ ...program, sweep: true, noWindow: true }, { cwd: o.cwd, env: { ...env, ...(/\.py$/i.test(o.file) ? { PYTHONIOENCODING: 'utf-8' } : {}) } });
    } catch (e) {
      return resolve(no(`The script could not be started: ${e instanceof Error ? e.message : String(e)}`));
    }
    const { child } = held;
    try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it ended already, or the system says no */ }
    const streams = [child.stdout, child.stderr].map((from) => ({ from, dec: new StringDecoder('utf8'), red: o.redactStream(), all: new Collector() }));
    let finished = false;
    let drain: ReturnType<typeof setTimeout> | undefined;
    const done = (why?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(limit);
      clearTimeout(drain);
      o.signal.removeEventListener('abort', onAbort);
      for (const s of streams) { s.from.destroy(); s.all.add(s.red.push(s.dec.end())); s.all.add(s.red.end()); }
      if (why === undefined) return resolve({ ok: true, text: streams[0]!.all.shape((n) => `[Reins left out ${n} characters here.]`) });
      resolve({ ok: false, why, text: streams.map((s) => s.all.tail.slice(-END).trim()).filter(Boolean).join('\n') });
    };
    const kill = (why: string) => { child.once('close', stopHeld(held, o.env)); done(why); };
    const onAbort = () => kill('The script was stopped.');
    const limit = setTimeout(() => kill('The script ran over its time limit and was stopped.'), o.ms);
    for (const s of streams) {
      s.from.on('data', (b: Buffer) => { if (!finished) s.all.add(s.red.push(s.dec.write(b))); });
      s.from.on('error', () => { if (!finished) kill('The output of the script could not be read.'); });
    }
    child.stdin.on('error', () => {});
    child.stdin.end();
    const ended = (code: number | null) => done(code === 0 ? undefined : `The script ended with exit code ${code ?? 'unknown'}.`);
    child.on('error', (e) => done(`The script could not be started: ${e.message}`));
    child.on('exit', (code) => {
      // What the script left running goes now, as at a stop. On Windows the holder did that; elsewhere it is the holder's process group.
      if (process.platform !== 'win32') killTree(child.pid);
      drain = setTimeout(() => ended(code), DRAIN_MS);
    });
    child.on('close', ended);
    if (o.signal.aborted) onAbort(); else o.signal.addEventListener('abort', onAbort, { once: true });
  });
}
