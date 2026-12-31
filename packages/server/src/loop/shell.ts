// The loop's shell tool (spec 4.2, 4.3, 8.3, 8.4): its own spawn, never `runCommand` (cmd.exe, a 200-line tail, no kill of the tree).
// Windows: a fixed bootstrap (of PowerShell, or of Git Bash when Settings say so) reads the command from stdin and runs it as ONE script. POSIX: `bash -c`, else `sh -c`, in its own process group.
// The shell is always started by an absolute path. The env comes from the host, worked out once per command; the only `process.env` read here is
// SystemRoot, to find the Windows folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { BgChat } from '../mods/types.js';
import { spawnHeld, stopHeld } from '../proc.js';
import { HOME_CLOSED } from './paths.js';
import type { ToolOut } from './tools.js';

export interface ShellCtx {
  cwd: string;
  /** Works out the env the child gets, once per command. Undefined: the host has none that is safe, and nothing is run. */
  env?: (() => NodeJS.ProcessEnv) | undefined;
  /** A new redactor for one output stream. Undefined: the output cannot be made safe, and nothing is run. */
  redactStream?: (() => { push(text: string): string; end(): string }) | undefined;
  platform: NodeJS.Platform;
  /** Windows only: the command runs in Git Bash, not in PowerShell (the setting `shell.windows` as it was when the chat first opened). */
  gitBash?: boolean | undefined;
  signal: AbortSignal;
  /** W49 T9: called for every chunk of output (the silence watch of the call). */
  alive?: (() => void) | undefined;
  redact: (text: string, max?: number) => string;
  redactAll: (text: string) => string;
  /** Whether a file exists (tests pass a fake to say that no shell is installed). */
  exists?: ((p: string) => boolean) | undefined;
  /** This chat's background registry. Undefined: a command that passes its limit is killed, and `background: true` runs in the foreground. */
  background?: BgChat | undefined;
  /** The chat's spill folder: where a background command's log goes. */
  outDir?: string | undefined;
}

export const DEFAULT_S = 120;
export const MAX_S = 600;
export const HEAD = 10_000;
export const TAIL = 20_000;
const LIMIT = HEAD + TAIL;
/** An output of up to this many characters is kept whole, for the file the engine writes; of a longer one only the head and the tail are. */
export const KEEP_WHOLE = 2_000_000;
/** After the shell exits, how long the pipes get to drain before a background child that holds them open is let go. */
export const DRAIN_MS = 200;
/** After a timeout kill, how long to wait for the exit before the call ends anyway. */
export const KILL_WAIT_MS = 1000;

export const NO_ENV_WORDS = 'Blocked by Reins: Reins has no safe environment to run a command in.';
export const NO_REDACT_WORDS = 'Blocked by Reins: Reins cannot hide keys in the output of this command.';
export const HOME_NAMED_WORDS = 'Blocked by Reins: this command names a file of Reins that holds keys, logins, or what the user trusts and forbids. The rest of its folder is open.';
export const NO_SHELL_WORDS = 'Cannot start the shell: no shell was found in the places Reins trusts.';
export const NO_GIT_BASH_WORDS = 'Cannot start the shell: Settings > Safety says Git Bash, but Git for Windows was not found in its usual folders. Nothing was run. Tell the user to install Git for Windows, or to choose PowerShell there and start a new chat.';
const NUL_WORDS = 'The command holds a NUL character, which would cut it short. Nothing was run.';

const fail = (text: string): ToolOut => ({ text, isError: true });

/** Seconds to wait: 1 to 600, 120 when it is not a number. The schema's maximum is advice; this is the enforcement. */
export const clampTimeout = (s: unknown): number => (typeof s === 'number' && Number.isFinite(s) ? Math.min(MAX_S, Math.max(1, s)) : DEFAULT_S);

const ci = (platform: NodeJS.Platform) => platform === 'win32' || platform === 'darwin';

