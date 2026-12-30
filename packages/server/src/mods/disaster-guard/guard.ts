// The disaster guard's reader and its list. Pure but for two looks at the disk: is this `.git` a folder, and which branch is checked out.
// A command is split into words the way its shell does it, so quoted text, comments, heredoc bodies and search patterns are never taken for a command.
// Whatever the reader is not sure of is let through. The two older readers do not fit: shell-guard.ts forgets which text was quoted and knows no
// comments or brackets, and approve-fence.ts gives up on every subshell (right for a list of what may pass, not for this one).
import fs from 'node:fs';
import path from 'node:path';
import { msysPath } from '@reins/core';

/** `sh`: bash and the like, also Git Bash. `ps`: PowerShell. `dos`: cmd.exe. */
type Shell = 'sh' | 'ps' | 'dos';
export interface GuardCtx {
  shell: Shell;
  /** The folder the command starts in. */
  cwd: string;
  platform: NodeJS.Platform;
  home: string;
  /** The system temp folder in every spelling: a `.git` in there may go. */
  temp: string[];
  /** Windows: its own folder. */
  sysRoot?: string | undefined;
  /** Whether a folder is there (tests pass a fake). */
  isDir?: (p: string) => boolean;
  /** The branch checked out in a folder (tests pass a fake). */
  branchAt?: (dir: string) => string | undefined;
}

// ---- the reader ---------------------------------------------------------------------------------------------------------------------

/** `t`: the word without its quotes. A character that would mean something bare (`~`, `$`, `*`) but was quoted or escaped has LIT before it. */
interface Word { t: string; quoted: boolean }
/** One simple command, or the start and the end of a subshell (a `cd` in it ends with it). */
type Item = Word[] | 'in' | 'out';

const LIT = '\0';
/** Stands in a word for what a `$(...)` would give: never a name the guard knows. */
const UNKNOWN = '$()';
const MAX_LEVEL = 5;
const plain = (t: string) => t.replaceAll(LIT, '');
class Unread extends Error {}

const HEREDOC = /<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][\w.-]*))/y;
/** sh: the words a command can follow. */
const OPENERS = new Set('if then elif else while until do ! {'.split(' '));

