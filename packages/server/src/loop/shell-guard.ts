// A shell command that writes file content itself (a heredoc into a file, sed -i, a multi-line echo into a file) is refused with the right tool named.
// The check is a rough read of the command, not a shell parser: it errs toward allowing. A program's own output redirect, a pipe and git are never refused.
import path from 'node:path';
import { msysPath } from '@reins/core';

const WRITE_WORDS ='Blocked by Reins: do not write file content through the shell. Use Write for a whole file, or Edit to change part of one.';
const EDIT_WORDS = 'Blocked by Reins: do not edit a file in place through the shell. Use Edit to change part of a file.';
const NOWHERE = /^(\/dev\/null|nul|\$null)$/i;
const WRAPPERS = new Set(['sudo', 'xargs', 'time', 'env', 'nice', 'command', 'exec', 'nohup']);
// A Windows path (`C:\tools\node\bin`), a `~\` path or a UNC path: its `\n` is a folder name, not a line break.
const WIN_PATH = /(?:[A-Za-z]:|~)(?:\\[^\s\\'"]*)+|\\\\[^\s'"]+/g;

interface Seg {
  words: string[];
  /** Files its stdout goes to (`>`, `>>`; not stderr, not a duplicated stream, not the null device). */
  out: string[];
  text: string;
  /** The pipeline it is in: segments joined by a single `|` share one number. */
  pipe: number;
}

/** Whether a word of echo or printf holds a line break in its middle. One break at its very end is the last line's own (`printf '%s\n' x`). */
const breaksInside = (w: string): boolean => /\n|\\n/.test(w.replace(WIN_PATH, '').replace(/(\\n|\n)$/, ''));

/** The command with every heredoc body cut out, so text inside a heredoc is never read as a command. */
function withoutBodies(command: string): string {
  const keep: string[] = [];
  let tag: string | undefined;
  for (const line of command.split('\n')) {
    if (tag !== undefined) {
      if (line.trim() === tag) tag = undefined;
      continue;
    }
    keep.push(line);
    const m = /(?<!<)<<-?\s*(['"]?)([\w.-]+)\1/.exec(line);
    if (m) tag = m[2];
  }
  return keep.join('\n');
}

/** Splits at unquoted `&&`, `||`, `;`, `|`, `&` and line ends; reads words and stdout redirects outside quotes. */
function segments(command: string): Seg[] {
  const segs: Seg[] = [];
  let pipe = 0;
  let words: string[] = [];
  let out: string[] = [];
  let cur = '';
  let has = false;
  let redir: { skip: boolean } | undefined;
  let start = 0;
  let q = '';
  const flush = () => {
    if (!has) return;
    if (redir) {
      if (!redir.skip && !NOWHERE.test(cur)) out.push(cur);
      redir = undefined;
    } else words.push(cur);
    cur = '';
    has = false;
  };
  // `joins`: a single `|` ended it, so the next segment is in the same pipeline.
  const split = (at: number, joins = false) => {
    flush();
    if (words.length || out.length) segs.push({ words, out, text: command.slice(start, at), pipe });
    if (!joins) pipe++;
    words = [];
    out = [];
    start = at + 1;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (q) {
      if (c === q) q = '';
      else if (c === '\\' && q === '"' && i + 1 < command.length) cur += c + command[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      has = true;
    } else if (c === '\\' && i + 1 < command.length) {
      cur += c + command[++i];
      has = true;
    } else if (c === ' ' || c === '\t' || c === '\r') flush();
    else if (c === '\n' || c === ';' || c === '|') {
      const joins = c === '|' && command[i + 1] !== '|';
      if (c === '|' && !joins) i++;
      split(i, joins);
    } else if (c === '&' && command[i + 1] !== '>') {
      if (command[i + 1] === '&') i++;
      split(i);
    } else if (c === '>' || (c === '&' && command[i + 1] === '>')) {
      // An fd number just before (2>) belongs to the redirect; `&>` sends both streams, which is a program's output.
      const fd = c === '&' ? '' : has && /^\d+$/.test(cur) ? cur : undefined;
      if (c === '&') i++;
      if (fd !== undefined && fd !== '') {
        cur = '';
        has = false;
      } else flush();
      if (command[i + 1] === '>') i++;
      const dup = command[i + 1] === '&';
      if (dup) i++;
      redir = { skip: dup || (fd !== undefined && fd !== '' && fd !== '1') };
    } else {
      cur += c;
      has = true;
    }
  }
  split(command.length);
  return segs;
}

const nameOf = (w: string) => w.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();

/** Where a program starts in a segment's words: the first word past assignments and wrappers (sudo, xargs), and after each `find -exec`. */
function programAt(words: string[]): number[] {
  const at: number[] = [];
  let i = 0;
  const assign = () => {
    while (i < words.length && /^\w+=/.test(words[i]!)) i++;
  };
  assign();
  while (i < words.length && WRAPPERS.has(nameOf(words[i]!))) {
    i++;
    while (i < words.length && words[i]!.startsWith('-')) i++;
    assign();
  }
  if (i < words.length) at.push(i);
  words.forEach((w, k) => {
    if ((w === '-exec' || w === '-execdir') && k + 1 < words.length) at.push(k + 1);
  });
  return at;
}

const SHOWERS = new Set(['cat', 'less', 'more', 'head', 'tail', 'sed', 'nl']);

/**
 * The file a command only prints, as path parts to resolve against the cwd (`cd X &&` first): a lone `cat <file>`, `less/more <file>`,
 * `cat <file> | head/tail/sed ...`, `sed -n 'X,Yp' <file>`. Best effort: anything else (two files, stdin, a redirect, a build) is undefined.
 */
export function loneFile(command: string): string[] | undefined {
  const segs = segments(withoutBodies(command));
  const dirs: string[] = [];
  let i = 0;
  while (i < segs.length - 1 && segs[i]!.words[0] === 'cd' && segs[i]!.words.length === 2) dirs.push(segs[i++]!.words[1]!);
  const rest = segs.slice(i);
  if (!rest.length || rest.some((s) => s.pipe !== rest[0]!.pipe || s.out.length || programAt(s.words).join() !== '0')) return undefined;
  const names = rest.map((s) => nameOf(s.words[0]!));
  if (!names.every((n) => SHOWERS.has(n))) return undefined;
  const first = rest[0]!.words.slice(1);
  if (first.some((w) => w.startsWith('<'))) return undefined;
  const args = first.filter((w) => !w.startsWith('-'));
  const sed = names[0] === 'sed';
  if (sed && (!first.includes('-n') || !/^\d+(,(\d+|\$))?p$/.test(args[0] ?? ''))) return undefined;
  // `head -n 5 f` has a value word; only cat, less, more and sed read a lone file by their own words.
  if (!['cat', 'less', 'more', 'sed'].includes(names[0]!) || args.length !== (sed ? 2 : 1) || args.at(-1) === '-') return undefined;
  return [...dirs, args.at(-1)!];
}

const SCRIPT = /\.(sh|ps1)$/i;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'powershell', 'pwsh']);

/**
 * The absolute paths a command would write or delete (spec D4): stdout redirects, `-o X`, the target of cp/mv/install/ln/tee, every argument of rm,
 * PowerShell's Set-Content, Out-File, Remove-Item, Copy-Item and Move-Item. `read` gives a script's text: a script file the command runs is scanned
 * one level deep. `gitBash`: `/c/x` is `c:/x`, and a `\` counts both as a separator (quoted) and as nothing (not quoted). A leading `cd X &&` moves the base. Best effort: `make` and other build tools are not read. ponytail: deeper scripts are not read.
 */
export function writeTargets(command: string, cwd: string, read?: (file: string) => string | undefined, gitBash = false): string[] {
  const hits: string[] = [];
  let dir = cwd;
  const at = (w: string) => path.resolve(dir, gitBash ? msysPath(w) : w);
  for (const s of segments(withoutBodies(command))) {
    if (nameOf(s.words[0] ?? '') === 'cd' && s.words.length === 2) {
      dir = at(s.words[1]!);
      continue;
    }
    const add = (w: string | undefined) => {
      if (w) hits.push(at(w));
      if (w && gitBash && w.includes('\\')) hits.push(at(w.replace(/\\(.)/g, '$1')));
    };
    s.out.forEach(add);
    for (const i of programAt(s.words)) {
      const prog = nameOf(s.words[i]!);
      const rest = s.words.slice(i + 1);
      const args = rest.filter((w) => !w.startsWith('-'));
      rest.forEach((w, k) => {
        if (w === '-o' || w === '--output') add(rest[k + 1]);
        else if (/^-o./.test(w) && !w.startsWith('-o-')) add(w.slice(2));
        else if (w.startsWith('--output=')) add(w.slice(9));
      });
      if (['cp', 'install', 'ln', 'mv'].includes(prog)) add(args.at(-1));
      else if (prog === 'tee' || prog === 'rm' || ['set-content', 'out-file', 'remove-item'].includes(prog)) args.forEach(add);
      else if (prog === 'copy-item' || prog === 'move-item') {
        const d = rest.findIndex((w) => w.toLowerCase() === '-destination');
        add(d >= 0 ? rest[d + 1] : args.at(-1));
      }
      if (!read) continue;
      // A script this segment runs: `./x.sh`, `bash x.sh`, `powershell -File x.ps1`.
      const word = s.words[i]!;
      const file = SCRIPT.test(word) ? word : SHELLS.has(prog) ? (prog.startsWith('p') ? rest[rest.findIndex((w) => w.toLowerCase() === '-file') + 1] : args[0]) : undefined;
      if (!file || !SCRIPT.test(file)) continue;
      const text = read(at(file));
      if (text !== undefined) hits.push(...writeTargets(text, dir, undefined, gitBash));
    }
  }
  return hits;
}

/** The refusal for a command that writes file content directly, or undefined. */
export function fileWriteWords(command: string): string | undefined {
  // A PowerShell here-string written to a file is a heredoc by another name.
  const hereString = /@(['"])[ \t]*\r?\n[\s\S]*?\r?\n\1@/;
  if (hereString.test(command)) {
    const rest = command.replace(hereString, 'text');
    if (/\b(Set-Content|Add-Content|Out-File|Tee-Object)\b/i.test(rest) || segments(rest).some((s) => s.out.length)) return WRITE_WORDS;
  }
  const segs = segments(withoutBodies(command));
  const heredoc = (s: Seg) => /(?<!<)<<(?!<)/.test(s.text);
  // A `cat <<EOF` feeds only the pipeline it is in: a later `tee file` on another line is the user's own pipeline.
  const catPipes = new Set(segs.filter((s) => heredoc(s) && programAt(s.words).some((i) => nameOf(s.words[i]!) === 'cat')).map((s) => s.pipe));
  for (const s of segs) {
    for (const i of programAt(s.words)) {
      const prog = nameOf(s.words[i]!);
      const rest = s.words.slice(i + 1);
      if (prog === 'sed' && rest.some((w) => /^-[a-zA-Z]*i/.test(w) || w.startsWith('--in-place'))) return EDIT_WORDS;
      if (prog === 'perl' && rest.some((w) => /^-[a-zA-Z]*i(\.\S*)?$/.test(w))) return EDIT_WORDS;
      if ((prog === 'echo' || prog === 'printf') && s.out.length && rest.some(breaksInside)) return WRITE_WORDS;
      if (prog === 'cat' && s.out.length && heredoc(s)) return WRITE_WORDS;
      if (prog === 'tee' && (catPipes.has(s.pipe) || heredoc(s)) && rest.some((w) => !w.startsWith('-') && !NOWHERE.test(w))) return WRITE_WORDS;
    }
  }
  return undefined;
}