// ---- the word scan (spec 4.3) -------------------------------------------------------------------------------------------------------
// ponytail: this only stops the plain mention of a closed file of the Reins home (paths.ts HOME_CLOSED). A command can still build the path at run time (variables, globs such as
// `.rei*` or `*.json`, 8.3 aliases, base64, a folder listing), and a shell can read anything the user can. The real guards are the approval
// (Task 13) and the key-free environment. Matching is case-insensitive on win32 and darwin, exact elsewhere; on win32 `\` and `/` are one
// separator, and a run of separators is one.

const realOrUndefined = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return undefined;
  }
};

/** Refused wherever they stand: these names are Reins' own enough. */
export const WORDS_FIXED = ['secrets.json', 'logins/'];

// Every pattern must stay linear in the length of the command: this runs before any approval, on text the model wrote, and a backtracking pattern
// would stall the server. `.reins` is a whole name (not `.reins-docs` or `x.reinsurance`; a dot after it is fine, Windows drops trailing dots).
const HOME_NAME = '(?<![\\w.-])\\.reins(?![\\w-])';
const HOME_VAR = /\$\{?(?:env:)?REINS_HOME\}?|%REINS_HOME%/gi;
// A closed name directly in the home, or as a word of its own (`cd ~/.reins; cat card-key`). `mods/browser` is neither.
const CLOSED_NAME = `(?:^|[\\s"'=(;|&>,]|\\.reins\\.?/|\\.\\.?/)(?:${HOME_CLOSED.map((n) => n.replace(/\./g, '\\.')).join('|')})(?![\\w-])`;