/** The simple commands of a text, in order, those inside `$(...)`, backticks and brackets too. Throws Unread where the quotes do not add up. */
function readItems(s: string, shell: Shell, level = 0): Item[] {
  if (level > MAX_LEVEL) throw new Unread();
  const sh = shell === 'sh';
  const ps = shell === 'ps';
  const items: Item[] = [];
  const bodies: Array<{ tag: string; tabs: boolean }> = [];
  let i = 0;
  const lit = (c: string) => ((sh ? /[~$*?{}]/ : /\$/).test(c) ? LIT + c : c);
  const find = (what: string, from: number): number => { const at = s.indexOf(what, from); if (at < 0) throw new Unread(); return at; };
  const single = (c: string) => (sh && c === "'") || (ps && /['\u2018-\u201b]/.test(c));
  const double = (c: string) => c === '"' || (ps && /[\u201c-\u201e]/.test(c));

  /** `i` stands after an opening bracket: reads to its `)`. `keep` false: an array or a pattern, words and not commands. */
  const inner = (keep: boolean) => {
    const n = items.length;
    if (sh) items.push('in');
    list(true);
    if (sh) items.push('out');
    if (!keep) items.length = n;
  };
  /** `i` stands on a `$`, in or out of double quotes: what it adds to the word. */
  const dollar = (): string => {
    if (sh && s.startsWith('$((', i)) { i = find('))', i) + 2; return UNKNOWN; }
    if (s[i + 1] === '(') { i += 2; inner(true); return UNKNOWN; }
    if (s[i + 1] === '{') { const from = i; i = find('}', i) + 1; return s.slice(from, i); }
    i++;
    return '$';
  };
  const backticks = (): string => {
    let text = '';
    for (i++; s[i] !== '`'; i++) {
      if (i >= s.length) throw new Unread();
      if (s[i] === '\\' && /[`\\$]/.test(s[i + 1] ?? '')) i++;
      text += s[i];
    }
    i++;
    items.push('in', ...readItems(text, shell, level + 1), 'out');
    return UNKNOWN;
  };
  /** `i` stands on an opening quote: the text up to its end. */
  const quotedText = (): string => {
    let t = '';
    if (single(s[i]!)) {
      for (i++; ; i++) {
        if (i >= s.length) throw new Unread();
        if (single(s[i]!)) { if (ps && single(s[i + 1] ?? '')) i++; else break; }
        t += lit(s[i]!);
      }
      i++;
      return t;
    }
    for (i++; ;) {
      const c = s[i];
      const next = s[i + 1] ?? '';
      if (c === undefined) throw new Unread();
      if (double(c)) {
        i++;
        if (!ps || !double(s[i] ?? '')) return t;
        t += '"';
        i++;
      } else if (sh && c === '\\' && /["$`\\\n]/.test(next)) { if (next !== '\n') t += lit(next); i += 2; }
      else if (ps && c === '`') { t += lit(next); i += 2; }
      else if (sh && c === '`') t += backticks();
      else if (c === '$' && shell !== 'dos') t += dollar();
      else { t += sh ? lit(c) : c; i++; }
    }
  };

  function list(closes: boolean): void {
    let words: Word[] = [];
    let cur = '';
    let has = false;
    let first = false; // the word began with a quote
    let target = false; // the next word is where a redirect goes
    let called = false; // PowerShell: `&` stood before this command, so a quoted first word is a program
    let cases = 0;
    const word = () => {
      if (has && !target) words.push({ t: cur, quoted: first });
      if (has) target = false;
      cur = '';
      has = first = false;
    };
    const part = (amp = false) => {
      word();
      // In PowerShell a quoted text at the start is a value (`"diskpart" | Out-File x`).
      if (words.length && !(ps && words[0]!.quoted && !called)) items.push(words);
      called = amp || (called && !words.length);
      words = [];
      target = false;
    };
    const add = (t: string) => { cur += t; has = true; };
    /** `case x in a|b) ... ;; c)`: the patterns are no commands. */
    const pattern = () => {
      while (/\s/.test(s[i] ?? '')) i++;
      if (!/^esac\b/.test(s.slice(i, i + 5))) i = find(')', i) + 1;
    };
    while (i < s.length) {
      const c = s[i]!;
      const next = s[i + 1] ?? '';
      if (c === ')' && closes) { part(); i++; return; }
      if (sh && /\s/.test(c)) {
        word();
        if (words.at(-1)?.t === 'in' && words.at(-3)?.t === 'case') { cases++; words = []; pattern(); continue; }
      }
      if (ps && !has && c === '@' && (single(next) || double(next))) { // a here-string
        const end = new RegExp(`\\r?\\n${single(next) ? "['\\u2018-\\u201b]" : '["\\u201c-\\u201e]'}@`, 'g');
        end.lastIndex = i;
        if (!end.exec(s)) throw new Unread();
        i = end.lastIndex;
        first = true;
        add('text');
      } else if (single(c) || double(c)) {
        if (!has) first = true;
        add(quotedText());
      } else if (sh && c === '$' && next === '"') i++;
      else if (sh && c === '$' && next === "'") {
        let t = '';
        for (i += 2; s[i] !== "'"; i++) {
          if (i >= s.length) throw new Unread();
          if (s[i] === '\\') i++;
          t += lit(s[i] ?? '');
        }
        i++;
        add(t);
      } else if (c === '$' && shell !== 'dos') add(dollar());
      else if (sh && c === '`') add(backticks());
      else if (c === (sh ? '\\' : ps ? '`' : '^')) { // the escape character; before a line end it joins the lines
        const eol = /^\r?\n/.exec(s.slice(i + 1, i + 3))?.[0];
        if (eol) { if (!sh) word(); i += 1 + eol.length; } else { add(lit(next)); i += 2; }
      } else if (ps && c === '<' && next === '#') i = find('#>', i) + 2;
      else if (c === '#' && !has && shell !== 'dos') { while (i < s.length && s[i] !== '\n') i++; }
      else if (c === '\n') {
        part();
        i++;
        for (const b of bodies.splice(0)) {
          while (i < s.length) { // with no end line, the rest is its text
            const end = s.indexOf('\n', i);
            const line = s.slice(i, end < 0 ? s.length : end).replace(/\r$/, '');
            i = end < 0 ? s.length : end + 1;
            if ((b.tabs ? line.replace(/^\t+/, '') : line) === b.tag) break;
          }
        }
      } else if (/\s/.test(c) || (ps && c === ',')) { word(); i++; }
      else if (sh && (c === '<' || c === '>') && next === '(') { i += 2; inner(true); add(UNKNOWN); }
      else if (c === '<' || c === '>' || (sh && c === '&' && next === '>')) {
        if (/^(?:\d+|\*)$/.test(cur)) { cur = ''; has = false; } else word();
        HEREDOC.lastIndex = i;
        const doc = sh && !s.startsWith('<<<', i) ? HEREDOC.exec(s) : null;
        if (doc) { bodies.push({ tag: (doc[2] ?? doc[3] ?? doc[4])!, tabs: doc[1] === '-' }); i += doc[0].length; continue; }
        const mark = /^(?:<<<|&>>?|[<>]{1,2}[&|]?)/.exec(s.slice(i, i + 3))![0];
        if (mark === '<<') throw new Unread();
        i += mark.length;
        target = true;
      } else if (c === ';' && shell !== 'dos') {
        part();
        i++;
        if (sh && /[;&]/.test(s[i] ?? '')) { while (/[;&]/.test(s[i] ?? '')) i++; if (cases) pattern(); }
      } else if (c === '|' || c === '&') {
        const two = next === c || (c === '|' && next === '&');
        part(c === '&' && !two);
        i += two ? 2 : 1;
      } else if (c === '(') {
        i++;
        if (ps) { inner(true); add(UNKNOWN); } // a value in brackets: the words around it stay one command
        else if (!sh) part();
        else if (!has && words.every((w) => OPENERS.has(w.t))) { part(); inner(true); }
        else if (s[i] === ')') { i++; words = []; cur = ''; has = false; } // `name()`: its body is read as if it ran
        else { inner(false); add(UNKNOWN); }
      } else if (!sh && (c === ')' || (ps && (c === '{' || c === '}')))) { part(); i++; }
      else if (c === ')') throw new Unread();
      else {
        add(c);
        i++;
        if (cases && !words.length && cur === 'esac') cases--;
      }
    }
    if (closes) throw new Unread();
    part();
  }
  list(false);
  return items;
}

// ---- the paths ----------------------------------------------------------------------------------------------------------------------

/** What is known at one point of the command. `dir` undefined: it went to a folder the guard cannot name. */
interface At { dir: string | undefined; homeMoved: boolean; branchMoved: boolean }

const slashes = (p: string) => p.replace(/\\/g, '/');
/** One spelling for a path: forward slashes, `.` and `..` worked out, no slash at the end but a root's. */
function tidy(p: string, win: boolean): string {
  const drive = win ? /^([a-z]:)(.*)$/is.exec(slashes(p)) : null;
  const rest = path.posix.normalize(drive ? `/${drive[2]!}` : win ? slashes(p) : p).replace(/(?<=.)\/$/, '');
  return drive ? drive[1]!.toUpperCase() + rest : rest;
}

/** The word with the variables the guard knows put in, or undefined when something in it is not known. */
function filled(t: string, c: GuardCtx, at: At): string | undefined {
  const win = c.platform === 'win32';
  const home = at.homeMoved ? undefined : win ? slashes(c.home) : c.home;
  let unknown = false;
  const value = (name: string): string => {
    const n = (c.shell === 'sh' ? name : name.toUpperCase()).replace(/^ENV:/, '');
    const v = n === 'HOME' || (win && n === 'USERPROFILE') ? home
      : n === 'PWD' ? at.dir
      : !win ? undefined
      : n === 'HOMEPATH' ? home?.slice(2)
      : n === 'HOMEDRIVE' ? home?.slice(0, 2)
      : n === 'SYSTEMDRIVE' ? c.sysRoot?.slice(0, 2)
      : n === 'SYSTEMROOT' || n === 'WINDIR' ? c.sysRoot
      : undefined;
    if (v === undefined) unknown = true;
    return v ?? '';
  };
  let s = t;
  if (c.shell !== 'dos' && s.startsWith('~')) {
    if (!/^~(?:$|[\\/])/.test(s) || home === undefined) return undefined;
    s = home + s.slice(1);
  }
  s = c.shell === 'dos' ? s.replace(/%(\w+)%/g, (_, n: string) => value(n))
    : s.replace(/(?<!\0)\$(?:\{((?:env:)?\w+)(?::\?[^}]*)?\}|((?:env:)?\w+)|)/gi, (_, a?: string, b?: string) => value(a ?? b ?? ''));
  return unknown ? undefined : s;
}

/** The full path a word names, or undefined when that cannot be told. */
function fullPath(t: string, c: GuardCtx, at: At): string | undefined {
  const f = filled(t, c, at);
  if (!f) return undefined;
  const win = c.platform === 'win32';
  let p = plain(f);
  if (win && c.shell === 'sh') p = /^\/[a-z]$/i.test(p) ? `${p[1]}:/` : /^\/tmp(?=\/|$)/.test(p) && c.temp[0] ? c.temp[0] + p.slice(4) : msysPath(p);
  if (win) p = slashes(p);
  if (win && /^[a-z]:/i.test(p)) return p.length === 2 || p[2] === '/' ? tidy(p, true) : undefined;
  if (win && /^\/\/[^/]/.test(p)) return undefined; // a share, or a device
  if (p.startsWith('/')) return tidy(win && c.shell !== 'sh' ? `${/^[a-z]:/i.exec(at.dir ?? '')?.[0] ?? 'C:'}${p}` : p, win);
  return at.dir === undefined ? undefined : tidy(`${at.dir}/${p}`, win);
}

/** A last part that means "all that is in it" (`/*`) names the folder itself. A quoted `*` is only a name in sh. */
const wholeFolder = (t: string) => t.replace(/(^|[\\/])(?:\*+(?:\.\*)?|\.\*|\{\*,\.[^{}]*\})[\\/]*$/, (_, a: string) => a || '.');
const under = (p: string, dir: string) => p === dir || p.startsWith(`${dir}/`);
const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

const TELL = 'If the user really wants this, say so in your reply, so they can do it themselves.';

/** The refusal when deleting `p` with all that is in it would be a disaster. */
function deleteWords(p: string, c: GuardCtx): string | undefined {
  const win = c.platform === 'win32';
  const key = (x: string) => { const t = tidy(x, win); return win || c.platform === 'darwin' ? t.toLowerCase() : t; };
  const k = key(p);
  const home = key(c.home);
  const parent = path.posix.dirname(home);
  // The folder that holds all users: the usual one, and the parent of this user's when it has such a name (that of /root has not).
  const holders = [win ? 'c:/users' : c.platform === 'darwin' ? '/users' : '/home', ...(/\/(?:users|home)$/i.test(parent) ? [parent] : [])];
  const what = k === '/' || /^[a-z]:\/$/.test(k) ? 'a whole drive'
    : win && k === key(c.sysRoot ?? 'C:/Windows') ? 'the Windows folder'
    : k === home || holders.includes(path.posix.dirname(k)) ? 'a whole user folder'
    : holders.includes(k) ? 'the folder of all users'
    : undefined;
  if (what) return `Blocked by Reins: this would delete ${what} (${p}) with everything in it, and that cannot be undone. Name only the folder you mean, by its full path. ${TELL}`;
  if (path.posix.basename(k) !== '.git' || c.temp.some((d) => under(k, key(d))) || !(c.isDir ?? isDir)(p)) return undefined;
  return `Blocked by Reins: this would delete ${p}, the whole history of that project, with the commits that were never pushed. To undo changes use git restore or git reset, or rename the folder. ${TELL}`;
}

// ---- the list -----------------------------------------------------------------------------------------------------------------------

const DISK_WORDS = `Blocked by Reins: this would format or wipe a disk, or delete its saved copies, and that cannot be undone. Look at disks with a command that only reads (Get-Disk, Get-Volume, lsblk). ${TELL}`;
const pushWords = (branch: string) => `Blocked by Reins: this force push would replace the history of ${branch} on the server, and commits of others can be lost. Push to another branch, or take in the new commits and push without force. ${TELL}`;

/** Programs that start the one after them, with those of their options that take the next word as a value. */
const WRAPPERS: Record<string, RegExp> = {
  sudo: /^-[ughpCTDRrt]$/, doas: /^-[uC]$/, env: /^-[uCS]$/, nice: /^-n$/, ionice: /^-[cnp]$/, timeout: /^-[sk]$/, xargs: /^-[InPLdEsa]$/, time: /^-[fo]$/,
  stdbuf: /^-[ioe]$/, exec: /^-a$/, command: /^$/, builtin: /^$/, nohup: /^$/, setsid: /^$/, winpty: /^$/, busybox: /^$/, call: /^$/,
};
const ASSIGN = /^\w+\+?=/;
const nameOf = (w: Word) => plain(w.t).replace(/^.*[\\/]/, '').replace(/^@/, '').replace(/\.(?:exe|com|cmd|bat)$/i, '').toLowerCase();

/** Where the program of a simple command stands: past assignments, keywords and wrappers. -1: there is none, or it is only looked up. */
function programAt(w: Word[], shell: Shell): number {
  let i = (shell === 'ps' && w[0]!.t.startsWith('$') && w[1]?.t === '=') || (shell === 'sh' && w[0]!.t === 'function') ? 2 : 0;
  if (shell === 'ps' && i && w[i]?.quoted) return -1; // `$x = "diskpart"`: a value
  while (i < w.length) {
    if (shell === 'sh' && (ASSIGN.test(w[i]!.t) || OPENERS.has(w[i]!.t))) { i++; continue; }
    const name = nameOf(w[i]!);
    const takes = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
    if (!takes) return i;
    for (i++; i < w.length && /^-./.test(w[i]!.t); i++) {
      if (name === 'command' && /^-[vV]/.test(w[i]!.t)) return -1;
      if (takes.test(w[i]!.t)) i++;
    }
    if (name === 'timeout') i++; // how long
    while (i < w.length && ASSIGN.test(w[i]!.t)) i++;
  }
  return -1;
}

const SH_NAMES = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash']);
/** Several words handed on as one text: a word with a space or a mark in it is quoted again. One word is the text itself. */
function textOf(ws: Word[]): string | undefined {
  const t = ws.map((w) => plain(w.t));
  if (t.length < 2) return t[0];
  if (t.some((x) => x.includes('"'))) return undefined;
  return t.map((x) => (/[^\w./\\:=%$~*+-]/.test(x) ? `"${x}"` : x)).join(' ');
}
/** The script a command hands to another shell (`bash -c "..."`, `cmd /c ...`, `eval ...`). */
function handedOn(name: string, args: Word[], shell: Shell): { text: string | undefined; shell: Shell } | undefined {
  if (SH_NAMES.has(name)) {
    for (let i = 0; i < args.length && /^[-+]/.test(args[i]!.t); i++) {
      if (/^-[a-z]*c[a-z]*$/i.test(args[i]!.t)) return { text: textOf(args.slice(i + 1).filter((w) => !/^[-+]/.test(w.t)).slice(0, 1)), shell: 'sh' };
      if (/^[-+]o$/i.test(args[i]!.t)) i++;
    }
  } else if (/^cmd$/.test(name)) {
    const at = args.findIndex((w) => /^\/{1,2}[ck]$/i.test(w.t));
    // Git Bash users write `//s` so that it stays a flag.
    if (at >= 0) return { text: textOf(args.slice(at + 1))?.replace(/(^| )\/\/(?=[a-z](?: |$))/gi, '$1/'), shell: 'dos' };
  } else if (name === 'powershell' || name === 'pwsh') {
    const at = args.findIndex((w) => /^[-/]c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i.test(w.t));
    if (at >= 0 || (args[0] && !/^[-/]/.test(args[0].t))) return { text: textOf(args.slice(at + 1)), shell: 'ps' };
  } else if (shell === 'sh' ? name === 'eval' : shell === 'ps' && /^(?:iex|invoke-expression)$/.test(name)) return { text: textOf(args), shell };
  return undefined;
}

/** The words a recursive delete is given to delete. None when the command is no recursive delete. */
function deleted(name: string, args: Word[], shell: Shell): Word[] {
  if (shell === 'ps') {
    if (!/^(?:remove-item|ri|rm|rmdir|rd|del|erase)$/.test(name) || !args.some((w) => /^-(?:r(?:e(?:c(?:u(?:r(?:se?)?)?)?)?)?(?::\$true)?|rf|fr)$/i.test(w.t))) return [];
    // With a filter only some of the things in the folder go, and -WhatIf deletes nothing.
    return args.some((w) => /^-(?:wh|wi|inc|exc|fil)/i.test(w.t)) ? [] : args.filter((w) => !w.t.startsWith('-'));
  }
  if (shell === 'dos' && /^(?:rd|rmdir|del|erase)$/.test(name)) {
    const flag = (w: Word) => /^(?:\/[a-z](?::[^/]*)?)+$/i.test(w.t);
    return args.some((w) => flag(w) && /\/s/i.test(w.t)) ? args.filter((w) => !flag(w)) : [];
  }
  if (name !== 'rm') return [];
  const end = args.findIndex((w) => w.t === '--');
  const flags = (end < 0 ? args : args.slice(0, end)).filter((w) => /^-./.test(w.t));
  if (!flags.some((w) => /^-[a-z]*r/i.test(w.t) || /^--rec/.test(w.t))) return [];
  return args.filter((w, i) => !flags.includes(w) && i !== end);
}

/** The branch checked out in `dir`, from git's own HEAD file: nothing is started. */
function branchAt(dir: string): string | undefined {
  try {
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
      let git = path.join(d, '.git');
      const st = fs.statSync(git, { throwIfNoEntry: false });
      if (st?.isFile()) git = path.resolve(d, /^gitdir: (.+)/.exec(fs.readFileSync(git, 'utf8'))![1]!.trim());
      if (st) return /^ref: refs\/heads\/(.+)/.exec(fs.readFileSync(path.join(git, 'HEAD'), 'utf8'))?.[1]?.trim();
      if (path.dirname(d) === d) return undefined;
    }
  } catch {
    return undefined;
  }
}

