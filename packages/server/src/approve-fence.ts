// M7 T1: the fence rule table of an `approve: "fence"` parallel run. A tool request is answered `y` only when its shape is on the list below;
// anything else is undefined, which the session leaves as a card for a human. Default deny. Not a sandbox: an approved test or lint run
// executes code the agent wrote in its own folder.
import path from 'node:path';
import type { ToolRequest } from '@reins/core';
import { confine } from './loop/paths.js';

export const DENY_AGENT = 'n Reins tools are off in this fenced parallel run; carry on with the plan and the code.';
/** The owner's rule: a fenced run never waits on a card. A request off the list is refused with these words and the agent carries on. */
export const DENY_OFF = 'n Not allowed in a fenced parallel run: only the file tools inside the task folder and the test, lint and typecheck commands are. Use the test command and carry on.';
/** The same for the CLI's --yes on one chat. */
export const DENY_CHAT = 'n Not allowed with --yes: only the file tools inside this folder and a short list of check commands are. Carry on without it.';

/** With auto-approve on, a fenced task's git is held to the safe shapes: the copy shares branches, refs and the stash with the main repo. */
export const DENY_GIT = 'n Not needed: Reins saves your work in git itself when the task is done. Do not run git add or git commit; carry on and stop when your tests pass.';
export const DENY_BRANCH = DENY_GIT;
/** The words for a refused command: a refused git part gets the "Reins saves it" words, so the agent never reads "blocked". */
export const denyFor = (command: string, other: string, cwd: string, home: string): string => {
  const c = typeof command === 'string' ? splitChain(command) : null;
  // Only a git part that is itself refused (a read-only `git status` next to a refused `cat` keeps the plain words).
  return (c ? c.parts.some((p) => GIT_PROGRAM.test(p) && !savePart(p) && !shellOk(p.trim(), cwd, home)) : /\bgit\b/i.test(String(command))) ? DENY_GIT : other;
};

type Chain = { parts: string[]; seps: string[] };
/** Splits at `&&`, `||`, `|`, `&`, `;` and newlines outside quotes. null: an open quote. */
function splitChain(command: string): Chain | null {
  const parts: string[] = [];
  const seps: string[] = [];
  let cur = '';
  let q = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (q) { if (ch === q) q = ''; cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '&' && command[i - 1] === '>') { cur += ch; continue; } // `2>&1` is one word, not a separator
    if (/[;|&\r\n]/.test(ch)) {
      let s = ch;
      while (i + 1 < command.length && /[;|&\r\n]/.test(command[i + 1]!)) s += command[++i];
      parts.push(cur); seps.push(s); cur = '';
      continue;
    }
    cur += ch;
  }
  if (q) return null;
  parts.push(cur);
  return { parts, seps };
}

