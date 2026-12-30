// M7 T1: the fence rule table of an `approve: "fence"` parallel run. A tool request is answered `y` only when its shape is on the list below;
// anything else is undefined, which the session leaves as a card for a human. Default deny. Not a sandbox: an approved test or lint run
// executes code the agent wrote in its own folder.
import path from 'node:path';
import { msysPath, type ToolRequest } from '@reins/core';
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
export const denyFor = (command: string, other: string, cwd: string, home: string, shell: Shell = OWN): string => {
  const c = typeof command === 'string' ? read(command, shell) : null;
  // Only a git part that is itself refused (a read-only `git status` next to a refused `cat` keeps the plain words).
  return (c ? c.parts.some((p) => !gitPartOk(p, cwd, home, shell)) : /\bgit\b/i.test(String(command))) ? DENY_GIT : other;
};

/** A command is read as the shell that gets it reads it: Windows PowerShell (`ps`), or bash or sh (`sh`: other systems, and Git Bash on Windows). */
type Shell = 'ps' | 'sh';
const OWN: Shell = process.platform === 'win32' ? 'ps' : 'sh';
/** The shell behind a tool's name: on Windows a chat can have Git Bash, whose tool is `Bash`, in place of PowerShell. */
export const shellOf = (tool: string): Shell => (tool === 'Bash' ? 'sh' : OWN);
/** `words`: split as the shell does, the quotes dropped. `plain` false: something in it is not a plain word (the shell may run, expand or redirect it).
 * `code`: the text with every quoted string that only means itself left out. */
interface Part { text: string; words: string[]; plain: boolean; code: string }
/** `seen`: the command with each message of CAT_TEXT left out, exactly where it was read as one. */
type Chain = { parts: Part[]; seps: string[]; seen: string };