/** A git command: main or master, when a force push would overwrite it. */
function forcePush(args: Word[], c: GuardCtx, at: At): string | undefined {
  let dir = at.dir;
  let i = 0;
  for (; i < args.length && args[i]!.t.startsWith('-'); i++) {
    const t = args[i]!.t;
    if (t === '-C') { i++; dir = args[i] && fullPath(args[i]!.t, c, { ...at, dir }); }
    else if (/^--(?:git-dir|work-tree)/.test(t)) { dir = undefined; if (!t.includes('=')) i++; }
    else if (/^(?:-c|--namespace|--exec-path|--config-env)$/.test(t)) i++;
  }
  const verb = args[i]?.t ?? '';
  if (/^(?:checkout|switch|branch|init|clone|symbolic-ref|rebase|worktree)$/.test(verb)) at.branchMoved = true;
  if (verb !== 'push') return undefined;
  let all = false;
  let tags = false;
  const names: string[] = [];
  for (const rest = args.slice(i + 1); rest.length;) {
    const t = rest.shift()!.t;
    if (/^(?:-n|--dry-run|--delete|-d)$/.test(t)) return undefined;
    if (/^(?:-o|--push-option|--receive-pack|--exec|--repo|--recurse-submodules)$/.test(t)) rest.shift();
    else if (/^--force(?:-with-lease(?:=.*)?)?$/s.test(t) || /^-[a-np-z46]*f[a-z46]*$/.test(t)) all = true;
    else if (t === '--tags') tags = true;
    else if (!t.startsWith('-')) names.push(t);
  }
  const refs = names.slice(1);
  if (!refs.length && all && !tags) refs.push('HEAD');
  for (const r of refs) {
    if ((!all && !r.startsWith('+')) || r.includes('$')) continue;
    const dst = r.replace(/^\+/, '').split(':').at(-1)!;
    const branch = dst !== 'HEAD' && dst !== '@' ? dst : dir === undefined || at.branchMoved ? '' : (c.branchAt ?? branchAt)(dir) ?? '';
    const hit = /^(?:refs\/heads\/)?(main|master)$/.exec(branch)?.[1];
    if (hit) return hit;
  }
  return undefined;
}

