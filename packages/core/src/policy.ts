import picomatch from 'picomatch';
import { posix } from 'node:path';
import type { Policy } from './compile.js';

export const WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// Windows calls its shell tool PowerShell; treat it exactly like Bash (Phase 0 finding 6).
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);

/**
 * A path as Git Bash on Windows writes it (`/c/x`, `/cygdrive/c/x`) in its Windows spelling. A bare `/c` stays: it is mostly a flag.
 * `///c/x` and `/./c/x` are `/c/x`, so the path is normalised first; exactly two leading slashes are a UNC path and stay.
 */
export function msysPath(p: string): string {
  if (!p.startsWith('/') || /^\/\/(?!\/)/.test(p) || /^\/[a-z]$/i.test(p)) return p;
  const n = posix.normalize(p);
  const drive = /^\/(?:(?:proc\/)?cygdrive\/)?([a-z])(?=[\\/]|$)/i;
  if (drive.test(n)) return n.replace(drive, '$1:').replace(/^([a-z]:)$/i, '$1/');
  // `..` led out of the drive (`/c/../tmp/x`): the normalised path is the one meant.
  return /^\/[a-z][\\/]/i.test(p) ? n : p;
}

// A one-part root path (`/tmp`, `/c`) is mostly a flag (`cmd /c`), so it counts only where it is clearly a path: a root folder by name, or after cd.
const ROOT_DIR = /^\/(?:tmp|usr|etc|var|opt|home|root)\/?$/;
const CD_ROOT = /(?<![\w./$-])(?:cd|pushd|chdir|set-location)[ \t]+(?:--?[\w-]*[ \t]+)*(?!\/d[ \t]+[^\s;&|])["']?(\/[a-z0-9_.-]*)(?=$|[\s;&|)"'])/i;

/** Normalise a tool path: `\` → `/`, `.`/`..` resolved, then relative to cwd when it lies inside it. */
export function relPath(p: string, cwd: string): string {
  const norm = posix.normalize(p.replace(/\\/g, '/'));
  if (!cwd) return norm.replace(/^\.\//, '');
  const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  // Windows paths are case-insensitive, and drive letters arrive in either case.
  const inside = /^[a-z]:\//i.test(root)
    ? norm.toLowerCase().startsWith(root.toLowerCase())
    : norm.startsWith(root);
  return inside ? norm.slice(root.length) : norm.replace(/^\.\//, '');
}

/**
 * A matcher for a workflow glob, with picomatch's defaults: what the `touches` condition tests a tool's path with. A mod gets it through `api.core`, never the package.
 * `dot`: `*` and `**` take dot files too (the owner's path rules: a rule that closes a folder closes all of it).
 */
export const globMatcher = (glob: string, o?: { dot?: boolean }): ((rel: string) => boolean) => picomatch(glob, o);
export { isValidGlob } from './util.js';

function guardHit(policy: Policy, path: string, cwd: string): string | undefined {
  const rel = relPath(path, cwd);
  // Windows and macOS filesystems ignore case, so `MIGRATIONS/x` is the same file as `migrations/x`.
  // Matching without case everywhere is the safe side: a guard may over-block, never under-block.
  return policy.guards.find((g) => picomatch(g, { dot: true, nocase: true })(rel));
}

/** Does `p` lie outside `cwd`? The rule behind `Policy.inside` (M5 plan T1); `~` and variables are not expanded. */
function outside(p: string, cwd: string): boolean {
  const rel = relPath(p, cwd);
  const win = /^([a-z]:[\\/]|[\\/]{2})/i.test(cwd);
  const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  const bare = rel.replace(/\/+$/, '');
  if (win ? bare.toLowerCase() === root.toLowerCase() : bare === root) return false;
  if (rel === '..' || rel.startsWith('../')) return true;
  if (rel === '~' || rel.startsWith('~/')) return true;
  if (rel === '/dev/null') return false;
  if (win) return /^[a-z]:\//i.test(rel) || (rel.startsWith('/') && rel.indexOf('/', 1) > 0);
  return rel.startsWith('/');
}

/**
 * The one policy check (plan 6.4): the refusal reason written for the agent, or null to pass.
 * Reasons say "read-only" or "guarded" so the receipt can count them.
 */
export function checkTool(policy: Policy, tool: string, input: any, cwd: string): string | null {
  const isWrite = WRITE_TOOLS.has(tool);
  const isShell = SHELL_TOOLS.has(tool);
  if (!isWrite && !isShell) return null;

  if (policy.pendingGate) {
    return `Blocked by Reins: waiting for gate "${policy.pendingGate}". Edits unlock after it passes.`;
  }
  if (policy.mode === 'read-only') {
    // ponytail: every shell command counts as a write in a read-only step; a read-only shell
    // allowlist (ls, git log, …) would need a real command parser.
    return isShell
      ? 'Blocked by Reins: this step is read-only, so shell commands are blocked. Use Read, Grep and Glob.'
      : 'Blocked by Reins: this step is read-only. Finish the step; edits unlock after the gate.';
  }
  if (isShell && !policy.allowShell) {
    return 'Blocked by Reins: shell commands are not allowed in this step.';
  }
  if (isShell && policy.shellCheck) {
    const why = policy.shellCheck(String(input?.command ?? ''), tool);
    if (why) return `Blocked by Reins: ${why}`;
  }

  if (isWrite) {
    const p = input?.file_path ?? input?.path ?? input?.notebook_path;
    if (policy.inside && typeof p === 'string' && outside(p, cwd)) {
      return `Blocked by Reins: ${p} is outside this task's folder, which a parallel run guards. Write only inside ${cwd}.`;
    }
    if (policy.writeOnly && (typeof p !== 'string' || !policy.writeOnly.some((w) => picomatch(w, { dot: true, nocase: true })(relPath(p, cwd))))) {
      return `Blocked by Reins: this helper may write only its own files (${policy.writeOnly.join(', ')}). Leave ${typeof p === 'string' ? relPath(p, cwd) : 'that path'} to the main agent.`;
    }
    const g = typeof p === 'string' ? guardHit(policy, p, cwd) : undefined;
    const who = g === undefined ? undefined : policy.owners?.[g];
    if (who) return `Helper ${who} owns ${relPath(p, cwd)} until it ends.`;
    return g ? `Blocked by Reins: ${relPath(p, cwd)} is guarded (${g}). Do not touch it.` : null;
  }

  // ponytail: a shell command is refused when any word in it names a guarded path, reads
  // included. Conservative on purpose; it misses paths built at runtime (variables, globs).
  const command = String(input?.command ?? '');
  const split = (text: string) => text.split(/[\s"'`;|&<>()]+/).filter(Boolean);
  const words = split(command);
  // Git Bash on Windows: `/c/x` is `c:/x`, and an unquoted `\` is dropped (the scan does not know the quotes, so a word is read both ways).
  const msys = tool === 'Bash' && /^[a-z]:[\\/]/i.test(cwd);
  const read = (w: string): string[] => (!msys ? [w] : w.includes('\\') ? [msysPath(w), msysPath(w.replace(/\\(.)/g, '$1'))] : [msysPath(w)]);
  // The command runs in its `workdir`, so a relative word names a file there. It may also `cd` away first, so each word is judged both as seen
  // from the project folder and from `workdir`, and either hit refuses.
  const dir = typeof input?.workdir === 'string' && input.workdir ? input.workdir.replace(/\\/g, '/') : undefined;
  const at = (w: string) => (dir === undefined || /^([\\/~]|[a-z]:)/i.test(w) ? w : `${dir}/${w.replace(/\\/g, '/')}`);
  if (dir !== undefined) {
    if (policy.inside && outside(dir, cwd)) return `Blocked by Reins: this command runs in ${input.workdir}, outside this task's folder, which a parallel run guards.`;
    const g = guardHit(policy, dir, cwd);
    if (g) return `Blocked by Reins: this command runs in ${relPath(dir, cwd)}, which is guarded (${g}).`;
  }
  if (policy.inside) {
    // Text with spaces inside quotes (a commit message, CSS) is one word, not a list of paths; it counts as a path only when the whole text is one.
    // ponytail: not for a command that runs a string (`-c`, `cmd /c`, `-Command`, eval, iex), where the text is code; its words are checked one by one as before.
    const runs = /(?:^|\s)-(?:c|lc|e|command|encodedcommand)\s|\b(?:bash|sh|zsh|dash)(?:\.exe)?["']?\s+(?:-[a-z]+\s+)*-[a-z]*c\s|\bcmd(?:\.exe)?["']?\s[^|;&]*?\/[ck]\b|\b(?:eval|iex|invoke-expression|start-process)\b/i.test(command);
    const texts: string[] = [];
    // Double quotes with `$(...)` in them (in Bash also backticks) run that part, so they stay code.
    const bare = runs ? command : command.replace(/"([^"]*)"|'([^']*)'/g, (m, a, b) => { const s = (a ?? b) as string; if (!/\s/.test(s) || (a !== undefined && (s.includes('$(') || (tool === 'Bash' && s.includes('`'))))) return m; texts.push(s); return ' '; });
    const checked = runs ? words : [...split(bare), ...texts];
    // On Windows `outside` takes a one-part root path for a flag (elsewhere it is outside already).
    const onDrive = /^[a-z]:[\\/]/i.test(cwd);
    const hit = (onDrive ? CD_ROOT.exec(runs ? command : bare)?.[1] : undefined)
      ?? checked.flatMap((w) => w.split('=')).find((w) => (/[\\/]/.test(w) || w.startsWith('~') || w === '..') && ((onDrive && ROOT_DIR.test(w)) || read(w).some((r) => outside(r, cwd) || outside(at(r), cwd))));
    if (hit) return `Blocked by Reins: this command names ${hit}, outside this task's folder, which a parallel run guards.`;
  }
  // The script name in `npm test` or `yarn run build` is not a path, though a folder may have the same name.
  const paths = split(command.replace(/(^|[;&|\n(]\s*)((?:npm|pnpm|yarn)(?:\.cmd|\.ps1)?[ \t]+(?:run(?:-script)?[ \t]+)?)\w[\w:.-]*(?=$|[\s;&|)])/gi, '$1$2'));
  // The part after `=` names a file too (`--out=migrations/x`).
  for (const w of paths.flatMap((w) => (w.includes('=') ? [w, ...w.split('=').slice(1).filter(Boolean)] : [w]))) {
    for (const seen of read(w).flatMap((r) => [at(r), r])) {   // `workdir` first: it names the file the command most likely means
      const g = guardHit(policy, seen, cwd);
      if (g) return `Blocked by Reins: this command touches ${relPath(seen, cwd)}, which is guarded (${g}).`;
    }
  }
  return null;
}
