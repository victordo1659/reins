// A shell command that writes file content itself (a heredoc into a file, sed -i, a multi-line echo into a file) is refused with the right tool named.
// The check is a rough read of the command, not a shell parser: it errs toward allowing. A program's own output redirect, a pipe and git are never refused.
const WRITE_WORDS = 'Blocked by Reins: do not write file content through the shell. Use Write for a whole file, or Edit to change part of one.';
const EDIT_WORDS = 'Blocked by Reins: do not edit a file in place through the shell. Use Edit to change part of a file.';
const NOWHERE = /^(\/dev\/null|nul|\$null)$/i;
const WRAPPERS = new Set(['sudo', 'xargs', 'time', 'env', 'nice', 'command', 'exec', 'nohup']);

interface Seg {
  words: string[];
  /** Files its stdout goes to (`>`, `>>`; not stderr, not a duplicated stream, not the null device). */
  out: string[];
  text: string;
}

/** The command with every heredoc body cut out, so text inside a heredoc is never read as a command. */
function withoutBodies(cmd: string): string {
  const keep: string[] = [];
  let end: string | undefined;
  for (const line of cmd.split('\n')) {
    if (end !== undefined) {
      if (line.trim() === end) end = undefined;
      continue;
    }
    keep.push(line);
    const m = /(?<!<)<<-?\s*(['"]?)([\w.-]+)\1/.exec(line);
    if (m) end = m[2];
  }
  return keep.join('\n');
}

/** Splits at unquoted `&&`, `||`, `;`, `|`, `&` and line ends; reads words and stdout redirects outside quotes. */
function segments(cmd: string): Seg[] {
  const segs: Seg[] = [];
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
  const split = (at: number) => {
    flush();
    if (words.length || out.length) segs.push({ words, out, text: cmd.slice(start, at) });
    words = [];
    out = [];
    start = at + 1;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (q) {
      if (c === q) q = '';
      else if (c === '\\' && q === '"' && i + 1 < cmd.length) cur += c + cmd[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      has = true;
    } else if (c === '\\' && i + 1 < cmd.length) {
      cur += c + cmd[++i];
      has = true;
    } else if (c === ' ' || c === '\t' || c === '\r') flush();
    else if (c === '\n' || c === ';' || c === '|') {
      if (c === '|' && cmd[i + 1] === '|') i++;
      split(i);
    } else if (c === '&' && cmd[i + 1] !== '>') {
      if (cmd[i + 1] === '&') i++;
      split(i);
    } else if (c === '>' || (c === '&' && cmd[i + 1] === '>')) {
      // An fd number just before (2>) belongs to the redirect; `&>` sends both streams, which is a program's output.
      const fd = c === '&' ? '' : has && /^\d+$/.test(cur) ? cur : undefined;
      if (c === '&') i++;
      if (fd !== undefined && fd !== '') {
        cur = '';
        has = false;
      } else flush();
      if (cmd[i + 1] === '>') i++;
      const dup = cmd[i + 1] === '&';
      if (dup) i++;
      redir = { skip: dup || (fd !== undefined && fd !== '' && fd !== '1') };
    } else {
      cur += c;
      has = true;
    }
  }
  split(cmd.length);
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
  const catHeredoc = segs.some((s) => heredoc(s) && programAt(s.words).some((i) => nameOf(s.words[i]!) === 'cat'));
  for (const s of segs) {
    for (const i of programAt(s.words)) {
      const prog = nameOf(s.words[i]!);
      const rest = s.words.slice(i + 1);
      if (prog === 'sed' && rest.some((w) => /^-[a-zA-Z]*i/.test(w) || w.startsWith('--in-place'))) return EDIT_WORDS;
      if (prog === 'perl' && rest.some((w) => /^-[a-zA-Z]*i(\.\S*)?$/.test(w))) return EDIT_WORDS;
      if ((prog === 'echo' || prog === 'printf') && s.out.length && rest.some((w) => w.includes('\n') || w.includes('\\n'))) return WRITE_WORDS;
      if (prog === 'cat' && s.out.length && heredoc(s)) return WRITE_WORDS;
      if (prog === 'tee' && (catHeredoc || heredoc(s)) && rest.some((w) => !w.startsWith('-') && !NOWHERE.test(w))) return WRITE_WORDS;
    }
  }
  return undefined;
}