const DISK_DEVICE = /^(?:\/dev\/(?:[shv]d[a-z]|xvd|nvme\d|mmcblk|r?disk\d|mapper\/|dm-\d|md\d|disk\/)|(?:\\\\|\/\/)[.?][\\/]physicaldrive)/i;
function wipesDisk(name: string, args: Word[], c: GuardCtx, at: At): boolean {
  const t = args.map((w) => plain(w.t));
  if (t.some((x) => /^(?:\/\?|-\?|--help|--version|-wh?a?t?i?f?)$/i.test(x))) return false;
  if (/^(?:format-volume|clear-disk|diskpart)$/.test(name)) return true;
  if (name === 'format') return t.some((x) => /^[a-z]:[\\/]?$/i.test(x));
  if (name === 'vssadmin') return /^delete$/i.test(t[0] ?? '') && /^shadows$/i.test(t[1] ?? '');
  const device = (x: string) => DISK_DEVICE.test(plain(filled(x, c, at) ?? ''));
  if (/^mkfs(?:\.|$)/.test(name)) return args.some((w) => device(w.t)); // an image file may be formatted
  return name === 'dd' && args.some((w) => w.t.startsWith('of=') && device(w.t.slice(3)));
}

/** Follows a `cd`, and the few other things that change what a later word means. True for a `cd`. */
function follow(name: string, w: Word[], i: number, c: GuardCtx, at: At): boolean {
  if (c.shell === 'ps' ? /^\$(?:env:)?(?:HOME|USERPROFILE)$/i.test(w[0]!.t) && w[1]?.t === '='
    : (i < 0 || /^(?:export|declare|local|readonly|set)$/.test(name)) && w.some((x) => /^(?:HOME|USERPROFILE)=/i.test(x.t))) at.homeMoved = true;
  if (name === 'gh') at.branchMoved = true;
  if (/^(?:popd|pop-location)$/.test(name)) { at.dir = undefined; return true; }
  if (!/^(?:cd|chdir|pushd|sl|set-location|push-location)$/.test(name)) return false;
  const to = w.slice(i + 1).filter((x) => !/^(?:-.+|\/d)$/i.test(x.t));
  at.dir = to.length === 1 && to[0]!.t !== '-' ? fullPath(to[0]!.t, c, at) : !to.length && c.shell === 'sh' ? fullPath('~', c, at) : undefined;
  return true;
}