/** True when `command` names a closed file of the Reins home by one of the plain spellings. The other names count only next to a mention of the home. */
export function namesHome(command: string, o: { home: string; platform: NodeJS.Platform; gitBash?: boolean | undefined }): boolean {
  const fold = (s: string) => {
    const t = o.platform === 'win32' ? s.replace(/\\/g, '/') : s;
    return (ci(o.platform) ? t.toLowerCase() : t).replace(/\/+/g, '/');
  };
  const homes = [o.home, realOrUndefined(o.home)].filter((h): h is string => !!h).map((h) => fold(h.replace(/[\\/]+$/, ''))).filter((h) => h !== '');
  const git = o.platform === 'win32' && !!o.gitBash;
  // `c:/x` is `/c/x` in Git Bash too (longest spelling first, so none is left half replaced).
  if (git) homes.push(...homes.filter((h) => /^[a-z]:\//.test(h)).flatMap((h) => ['/proc/cygdrive/', '/cygdrive/', '/'].map((pre) => `${pre}${h[0]}${h.slice(2)}`)));
  const flags = ci(o.platform) ? 'i' : '';
  const [wild, home, closed] = ['secrets?[*?]', HOME_NAME, CLOSED_NAME].map((p) => new RegExp(p, flags)) as [RegExp, RegExp, RegExp];
  // Every spelling of the home becomes `.reins`, so one pattern reads them all.
  const seen = (t: string) => homes.reduce((s, h) => s.split(h).join('.reins'), t.replace(HOME_VAR, '.reins'));
  // The command as written, and with the characters a shell drops from a word (quotes, a backtick, a caret): s''ecrets.json is secrets.json.
  const bare = command.replace(/['"`^]/g, '');
  // Git Bash drops an unquoted `\` (and joins the lines at one that ends a line); the other two readings keep it as a separator.
  return [command, bare, ...(git ? [bare.replace(/\\(?:\r?\n|(.))/g, '$1')] : [])].map(fold).map(seen)
    .some((text) => WORDS_FIXED.some((n) => text.includes(n)) || wild.test(text) || (home.test(text) && closed.test(text)));
}

// ---- the output ---------------------------------------------------------------------------------------------------------------------

const isHigh = (c: string | undefined) => c !== undefined && c >= '\ud800' && c <= '\udbff';
const isLow = (c: string | undefined) => c !== undefined && c >= '\udc00' && c <= '\udfff';

/**
 * Keeps the first HEAD characters, a rolling tail (trimmed only when it doubles) and the total, of text that is ALREADY redacted, and the whole of it
 * up to KEEP_WHOLE. Memory is bounded whatever the output. A cut never splits a surrogate pair.
 */
export class Collector {
  head = '';
  tail = '';
  total = 0;
  /** The whole output; undefined once it is over KEEP_WHOLE. */
  whole: string | undefined = '';

  add(s: string) {
    if (s === '') return;
    this.total += s.length;
    if (this.whole !== undefined) this.whole = this.total <= KEEP_WHOLE ? this.whole + s : undefined;
    if (this.head.length < HEAD) this.head += s.slice(0, HEAD - this.head.length);
    this.tail += s;
    if (this.tail.length > 2 * TAIL) this.tail = this.tail.slice(-TAIL);
  }

  private cut(): { head: string; tail: string; lost: number } {
    const head = isHigh(this.head.at(-1)) ? this.head.slice(0, -1) : this.head;
    let tail = this.tail.slice(-TAIL);
    if (isLow(tail[0])) tail = tail.slice(1);
    return { head, tail, lost: this.total - head.length - tail.length };
  }

  /** What `shape` leaves out: the whole text when it was kept, else how many characters are gone. Nothing for an output that `shape` gives whole. */
  rest(end: (body: string) => string): Pick<ToolOut, 'full' | 'lost'> {
    if (this.total <= LIMIT) return {};
    return this.whole !== undefined ? { full: end(this.whole) } : { lost: this.cut().lost };
  }

  /** Over 30,000 characters: the head, the cut said (`note`), the tail. The tail is only trimmed past double its size, so up to 30,000 it holds everything. */
  shape(note = (lost: number) => `[Reins: ${lost} characters are not shown here and are not saved. Run the command again with its output narrowed (grep, head, sed -n), or send it to a file and Read that, before you rely on what is missing.]`): string {
    if (this.total <= LIMIT) return this.tail;
    const { head, tail, lost } = this.cut();
    // This text is what is seen when no file could be written, so the note says how to get at the cut part.
    return `${head}\n${note(lost)}\n${tail}`;
  }
}

const withLine = (out: string, line: string) => `${out}${out === '' || out.endsWith('\n') ? '' : '\n'}${line}`;

// ---- the shell ----------------------------------------------------------------------------------------------------------------------

/**
 * The fixed ASCII text given to Windows PowerShell with -Command (the user's command never goes on the command line): UTF-8 without a BOM for
 * output, all of stdin read as UTF-8 to the end, ONE script block made from it and run once. `-Command -` would run stdin statement by
 * statement (a multi-line block is skipped, a `throw` does not stop the next line) and read it in the console code page.
 * Exit status: `exit N` in the command is N and a terminating error or a text that does not parse is 1. Else the LAST statement decides: it
 * worked, 0; it failed, the program's code, or 1 for a cmdlet error (`$?` is read by a line added after the command; a command that cannot take
 * that line, such as `param()`, runs without it and the program's code is passed on). `Write-Error`, a silenced error, stderr with exit 0 and a
 * program PowerShell itself stopped (`| Select-Object -First`, code -1) are 0.
 * Still 0 (known limits): a failing program inside `& { }`, a function or `try/finally`, and `Start-Process`. A top-level `return` skips the
 * added line, so an earlier program's code can come out as the exit code. `findstr` with no match and `robocopy` codes are shown as they are,
 * also when a silenced cmdlet comes after (`robocopy a b; Remove-Item t -ea 0` with `t` missing gives robocopy's code).
 * The script never calls `exit` after the command: PowerShell 5.1 holds tables of plain objects back for a moment and `exit` threw them away
 * (and the error text after them). `SetShouldExit` sets the code and the script ends the normal way.
 * A command that holds a `throw` gets a wide console: the error text was wrapped at 119 characters, which cut a saved key in two, and the redactor
 * missed it. Only then, because a wide console pads some tables (Get-ChildItem) to its width; `squeeze` takes that padding out again.
 * Never a `try` around `& $sb`: in one, any small error ends the command. The command reads the variables of this script, so ours have `Reins` names.
 * ponytail: the error of a cmdlet (a missing file with a very long name) is still wrapped, and a key in it can be cut.
 */
export const BOOTSTRAP =
  '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$OutputEncoding=[Text.UTF8Encoding]::new($false);' +
  "$ReinsIn=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.UTF8Encoding]::new($false)).ReadToEnd();try{$ReinsSb=[scriptblock]::Create($ReinsIn+[char]10+';$global:ReinsOk=$?;$global:ReinsEap=$ErrorActionPreference')}catch{$ReinsSb=[scriptblock]::Create($ReinsIn)};if(!$ReinsSb){exit 1};" +
  "$Error.Clear();$global:LASTEXITCODE=0;if($ReinsSb.Ast.Find({$args[0] -is [Management.Automation.Language.ThrowStatementAst]},$true)){try{&{$u=$host.UI.RawUI;$b=$u.BufferSize;$b.Width=4000;$u.BufferSize=$b}}catch{}};& $ReinsSb;$c=$LASTEXITCODE;$x=0;$e=$Error[0];if($ReinsOk -or ($c -eq -1 -and $ReinsIn -match 'select.* -f')){}elseif($c){$x=$c}" +
  "elseif($ReinsOk -eq $false -and $e -and $ReinsEap -notmatch 'SilentlyContinue|Ignore' -and $e.FullyQualifiedErrorId -notlike 'NativeCommandError*' -and $e.InvocationInfo.Line -notmatch 'SilentlyContinue|-ea 0'){$x=1};" +
  'if($x){$host.SetShouldExit($x)}';

/**
 * The shell to start, by absolute path only: Windows PowerShell under SystemRoot, or bash, else sh, in the fixed system places. Undefined when
 * there is none (the caller fails; it never falls back to a bare name).
 */
export function chooseShell(platform: NodeJS.Platform, exists: (p: string) => boolean, sysRoot: string): { file: string; bootstrap: boolean } | undefined {
  if (platform === 'win32') {
    const file = path.win32.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return exists(file) ? { file, bootstrap: true } : undefined;
  }
  const file = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash', '/bin/sh', '/usr/bin/sh'].find(exists);
  return file ? { file, bootstrap: false } : undefined;
}

/**
 * Git for Windows' bash, by absolute path in the folders its installer uses. Never a bare name, and never `System32\bash.exe` or WindowsApps: those
 * are WSL, another computer as far as paths and programs go. `env` is this server's own, not the command's.
 */
export function findGitBash(exists: (p: string) => boolean = fs.existsSync, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return [[env.ProgramFiles], [env['ProgramFiles(x86)']], [env.LOCALAPPDATA, 'Programs']]
    .filter((p): p is string[] => !!p[0] && path.win32.isAbsolute(p[0]))
    .map((p) => path.win32.join(...p, 'Git', 'bin', 'bash.exe'))
    .find(exists);
}

/**
 * What Git Bash is given with -c. The command comes through stdin, as with PowerShell: on the command line Windows cuts it at 32,000 characters. `read`
 * is a builtin, so no program has to start for it, and it takes stdin to its end: the command finds its own stdin empty. Nothing read is a failure. With no language set, bash would count and cut text by bytes.
 */
const GIT_BASH_BOOTSTRAP = `[ -n "$LC_ALL$LC_CTYPE$LANG" ] || export LANG=C.UTF-8; IFS= read -r -d '' ReinsIn; [ -n "$ReinsIn" ] || exit 1; eval -- "$ReinsIn"`;

/**
 * Runs one command and gives its output (interleaved, head and tail kept) with `exit N` at the end. Never throws. The command runs under a holder
 * (`proc.ts`), so a hard kill of the server ends its tree too. An abort kills the whole tree. A timeout kills it too, unless the chat has a background
 * registry: then the command moves there (`detach`) and keeps running; `background: true` moves it at once. A command that ends in time never does.
 * ponytail: a background child that outlives the shell is not killed after a normal exit (the pipes are let go after 200 ms); a
 * persistent shell or job tools would be the way to own such children. The log of a command that moves at the limit starts with the 30,000 characters kept so far.
 */
export function runShell(input: { command: string; timeout?: number; background?: boolean }, ctx: ShellCtx): Promise<ToolOut> {
  if (!ctx.env) return Promise.resolve(fail(NO_ENV_WORDS));
  if (!ctx.redactStream) return Promise.resolve(fail(NO_REDACT_WORDS));
  if (typeof input.command !== 'string' || input.command.trim() === '') return Promise.resolve(fail('The command is empty.'));
  if (ctx.signal.aborted) return Promise.resolve(fail('Interrupted.'));
  let env: NodeJS.ProcessEnv;
  try {
    env = ctx.env();
  } catch {
    return Promise.resolve(fail(NO_ENV_WORDS));
  }
  const secs = clampTimeout(input.timeout);
  const exists = ctx.exists ?? fs.existsSync;
  const gitBash = ctx.platform === 'win32' && ctx.gitBash ? findGitBash(exists) : undefined;
  if (ctx.platform === 'win32' && ctx.gitBash && !gitBash) return Promise.resolve(fail(NO_GIT_BASH_WORDS));
  if (gitBash && input.command.includes('\0')) return Promise.resolve(fail(NUL_WORDS));
  const sh = gitBash ? { file: gitBash, bootstrap: false } : chooseShell(ctx.platform, exists, process.env.SystemRoot ?? 'C:\\Windows');
  if (!sh) return Promise.resolve(fail(NO_SHELL_WORDS));
  const make = ctx.redactStream;

  return new Promise<ToolOut>((resolve) => {
    const out = new Collector();
    let held: ReturnType<typeof spawnHeld>;
    let child: ReturnType<typeof spawnHeld>['child'];
    let finished = false;
    const canDetach = !!ctx.background && !!ctx.outDir;
    // Said at the end of a foreground run that asked for the background and could not have it.
    const noBg = input.background === true && !canDetach ? '(background is not available here)' : '';
    let timedOut = false;
    let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // ponytail: a secret that overlaps itself (a periodic value such as `aaaaaaaa`) can make the text a stream redactor holds back grow without
    // bound, and cost quadratic time, for a command that prints that pattern. Real API keys do not repeat; a bound belongs in secrets.ts `safeLength`.
    // Each stream is decoded and redacted on its own, so a key printed on one stream is whole to its redactor however the other one interleaves.
    const pipes: Array<{ dec: StringDecoder; red: ReturnType<typeof make> }> = [];

    const done = (result?: ToolOut) => {
      if (finished) return;
      finished = true;
      for (const t of timers) clearTimeout(t);
      ctx.signal.removeEventListener('abort', onAbort);
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      if (result) return resolve(result);
      for (const p of pipes) {
        out.add(p.red.push(p.dec.end()));
        out.add(p.red.end());
      }
      const last = timedOut ? `[timed out after ${secs} s]` : `exit ${exit?.code ?? exit?.signal ?? 'unknown'}`;
      const end = (t: string) => (noBg ? withLine(withLine(t, last), noBg) : withLine(t, last));
      resolve({ text: end(out.shape()), ...out.rest(end), ...(!timedOut && exit?.code === 0 ? {} : { isError: true }) });
    };
    // Hands the running command to the registry: the output so far goes to its log, the pipes stay open and keep feeding it, and this call lets go
    // (no abort listener, no timers, no later result). Everything below that checks `finished` is then quiet.
    const detach = (): { id: string; log: string; name: string } | undefined => {
      if (finished || !ctx.background || !ctx.outDir) return undefined;
      const name = input.command.trim().split(/\r?\n/)[0]!.slice(0, 80);
      const started = ctx.background.start({ kind: 'shell', name: ctx.redactAll(name), command: ctx.redactAll(input.command), cwd: ctx.cwd, outDir: ctx.outDir, held: { child, link: held.link, ...(held.graceMs ? { graceMs: held.graceMs } : {}), pipes, initial: out.shape(), env: helperEnv } });
      finished = true;
      for (const t of timers) clearTimeout(t);
      ctx.signal.removeEventListener('abort', onAbort);
      return { ...started, name };
    };
    // A kill helper is a new process: its env is worked out when it starts (a provider installed since the command began is seen), never reused.
    const helperEnv = (): NodeJS.ProcessEnv => {
      try { return ctx.env!(); } catch { return env; }
    };
    const onAbort = () => {
      if (held) child.once('close', stopHeld(held, helperEnv));
      done(fail('Interrupted.'));
    };

    try {
      held = spawnHeld({ file: sh.file, args: sh.bootstrap ? ['-NoProfile', '-NonInteractive', '-Command', BOOTSTRAP] : ['-c', gitBash ? GIT_BASH_BOOTSTRAP : input.command], noWindow: true, ...(gitBash ? { msys: true } : {}) }, { cwd: ctx.cwd, env });
      child = held.child;
      // A build or a test run must not slow the person's own programs. Set on the holder before it starts the shell; what they start inherits it.
      try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it ended already, or the system says no */ }
    } catch (e) {
      return resolve(fail(`Cannot start the shell: ${ctx.redactAll(e instanceof Error ? e.message : String(e))}`));
    }
    child.on('error', (e) => done(fail(`Cannot start the shell: ${ctx.redactAll(e.message)}`)));
    // The padding of a wide console (see BOOTSTRAP): a long run of spaces becomes two.
    const squeeze = sh.bootstrap && /\bthrow\b/i.test(input.command) ? (t: string) => t.replace(/ {200,}/g, '  ') : (t: string) => t;
    for (const stream of [child.stdout, child.stderr]) {
      const dec = new StringDecoder('utf8');
      const raw = dec.write.bind(dec);
      dec.write = (b: Buffer) => squeeze(raw(b));
      const pipe = { dec, red: make() };
      pipes.push(pipe);
      stream?.on('data', (b: Buffer) => {
        ctx.alive?.();
        if (!finished) out.add(pipe.red.push(pipe.dec.write(b)));
      });
      // A pipe that breaks ends the call with a plain result; what the command is still doing cannot be seen any more, so its tree is stopped.
      stream?.on('error', (e) => {
        if (finished) return;
        child.once('close', stopHeld(held, helperEnv));
        done(fail(`The output of the command could not be read: ${ctx.redactAll(e.message)}`));
      });
    }
    child.stdin?.on('error', () => {});
    child.stdin?.end(sh.bootstrap || gitBash ? input.command : undefined);
    child.on('exit', (code, signal) => {
      if (finished) return;
      exit = { code, signal };
      timers.push(setTimeout(() => done(), DRAIN_MS));
    });
    child.on('close', () => done());
    timers.push(
      setTimeout(() => {
        const moved = detach();
        if (moved) {
          const last = out.tail.slice(-2000);
          return resolve({ text: `Still running after ${secs} s, so it moved to the background as ${moved.id}. Output so far (last lines):\n${last}${last === '' || last.endsWith('\n') ? '' : '\n'}Output goes to ${moved.log}. You get a message when it ends.` });
        }
        timedOut = true;
        child.once('close', stopHeld(held, helperEnv));
        // The tree is gone; if the exit event still does not come, do not wait for it for ever.
        timers.push(setTimeout(() => done(), KILL_WAIT_MS));
      }, secs * 1000),
    );
    if (ctx.signal.aborted) return onAbort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    if (input.background === true) {
      const moved = detach();
      if (moved) resolve({ text: `Started in the background as ${moved.id}: ${ctx.redactAll(input.command)}. Output goes to ${moved.log}. You get a message when it ends; meanwhile do other work or end your turn. To list or stop it, use reins_background (reins_call works without a load).` });
    }
  });
}