/** What the two read differently: PowerShell takes curly quotes as quotes, and any Unicode space (and U+0085) as a space. */
const SYNTAX = {
  ps: { single: /['\u2018-\u201b]/, double: /["\u201c-\u201e]/, space: /[\t\v\f \x85\p{Z}]/u, line: /[\r\n]/, sep: /[;|&\r\n]/ },
  sh: { single: /'/, double: /"/, space: /[ \t]/, line: /\n/, sep: /[;|&\n]/ },
};
/** The characters outside quotes that mean only themselves. Anything else makes the part not plain. */
const PLAIN = /[\p{L}\p{N}\p{M}_./\\:=+@%~^!?*[\]-]/u;
const HERE_STRING = /^@(?:['\u2018-\u201b]\s*?\n(?:[\s\S]*?\n)??['\u2018-\u201b]|["\u201c-\u201e]\s*?\n(?:[\s\S]*?\n)??["\u201c-\u201e])@/;
/** PowerShell reads the rest of the line by other rules after this word, quoted or not. */
const VERBATIM = /^[-\u2013-\u2015]{2}%/;
/** A quote mark in a PowerShell block comment, in a comment inside brackets or in a `${name}` is no quote. */
const oddPs = (rest: string, prev: string): boolean => rest.startsWith('<#') || (rest[0] === '#' && !/[\p{L}\p{N}_./\\-]/u.test(prev)) || /^\$\{[^}]*["'`#\u2018-\u201e]/.test(rest);

/** sh: `"$(cat <<'EOF' … EOF )"`, the usual way to give a long commit message. With the end word quoted nothing in the text is run, so it is plain text up to the first line that is the end word. */
const CAT_TEXT = /^"\$\(cat <<'([\w.-]+)'(?=\n)((?:(?!\n\1\n)[^])*)\n\1\n[ \t]*\)"/;

/** Splits a command at `&&`, `||`, `|`, `&`, `;` and line ends outside quotes. null: Reins cannot tell for sure where the quotes end. */
function read(command: string, shell: Shell): Chain | null {
  const S = SYNTAX[shell];
  const ps = shell === 'ps';
  const parts: Part[] = [];
  const seps: string[] = [];
  let seen = '';
  let seenTo = 0;
  let start = 0;
  let words: string[] = [];
  let plain = true;
  let code = '';
  let merged = false; // after `2>&1`: only the end of the part may follow
  let cur = '';
  let has = false;
  let redirect = -2; // where the last unquoted `>` was: a `&` right after it is no separator
  let heredoc: RegExp | undefined; // sh: the text that starts at the next line, with its end line
  const word = () => { if (has) { words.push(cur); if (merged) plain = false; } cur = ''; has = false; };
  const part = (end: number) => { word(); parts.push({ text: command.slice(start, end), words, plain, code }); words = []; plain = true; code = ''; merged = false; };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    const prev = command[i - 1] ?? '\n';
    const next = command[i + 1] ?? '\n';
    const quote = S.single.test(ch) ? S.single : S.double.test(ch) ? S.double : undefined;
    const catText = !ps && ch === '"' ? CAT_TEXT.exec(command.slice(i)) : null;
    if (catText) {
      cur += catText[2]!.trim();
      seen += `${command.slice(seenTo, i)}"x"`;
      seenTo = i + catText[0].length;
      code += '""';
      has = true;
      i += catText[0].length - 1;
      continue;
    }
    if (quote) {
      if (!ps && prev === '$') return null; // $'..' has its own escapes
      const first = !has;
      const from = i;
      let live = false; // the shell runs something inside the string
      let depth = 0; // open brackets of a `$(` or `${` in it
      has = true;
      for (i++; ; i++) {
        const c = command[i];
        if (c === undefined) return null;
        const after = command[i + 1] ?? '';
        if (depth && /[\\`#'"\u2018-\u201e]/.test(c)) return null; // quotes or a comment of its own in there
        if (quote.test(c)) {
          if (ps && quote.test(after)) { cur += c; i++; continue; } // a doubled quote is one quote
          break;
        }
        if (quote === S.double) {
          if (ps ? c === '`' : c === '\\' && /["$`\\\n]/.test(after)) { cur += after; i++; continue; }
          if (c === '`') return null;
          if (c === '$' && /[({]/.test(after)) { live = true; depth++; i++; cur += c + after; continue; }
          if (depth) {
            if (/[({]/.test(c)) depth++;
            else if (/[)}]/.test(c)) depth--;
          }
        }
        cur += c;
      }
      if (live) plain = false;
      code += live ? command.slice(from, i + 1) : '""';
      if (ps && first) { if (VERBATIM.test(cur)) return null; word(); } // "a"b is two words there
      continue;
    }
    if (ps && ch === '@' && (S.single.test(next) || S.double.test(next))) {
      const here = has ? undefined : HERE_STRING.exec(command.slice(i))?.[0];
      if (!here) return null;
      if (S.double.test(next) && /\$[({]/.test(here)) { plain = false; code += here; }
      cur = here.slice(2, -2).trim();
      has = true;
      word();
      i += here.length - 1;
      continue;
    }
    if (ch === '#' && !has && (S.space.test(prev) || S.sep.test(prev))) {
      while (i + 1 < command.length && !S.line.test(command[i + 1]!)) i++; // a comment
      continue;
    }
    if (ps ? oddPs(command.slice(i, i + 200), prev) || VERBATIM.test(command.slice(i, i + 3)) : ch === '#' && /[()]/.test(prev)) return null;
    if (S.space.test(ch) || (ch === '\r' && next === '\n')) { word(); code += ' '; continue; }
    if (S.sep.test(ch) && !(ch === '&' && redirect === i - 1)) {
      const end = i;
      part(end);
      if (heredoc && ch === '\n') {
        const body = heredoc.exec(command.slice(i));
        if (!body) return null;
        i += body[0].length - 1;
        heredoc = undefined;
      }
      while (!heredoc && i + 1 < command.length && S.sep.test(command[i + 1]!)) i++;
      seps.push(command.slice(end, i + 1));
      start = i + 1;
      continue;
    }
    if (!has && /^2>&1(?:[\s;|&]|$)/.test(command.slice(i, i + 5))) { merged = true; i += 3; continue; }
    if (!ps && ch === '<' && next === '<') {
      // With no quotes round the end word the shell runs a `$(` or a backtick in the text: such a one is refused.
      const tag = /^<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|([\w.-]+))/.exec(command.slice(i, i + 200));
      const name = tag?.[2] ?? tag?.[3] ?? tag?.[4];
      if (!tag || !name || heredoc) return null;
      const line = `\\n${tag[1] ? '\\t*' : ''}${name.replace(/\./g, '\\.')}(?=\\n|$)`;
      heredoc = new RegExp(tag[4] ? `^(?:(?!\\$\\(|\`|${line})[^])*${line}` : `^(?:(?!${line})[^])*${line}`);
      plain = false;
      i += tag[0].length - 1;
      continue;
    }
    if (ch === (ps ? '`' : '\\')) {
      if (ps) plain = false;
      if (ps && next === '\r' && command[i + 2] === '\n') i++;
      else if (next !== '\n') { cur += next; code += next; has = true; }
      i++;
      continue;
    }
    if (ch === '#' ? !/[\p{L}\p{N}_./\\-]/u.test(prev) : !PLAIN.test(ch) || (ps && !has && /[@\]]/.test(ch))) plain = false;
    if (ch === '>') redirect = i;
    cur += ch;
    code += ch;
    has = true;
  }
  if (heredoc) return null;
  part(command.length);
  return { parts, seps, seen: seen + command.slice(seenTo) };
}

const GIT_IDENT = /^user\.(?:name|email)=/;
/** No option, nothing outside the folder. `.*` and `.?` can stand for `..` in a shell that expands them. */
const addPath = (t: string) => !/^[-~/\\]/.test(t) && !t.includes(':') && !t.replace(/\\/g, '/').split('/').some((s) => s === '..' || /^\.[*?[]/.test(s));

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
const filterOk = (p: Part): boolean => {
  if (PIPE_END.test(p.text)) return true;
  const w = p.words;
  if (!p.plain || !/^(?:Select-String|grep|findstr)$/i.test(w[0] ?? '')) return false;
  const rest = w.slice(1).filter((t) => !FILTER_FLAG.test(t));
  // The pattern is not one more option (`-f<file>`, `/g:<file>`), and has no bare `*` the shell would turn into file names.
  const option = /^findstr$/i.test(w[0]!) ? /^[-/]/ : /^-/;
  return rest.length === 1 && w.length - 1 - rest.length <= 3 && !option.test(rest[0]!) && !/[*?[]/.test(p.code);
};
/** Words git would not get as they are read here: Windows PowerShell drops an empty one, and does not escape a `"`, or a last `\` in one with a space. */
const UNSAFE_WORD = { ps: /^$|"|\s[^]*\\$/, sh: /^$/ };
/** Quotes round one word inside a longer text (`Rename "foo" to bar`) are dropped on the way, and the text stays one word. Not at its start, not next to a `\`. */
const INNER_QUOTED = /(?<=[^\\])"[^"\s\\]+"/g;
const unsafeWord = (w: string, shell: Shell): boolean => UNSAFE_WORD[shell].test(shell === 'ps' ? w.replace(INNER_QUOTED, 'x') : w);
const savePart = (p: Part, shell: Shell): boolean => p.plain && p.words[0] === 'git' && !p.words.some((w) => unsafeWord(w, shell)) && saveOne(p.words);

/** `git add` and `git commit` that only save the work, as a chain of them joined by `&&` or `;`, each part with a trailing `2>&1`, the chain with a trailing pipe to Select-Object, tail or head.
 * `other`: a check for a part that is not git (the run's test commands). `$` and backticks are refused anywhere (they expand inside double quotes), so is anything outside quotes that is not a plain word. */
export function gitSaveOk(command: string, other?: (part: string) => boolean, shell: Shell = OWN): boolean {
  try {
    if (typeof command !== 'string') return false;
    const c = read(command.trim(), shell);
    if (!c || /[$`]|\\["']|''|""/.test(c.seen)) return false;
    return c.parts.every((p, i) => {
      const sep = i === 0 ? '' : c.seps[i - 1]!;
      if (sep === '|') return filterOk(p);
      if (sep !== '' && sep !== '&&' && sep !== ';') return false;
      return savePart(p, shell) || (other !== undefined && other(p.text.trim()));
    });
  } catch {
    return false;
  }
}

const GIT = /^[({]*(?:.*[\\/])?git(?:\.exe)?$/i;
/** Words before the program: an assignment, a shell keyword, a program that starts another. */
const BEFORE = /^(?:\w+=.*|[.!{(]|if|then|elif|else|while|until|do|command|builtin|exec|env|time|nohup|sudo)$/s;
/** A git command in brackets, in backticks or after `$x =`. */
const INNER_GIT = /[(){`=]\s*((?:[^\s"'(){}`]{0,300}[\\/])?git(?:\.exe)?\s[^(){}`]*)/gi;
/** The start of a block that only asks if the last command passed: PowerShell has no `&&`, so `npm test; if ($?) { git commit .. }` is its usual form. */
const BLOCK = { ps: /^\s*(?:if\s*\(\s*(?:\$\?|\$LASTEXITCODE\s+-eq\s+0)\s*\)\s*)?\{/i, sh: /^\s*\{(?=\s)/ };
const KEYWORD = /^(?:if|then|elif|else|while|until|do)$/;
/** One `git add` or `git commit` that saves work, inside an `if` or braces. All that is left without them must read as that one command. */
function blockSave(p: Part, shell: Shell): boolean {
  const c = read(p.text.replace(BLOCK[shell], '').replace(/[\s}]+$/, ''), shell);
  if (c?.parts.length !== 1) return false;
  const q = c.parts[0]!;
  const at = shell === 'sh' ? q.words.findIndex((w) => !KEYWORD.test(w)) : 0;
  return at >= 0 && savePart({ ...q, words: q.words.slice(at) }, shell);
}
/** True when the git commands of a part, if any, save work or are one of the read-only shapes. */
function gitPartOk(p: Part, cwd: string, home: string, shell: Shell): boolean {
  if (blockSave(p, shell)) return true;
  const at = p.words.findIndex((w) => !BEFORE.test(w));
  if (at >= 0 && GIT.test(p.words[at]!) && !savePart(p, shell) && !shellOk(p.words.slice(at).join(' '), cwd, home, undefined, shell)) return false;
  return p.plain || [...p.code.matchAll(INNER_GIT)].every((m) => shellOk(m[1]!.trim(), cwd, home, undefined, shell));
}
/** True when every part of the command whose program is `git` saves work or is one of the read-only shapes. A command with no git part is true. */
export function gitSafe(command: string, cwd: string, home: string, shell: Shell = OWN): boolean {
  try {
    const c = read(command, shell);
    if (!c) return !/\bgit\b/i.test(command);
    return c.parts.every((p) => gitPartOk(p, cwd, home, shell));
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
const shell = (sh: Shell): Rule => (i, cwd, home, extra) => yes(typeof i.command === 'string' && (shellOk(i.command, cwd, home, extra, sh) || gitSaveOk(i.command, (p) => shellOk(p, cwd, home, extra, sh), sh)));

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
  Bash: shell(shellOf('Bash')),
  PowerShell: shell(shellOf('PowerShell')),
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
function pathToken(raw: string, cwd: string, home: string, shell: Shell): boolean {
  const gitBash = process.platform === 'win32' && shell === 'sh';
  // Git Bash drops the `\` of `a\b` and hands on `ab`, while Windows would check the file `a\b`: refused. `/c/x` is `c:/x`.
  if (gitBash && raw.includes('\\')) return false;
  const t = gitBash ? msysPath(raw) : raw;
  // bash drops a `\`: `.\./x` is `../x` there. PowerShell puts a variable's words in place of `@name`.
  const bare = t.replace(/\\/g, '');
  // `raw` too: `msysPath` resolves a `..` that must still refuse.
  if ([t.replace(/\\/g, '/'), bare, raw.replace(/\\/g, '/')].some((s) => s.split('/').includes('..')) || /^~|^@\w+$/.test(t) || t.startsWith('\\\\')) return false;
  if (bare !== t && bare.startsWith('/')) return false;
  if (process.platform === 'win32' && t.startsWith('/')) return false;
  if (t.includes(':') && !/^[A-Za-z]:[\\/]/.test(t)) return false;
  return inside(t, cwd, home);
}

function matches(s: Shape, tokens: string[], cwd: string, home: string, shell: Shell): boolean {
  const fixed = tokens.map((t) => (shell === 'sh' && process.platform === 'win32' ? t : t.replace(/\\/g, '/')));
  if (tokens.length < s.words.length) return false;
  if (!s.words.every((w, i) => (typeof w === 'string' ? fixed[i] === w : w.test(fixed[i]!)))) return false;
  const rest = tokens.slice(s.words.length);
  let paths = 0;
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]!;
    if (t.startsWith('-')) {
      if (s.flags.includes(t)) {
        if (t === '-p' && !(i + 1 < rest.length && pathToken(rest[++i]!, cwd, home, shell))) return false;
      } else if (!(s.flags.includes('-N') && /^-\d+$/.test(t))) return false;
    } else if (!s.paths || !pathToken(t, cwd, home, shell)) return false;
    else paths++;
  }
  return paths >= (s.min ?? 0);
}

/** Whole-command shapes, default deny (spec 4A steps 1 to 5). */
export function shellOk(command: string, cwd: string, home: string, extra?: FenceExtra, shell: Shell = OWN): boolean {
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
      if (tokens[0] === 'cd') return tokens.length === 2 && pathToken(tokens[1]!, cwd, home, shell);
      return SHAPES.some((s) => matches(s, tokens, cwd, home, shell));
    });
  } catch {
    return false;
  }
}

/** The playbook trust list: every line is `npm test`, `tests pass`, or passes shellOk. */
export function fenceTrusts(commands: string[], cwd: string, home: string): boolean {
  return commands.every((c) => c === 'npm test' || c === 'tests pass' || shellOk(c, cwd, home));
}