/** Words of one part: split at spaces outside quotes, the quotes dropped. null on an unquoted `<` or `>`. */
function words(part: string): string[] | null {
  const out: string[] = [];
  let cur = '';
  let has = false;
  let q = '';
  for (const ch of part) {
    if (q) { if (ch === q) q = ''; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (ch === '<' || ch === '>') return null;
    if (/\s/.test(ch)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += ch;
  }
  if (has || cur) out.push(cur);
  return out;
}

const GIT_IDENT = /^user\.(?:name|email)=/;
const addPath = (t: string) => !t.startsWith('-') && !t.startsWith('~') && !t.includes(':') && !t.startsWith('/') && !t.startsWith('\\') && !t.replace(/\\/g, '/').split('/').includes('..');

/** One `git add` or `git commit` that saves work (spec D1b). */
function saveOne(w: string[]): boolean {
  let i = 1;
  while (w[i] === '-c') { if (!GIT_IDENT.test(w[i + 1] ?? '')) return false; i += 2; }
  const verb = w[i++];
  const rest = w.slice(i);
  if (verb === 'add') return rest.length > 0 && rest.every((t) => t === '-A' || t === '--all' || addPath(t));
  if (verb !== 'commit') return false;
  for (let k = 0; k < rest.length; k++) {
    const t = rest[k]!;
    if (t === '--allow-empty') continue;
    if (!/^-[aqm]+$/.test(t)) return false;
    if (t.includes('m')) { if (!t.endsWith('m') || k + 1 >= rest.length) return false; k++; } // the message is the next word
  }
  return true;
}

const PIPE_END = /^\s*(?:Select-Object -(?:First|Last) \d+|(?:tail|head) -\d+)\s*$/;
const FILTER_FLAG = /^[-/](?:i|v|n|c|E|I|V|N|SimpleMatch|NotMatch|CaseSensitive)$/;
/** A read-only filter at the end of a pipe: it reads the pipe, never a file (one pattern, no path), so it can only shorten the output. */
const filterOk = (p: string): boolean => {
  if (PIPE_END.test(p)) return true;
  const w = words(p);
  if (!w || !/^(?:Select-String|grep|findstr)$/i.test(w[0] ?? '')) return false;
  const rest = w.slice(1).filter((t) => !FILTER_FLAG.test(t));
  return rest.length === 1 && w.length - 1 - rest.length <= 3;
};
const savePart = (p: string): boolean => { const w = words(p.replace(/\s2>&1\s*$/, '')); return w !== null && w[0] === 'git' && saveOne(w); };

/** `git add` and `git commit` that only save the work, as a chain of them joined by `&&` or `;`, each part with a trailing `2>&1`, the chain with a trailing pipe to Select-Object, tail or head.
 * `other`: a check for a part that is not git (the run's test commands). `$` and backticks are refused anywhere (they expand inside double quotes), so are any other `|`, `&`, `>`, `<` outside the message. */
export function gitSaveOk(command: string, other?: (part: string) => boolean): boolean {
  try {
    if (typeof command !== 'string' || /[$`]|\\["']|''|""/.test(command)) return false;
    const c = splitChain(command.trim());
    if (!c) return false;
    return c.parts.every((p, i) => {
      const sep = i === 0 ? '' : c.seps[i - 1]!;
      if (sep === '|') return filterOk(p);
      if (sep !== '' && sep !== '&&' && sep !== ';') return false;
      return savePart(p) || (other !== undefined && other(p.trim()));
    });
  } catch {
    return false;
  }
}

const GIT_PROGRAM = /^[\s({&]*(?:\S*[\\/])?git(?:\.exe)?(?=\s|$)/i;
/** True when every part of the command whose program is `git` saves work or is one of the read-only shapes. A command with no git part is true. */
export function gitSafe(command: string, cwd: string, home: string): boolean {
  try {
    const c = splitChain(command);
    if (!c) return !/\bgit\b/i.test(command);
    return c.parts.every((p) => !GIT_PROGRAM.test(p) || savePart(p) || shellOk(p.trim(), cwd, home));
  } catch {
    return false;
  }
}

const PROTECTED = new Set(['.claude', '.git', '.mcp.json']);

/** A string path whose REAL path is inside `cwd`, not under the Reins home, and not through a protected name. Never throws. */
function inside(p: unknown, cwd: string, home: string): boolean {
  if (typeof p !== 'string') return false;
  try {
    const c = confine(p, { cwd, home });
    if (!c.ok || !c.inside) return false;
    return !path.relative(c.root, c.abs).split(/[\\/]/).some((part) => PROTECTED.has(part.toLowerCase()));
  } catch {
    return false;
  }
}

/** `exact`: whole commands that always pass (the run's confirmed gate and install). */
export interface FenceExtra { exact?: string[] }
type Rule = (input: Record<string, unknown>, cwd: string, home: string, extra?: FenceExtra) => string | undefined;
const yes = (b: boolean) => (b ? 'y' : undefined);
const filePath = (key: string): Rule => (i, cwd, home) => yes(inside(i[key], cwd, home));
const optPath: Rule = (i, cwd, home) => yes(i.path === undefined || inside(i.path, cwd, home));
const shell: Rule = (i, cwd, home, extra) => yes(typeof i.command === 'string' && (shellOk(i.command, cwd, home, extra) || gitSaveOk(i.command, (p) => shellOk(p, cwd, home, extra))));

const RULES: Record<string, Rule> = {
  Read: filePath('file_path'),
  Write: filePath('file_path'),
  Edit: filePath('file_path'),
  MultiEdit: filePath('file_path'),
  NotebookEdit: filePath('notebook_path'),
  Grep: optPath, // `pattern` is a regex, not a path
  Glob: (i, cwd, home) => {
    const p = i.pattern;
    if (typeof p !== 'string' || p.includes('..') || /^[\\/~]/.test(p) || p.includes(':')) return undefined;
    return optPath(i, cwd, home);
  },
  Bash: shell,
  PowerShell: shell,
};

/** 'y', a 'n <reason>' answer, or undefined: leave it a card. `home` = the Reins folder (refused by confine). */
export function fenceAnswer(r: ToolRequest, cwd: string, home: string, extra?: FenceExtra): string | undefined {
  try {
    if (r.reason !== undefined) return undefined; // Reins asked on purpose (the real path is outside): a human decides
    if (typeof r.tool !== 'string') return undefined;
    const rule = Object.prototype.hasOwnProperty.call(RULES, r.tool) ? RULES[r.tool] : undefined;
    if (!rule || r.input === null || typeof r.input !== 'object') return undefined;
    const input = r.input as Record<string, unknown>;
    return rule(input, cwd, home, extra);
  } catch {
    return undefined;
  }
}

// One row per whole-command shape. `words`: the fixed leading tokens (a RegExp row matches one token). `flags`: the `-` tokens it takes;
// `-N` is `-<digits>`, `-p` takes one path after it. `paths`: whether bare tokens (checked as paths) follow; `min`: how many at least.
interface Shape { words: Array<string | RegExp>; paths: boolean; flags: string[]; min?: number }
const SHAPES: Shape[] = [
  { words: ['node', 'node_modules/vitest/vitest.mjs', 'run'], paths: true, min: 1, flags: [] },
  { words: ['node', 'node_modules/eslint/bin/eslint.js'], paths: true, min: 1, flags: [] },
  { words: ['node', 'node_modules/typescript/bin/tsc', '--noEmit'], paths: false, flags: ['-p'] },
  { words: ['npm', 'test'], paths: false, flags: [] },
  { words: ['npm', 'test', '--'], paths: true, min: 1, flags: [] },
  { words: ['npm', 'run', 'test'], paths: false, flags: [] },
  // Node's own test runner on files inside the folder: the same trust as `npm test` (which runs the project's script) and `vitest run`
  { words: ['node', '--test'], paths: true, flags: [] },
  { words: ['npm', 'run', 'typecheck'], paths: false, flags: [] },
  { words: ['npm', 'run', 'lint'], paths: false, flags: [] },
  { words: ['npm', 'run', 'selfcheck'], paths: false, flags: [] },
  { words: ['npx', 'vitest', 'run'], paths: true, min: 1, flags: [] },
  { words: ['npx', 'eslint'], paths: true, min: 1, flags: [] },
  { words: ['node', /^scripts\/[A-Za-z0-9_-]+\.selfcheck\.mjs$/], paths: false, flags: [] },
  { words: ['git', 'status'], paths: false, flags: ['--short'] },
  { words: ['git', 'diff'], paths: true, flags: ['--stat'] },
  { words: ['git', 'log', '--oneline'], paths: false, flags: ['-N'] },
  { words: ['git', 'rev-parse', '--short', 'HEAD'], paths: false, flags: [] },
];

/** A path token of a shell command: the file tools' `inside`, no `..` part (`\` counts as `/` on every platform), no leading `~` or `\\`, no leading `/` on Windows (MSYS and UNC spellings; elsewhere an absolute path goes through `inside`), a `:` only as `X:\` or `X:/`. */
function pathToken(t: string, cwd: string, home: string): boolean {
  if (t.replace(/\\/g, '/').split('/').includes('..') || t.startsWith('~') || t.startsWith('\\\\')) return false;
  if (process.platform === 'win32' && t.startsWith('/')) return false;
  if (t.includes(':') && !/^[A-Za-z]:[\\/]/.test(t)) return false;
  return inside(t, cwd, home);
}

function matches(s: Shape, tokens: string[], cwd: string, home: string): boolean {
  const fixed = tokens.map((t) => t.replace(/\\/g, '/'));
  if (tokens.length < s.words.length) return false;
  if (!s.words.every((w, i) => (typeof w === 'string' ? fixed[i] === w : w.test(fixed[i]!)))) return false;
  const rest = tokens.slice(s.words.length);
  let paths = 0;
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]!;
    if (t.startsWith('-')) {
      if (s.flags.includes(t)) {
        if (t === '-p' && !(i + 1 < rest.length && pathToken(rest[++i]!, cwd, home))) return false;
      } else if (!(s.flags.includes('-N') && /^-\d+$/.test(t))) return false;
    } else if (!s.paths || !pathToken(t, cwd, home)) return false;
    else paths++;
  }
  return paths >= (s.min ?? 0);
}

/** Whole-command shapes, default deny (spec 4A steps 1 to 5). */
export function shellOk(command: string, cwd: string, home: string, extra?: FenceExtra): boolean {
  try {
    if (typeof command !== 'string') return false;
    if (extra?.exact?.includes(command.trim())) return true;
    // An `A && B` chain passes when every part does; `cd <path inside>` is a part.
    return command.split(' && ').every((part) => {
      // Strip at the very end only: a pipe to Select-Object, tail or head, then the stderr merge. Nothing else is stripped.
      const c = part.replace(/ \| (?:Select-Object -(?:First|Last) \d+|(?:tail|head) -\d+)$/, '').replace(/ 2>&1$/, '');
      if (!/^[A-Za-z0-9 _./\\:=,@+-]+$/.test(c)) return false;
      const tokens = c.split(' ');
      if (tokens.includes('')) return false; // two spaces in a row, or a space at either end
      if (tokens[0] === 'cd') return tokens.length === 2 && pathToken(tokens[1]!, cwd, home);
      return SHAPES.some((s) => matches(s, tokens, cwd, home));
    });
  } catch {
    return false;
  }
}

/** The playbook trust list: every line is `npm test`, `tests pass`, or passes shellOk. */
export function fenceTrusts(commands: string[], cwd: string, home: string): boolean {
  return commands.every((c) => c === 'npm test' || c === 'tests pass' || shellOk(c, cwd, home));
}