function judge(command: string, c: GuardCtx, start: At, level: number): string | undefined {
  if (level > MAX_LEVEL) return undefined;
  const stack: At[] = [];
  let at = start;
  for (const w of readItems(command, c.shell)) {
    if (w === 'in') { stack.push(at); at = { ...at }; continue; }
    if (w === 'out') { at = stack.pop() ?? at; continue; }
    const i = programAt(w, c.shell);
    const name = i < 0 ? '' : nameOf(w[i]!);
    if (follow(name, w, i, c, at) || i < 0 || w[i + 1]?.t === '=') continue;
    const args = w.slice(i + 1);
    const next = handedOn(name, args, c.shell);
    if (next?.text) {
      const hit = judge(next.text, { ...c, shell: next.shell }, { ...at }, level + 1);
      if (hit) return hit;
      continue;
    }
    for (const d of deleted(name, args, c.shell)) {
      const p = fullPath(wholeFolder(d.t), c, at);
      const hit = p && deleteWords(p, c);
      if (hit) return hit;
    }
    const branch = name === 'git' ? forcePush(args, c, at) : undefined;
    if (branch) return pushWords(branch);
    if (wipesDisk(name, args, c, at)) return DISK_WORDS;
  }
  return undefined;
}

/** The refusal for a command on the short list, or undefined: it runs. A command that cannot be read runs too. */
export function disasterWords(command: string, c: GuardCtx): string | undefined {
  try {
    return judge(command, c, { dir: c.cwd, homeMoved: false, branchMoved: false }, 0);
  } catch {
    return undefined;
  }
}
