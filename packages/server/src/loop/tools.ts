// The loop's tool table (spec 4.2): the usual coding-agent names and inputs, as data. The engine looks a tool up here and never switches on a name.
// Every path a file tool touches is confined first (paths.ts); `run` is given the confined path.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import picomatch from 'picomatch';
import { sniff, type Media, type Policy } from '@reins/core';
import { HOME_UNKNOWN_WORDS, homeGuard, readBounded, readBoundedSync, replaceFile, type Bounded } from './fileio.js';
import { HOME_WORDS, homeCloses, isUnder, toRel, walkFiles, type FsLike } from './paths.js';
import { HOME_NAMED_WORDS, namesHome, runShell } from './shell.js';
import { fileWriteWords, writeTargets } from './shell-guard.js';
import type { BgChat } from '../mods/types.js';
import type { ToolSpec } from './types.js';

export type ToolClass = 'read' | 'write' | 'shell';

export interface ToolCtx {
  cwd: string;
  home: string;
  policy: () => Policy;
  signal: AbortSignal;
  /** W49 T9: a tool that streams output calls this on every chunk: the call is not silent. */
  alive?: (() => void) | undefined;
  /** The host's sanitizer; with `max` the result is cut after redacting without ending on the start of a key. */
  redact: (text: string, max?: number) => string;
  /** Redacts a whole text: no trim of an ending that could be the start of a key. */
  redactAll: (text: string) => string;
  /** Stores bytes in the media store and answers their ref (the engine's host). Undefined: the host has no store, so a tool answers text only. */
  putMedia?: ((buf: Buffer, name: string) => Promise<Media>) | undefined;
  platform: NodeJS.Platform;
  /** Windows: the shell of this chat is Git Bash (`shellToolName`). */
  gitBash?: boolean | undefined;
  /** The host's `holdsSecret`: Write and Edit refuse a file that would hold a known key. Undefined: nothing is checked (a host with no redactor). */
  holdsSecret?: ((text: string) => boolean) | undefined;
  /** Works out the key-free env a shell command gets, once per command (the host's `shellEnv`). Undefined: the shell refuses to run. */
  env?: (() => NodeJS.ProcessEnv) | undefined;
  /** A new redactor for one output stream (the host's `redactStream`). Undefined: the shell refuses to run. */
  redactStream?: (() => { push(text: string): string; end(): string }) | undefined;
  fs?: FsLike;
  /** Entries a Glob or Grep looks at before it stops (tests lower it). */
  maxEntries?: number;
  /** The clock of the one deadline of a Glob or Grep call (tests move it). */
  now?: () => number;
  /** This chat's file reads: real path to the mtime (ms) Read saw. Write and Edit refuse an existing file that is not here or has changed. Undefined: nothing is enforced. */
  reads?: Map<string, number>;
  /** Reads that count only after this reply's calls: the engine moves them into `reads`. Undefined: they go into `reads` at once. */
  seenLater?: Map<string, number>;
  /** This chat's background registry (the host's `background`): the shell moves a command there. Undefined: no registry. */
  background?: BgChat | undefined;
  /** The chat's spill folder, where a background command's log goes. */
  outDir?: string | undefined;
}

export interface Todo {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

/** What `confine` decided: the real path the tool opens, and the real cwd that relative paths are shown against. */
export interface Target {
  abs: string;
  root: string;
  /**
   * Set when the user approved a path outside the project: a Glob or Grep stays inside this path (not the cwd), and shows its results relative
   * to it. The Reins home is refused all the same.
   */
  scope?: string;
  /** This chat's spilled-output folder, for a read (4.1): a Glob or Grep result in it passes the same check the target did. */
  open?: string;
}

export interface ToolOut {
  text: string;
  isError?: boolean;
  /** Set when `text` was cut by the tool itself: the whole of it, for the file the engine writes. */
  full?: string;
  /** Set when `text` was cut by the tool itself and the whole was not kept: how many characters are gone. */
  lost?: number;
  /** Files the tool returns (an image, a PDF): refs of stored bytes; the text stays in `text`. */
  media?: Media[];
  /** True: the chat shows this answer's media right after the tool bead (the tool event carries it). */
  show?: true;
}

export interface Tool {
  name: string;
  class: ToolClass;
  description: string;
  /** Plain words for the feed, with `{field}` holes filled from the input. */
  words?: string;
  /** A JSON Schema object. The engine checks the input against `properties` and `required` before anything else. */
  schema: { type: 'object'; properties: Record<string, Prop>; required: string[]; additionalProperties: false };
  /** The input field that names the path the tool touches. `optional`: the cwd when it is missing. */
  path?: { arg: string; optional?: boolean };
  /** The tool pages its own output (offset, limit), so a long result is not sent to a file. */
  pages?: true;
  /** A refusal that needs only the input (and where the Reins home, the cwd and the platform are). `shellGuard` false: the shell's write check is off. */
  refuse?(input: Record<string, unknown>, ctx: { home: string; cwd: string; platform: NodeJS.Platform; gitBash?: boolean | undefined; shellGuard?: boolean; keep?: () => string[]; warned?: Set<string> }): string | undefined;
  /** Absent for a tool that cannot run. */
  run?(input: Record<string, unknown>, ctx: ToolCtx, t: Target): ToolOut | Promise<ToolOut>;
}

interface Prop {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array';
  description: string;
  /** For an array: the shape of each element (an object with these properties). */
  items?: Tool['schema'];
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

export const RESULT_CAP = 100_000;
export const CUT_NOTE = '\n[output cut]';
export const READ_NOTE = '[output cut: use offset to read more]';
/** The most of one line that one Read shows: the cap less room for the line number and the notes. */
const LINE_PART = RESULT_CAP - 300;
export const MAX_LINES = 2000;
export const MAX_PATHS = 500;
export const MAX_MATCHES = 500;
export const MAX_GREP_FILE = 2 * 1024 * 1024;
export const MAX_GREP_BYTES = 50 * 1024 * 1024;
// Read and Edit hold a whole file in memory; a bigger one is for Grep.
export const MAX_FILE = 20 * 1024 * 1024;
/** A line longer than this is not matched; one file may match for 2 s, one Grep call for 10 s. */
export const MAX_LINE = 10_000;
export const FILE_MS = 2000;
export const CALL_MS = 10_000;
const BINARY_PEEK = 8192;
const LINE_SHOWN = 500;
export const HARD_LINK_WORDS = 'Blocked by Reins: this file has other names (hard links), so Reins will not change it.';

const ok = (text: string): ToolOut => ({ text });
const fail = (text: string): ToolOut => ({ text, isError: true });
/** A file is code and data: it is not silently redacted, it is not written. The words never repeat the text. */
export const KEY_IN_FILE_WORDS = 'That content holds a saved key, so it was not written.';
/** A key in the path the model gave, or in the path it resolves to: a file name is text that reaches the disk too. Checked before any folder or file is made. */
const nameHoldsSecret = (ctx: ToolCtx, input: Record<string, unknown>, t: Target): boolean =>
  !!ctx.holdsSecret && (ctx.holdsSecret(String(input.file_path)) || ctx.holdsSecret(t.abs));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// ponytail: only the first 8 KB is looked at, so a NUL later in a file is not seen; a full scan costs a pass over every file.
const isBinary = (buf: Buffer) => buf.subarray(0, BINARY_PEEK).includes(0);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const code = (e: unknown) => (e as { code?: string })?.code;

/**
 * `text` redacted whole, and at most `max` characters: when it is longer, it is cut after redacting (`redact(text, max)` never ends on the start
 * of a key) and `note` is added. The one place a result is cut and redacted (spec 8.3 choke point 3).
 */
export function cutText(redact: ToolCtx['redact'], redactAll: ToolCtx['redactAll'], text: string, max = RESULT_CAP, note = CUT_NOTE): string {
  const full = redactAll(text);
  return full.length <= max ? full : redact(text, Math.max(0, max - note.length)) + note;
}

// ---- file tools -------------------------------------------------------------------------------------------------------------------

const rel = (t: Target, ctx: ToolCtx, abs = t.abs) => toRel(abs, t.root, ctx.platform);
/** An mtime in whole ms, the same number from a bigint stat and a plain one. */
const ms = (m: number | bigint) => Math.floor(Number(m));
/** Why Write or Edit must wait: the file exists and this chat has not read it, or it changed since. A new file, or no map, passes. */
const mustRead = (ctx: ToolCtx, t: Target, shown: string): string | undefined => {
  if (!ctx.reads) return undefined;
  let st: fs.BigIntStats;
  try {
    st = fs.lstatSync(t.abs, { bigint: true });
  } catch {
    return undefined;
  }
  if (!st.isFile()) return undefined;
  const seen = ctx.reads.get(t.abs);
  if (seen === undefined) return `${shown} already exists and has not been read in this chat. Read it first.`;
  return seen === ms(st.mtimeMs) ? undefined : `${shown} changed since you read it. Read it first.`;
};
/** Reins' own write counts as a read of the new content. */
const wrote = (ctx: ToolCtx, t: Target) => {
  ctx.seenLater?.delete(t.abs);   // a refused Edit's older mark must not replace this one at the end of the reply
  try {
    ctx.reads?.set(t.abs, ms(fs.lstatSync(t.abs, { bigint: true }).mtimeMs));
  } catch {
    ctx.reads?.delete(t.abs);
  }
};
const notFound = (e: unknown, shown: string) => (code(e) === 'ENOENT' || code(e) === 'ENOTDIR' ? fail(`File not found: ${shown}`) : fail(`Cannot read ${shown}: ${errText(e)}`));
const overWords = (shown: string, what: string) => `${shown} is over ${MAX_FILE / 1024 / 1024} MB${what}`;
const sizeWords = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const read: Tool = {
  name: 'Read',
  class: 'read',
  description: 'Reads a text file and returns its lines numbered from 1. At most 2000 lines and 100000 characters per call; use offset and limit to read more. Each line starts with its number and a tab. Read only the part you need. A missing file just returns an error. Images and PDFs come back as the file itself.',
  words: 'Read the file {file_path}',
  schema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'The file to read (any path).' },
      offset: { type: 'integer', description: 'The line number to start at (from 1).', minimum: 1 },
      limit: { type: 'integer', description: 'How many lines to read.', minimum: 1 },
      column: { type: 'integer', description: 'Only for a line too long for one call: the character of the line at offset to start at (from 1).', minimum: 1 },
    },
    required: ['file_path'],
    additionalProperties: false,
  },
  path: { arg: 'file_path' },
  pages: true,
  async run(input, ctx, t) {
    const shown = rel(t, ctx);
    let kind: fs.Stats;
    try {
      kind = await fs.promises.lstat(t.abs);
    } catch (e) {
      return notFound(e, shown);
    }
    if (kind.isDirectory()) return fail(`${shown} is a folder, not a file. Use Glob to list what is in it.`);
    if (!kind.isFile()) return fail(`${shown} is not a regular file, so Reins does not open it.`);
    // The bytes are counted as they are read from the open file, not taken from the size seen above: a file that grows is cut off, never loaded whole.
    let got: Awaited<ReturnType<typeof readBounded>>;
    try {
      got = await readBounded(t.abs, MAX_FILE, ctx.signal);
    } catch (e) {
      return notFound(e, shown);
    }
    if (got === 'aborted') return fail('Interrupted.');
    if (got === 'notfile') return fail(`${shown} is not a regular file, so Reins does not open it.`);
    const buf = got.buf;
    const type = sniff(buf.subarray(0, BINARY_PEEK));
    const sendable = type.kind === 'image' || type.kind === 'audio' || type.mime === 'application/pdf';
    const homed = homeGuard(ctx.home)(got.st);
    if (homed !== 'ok') return fail(homed === 'home' ? HOME_WORDS : HOME_UNKNOWN_WORDS);
    // Recorded before any refusal below: a file Read will not show (binary, too big) must still be replaceable by Write.
    ctx.reads?.set(t.abs, ms(got.st.mtimeMs));
    ctx.seenLater?.delete(t.abs);
    if (got.over) return fail(overWords(shown, sendable ? ', too big for Read to send.' : '. Use Grep to find what you need in it.'));
    if (sendable && ctx.putMedia) {
      const m = await ctx.putMedia(buf, path.basename(t.abs));
      return { text: `Read ${shown}: ${m.mime}, ${sizeWords(m.size)}, not scanned for keys.`, media: [m] };
    }
    if (isBinary(buf)) return fail(`${shown} looks like a binary file, so Read does not open it.`);
    const lines = buf.toString('utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (!lines.length) return ok(`${shown} is empty.`);
    const offset = (input.offset as number | undefined) ?? 1;
    if (offset > lines.length) return fail(`offset ${offset} is past the end of ${shown}, which has ${lines.length} lines.`);
    const end = Math.min(offset - 1 + Math.min((input.limit as number | undefined) ?? MAX_LINES, MAX_LINES), lines.length);
    // A first line longer than one call shows is read in parts. The parts are cut from the REDACTED line, so no key can come out in two halves.
    const column = (input.column as number | undefined) ?? 1;
    let first = lines[offset - 1]!.replace(/\r$/, '');
    if (column > 1 || first.length > LINE_PART) first = ctx.redactAll(first);
    if (column > 1 && column > first.length) return fail(`column ${column} is past the end of line ${offset} of ${shown}, which has ${first.length} characters.`);
    first = first.slice(column - 1);
    if (first.length > LINE_PART) {
      const part = first.slice(0, LINE_PART).replace(/[\ud800-\udbff]$/, '');
      return ok(`${String(offset).padStart(6)}\t${part}\n[Line ${offset} goes on: use offset ${offset} and column ${column + part.length} for the rest of it, or Grep.]\n${READ_NOTE}`);
    }
    lines[offset - 1] = first;
    const out: string[] = [];
    let size = 0;
    let at = offset - 1;
    // Collects a little more than the cap; cutText below does the exact, redaction-safe cut.
    for (; at < end && size <= RESULT_CAP; at++) {
      const line = `${String(at + 1).padStart(6)}\t${lines[at]!.replace(/\r$/, '')}`;
      out.push(line);
      size += line.length + 1;
    }
    const more = at < lines.length;
    return ok(cutText(ctx.redact, ctx.redactAll, out.join('\n') + (more ? `\n${READ_NOTE}` : ''), RESULT_CAP, `\n${READ_NOTE}`));
  },
};

type RefuseCtx = Parameters<NonNullable<Tool['refuse']>>[1];

/** A script's text for the keep guard to scan: at most 64 KB, undefined when it cannot be read. */
function readScript(file: string): string | undefined {
  try {
    return fs.readFileSync(file).subarray(0, 65536).toString('utf8');
  } catch {
    return undefined;
  }
}

/** The keep guard (spec D4): refuses once per `key` a write or delete of a file this process cannot read; the same call again runs. */
function keepWords(targets: string[], c: RefuseCtx, key: string): string | undefined {
  if (!targets.length || !c.keep || c.warned?.has(key)) return undefined;
  const norm = (p: string) => (c.platform === 'win32' ? p.toLowerCase() : p);
  const kept = new Set(c.keep().map(norm));
  const hit = targets.find((p) => kept.has(norm(p)));
  if (!hit) return undefined;
  c.warned?.add(key);
  const p = path.relative(c.cwd, hit).replace(/\\/g, '/');
  return `Not run: this would overwrite (or delete) ./${p}. That file was here before this chat and Reins cannot read it to back it up, so nothing could bring it back. Move it aside first (mv ${p} ${p}.orig) or write your build somewhere else. To go ahead anyway, do the same again.`;
}

/** The Write and Edit `refuse`: the keep guard on the file path (key `<tool>:<abs path>`). */
const keepFile = (tool: string): NonNullable<Tool['refuse']> => (input, c) => {
  if (c.shellGuard === false || typeof input.file_path !== 'string') return undefined;
  const abs = path.resolve(c.cwd, input.file_path);
  return keepWords([abs], c, `${tool}:${abs}`);
};

const write: Tool = {
  name: 'Write',
  class: 'write',
  refuse: keepFile('Write'),
  description: 'Writes a file, replacing it if it exists. Read an existing file first: Write refuses one you have not read. Creates the folders it needs. To change part of a file, use Edit. After a successful write do not read the file again; the result is reliable.',
  words: 'Write the file {file_path}',
  schema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'The file to write (any path).' },
      content: { type: 'string', description: 'The whole new content of the file.' },
    },
    required: ['file_path', 'content'],
    additionalProperties: false,
  },
  path: { arg: 'file_path' },
  run(input, ctx, t) {
    const shown = rel(t, ctx);
    if (Buffer.byteLength(input.content as string) > MAX_FILE) return fail(`The content is over ${MAX_FILE / 1024 / 1024} MB, too big to write.`);
    if (ctx.holdsSecret?.(input.content as string) || nameHoldsSecret(ctx, input, t)) return fail(KEY_IN_FILE_WORDS);
    try {
      const st = (() => {
        try {
          return fs.lstatSync(t.abs);
        } catch {
          return undefined;
        }
      })();
      if (st && !st.isFile()) return fail(`${shown} exists and is not a file, so Write cannot replace it.`);
      if (st && st.nlink > 1) return fail(HARD_LINK_WORDS);
      const unread = mustRead(ctx, t, shown);
      if (unread) return fail(unread);
      let content = input.content as string;
      let note = '';
      const had = st ? readBoundedSync(t.abs, MAX_FILE) : undefined;
      if (had && typeof had !== 'string' && !had.over && !isBinary(had.buf)) {
        const before = had.buf.toString('utf8');
        // Read showed the letters it could not decode as U+FFFD: written back, they are gone for good.
        if (content.includes('\ufffd') && !Buffer.from(before, 'utf8').equals(had.buf)) return fail(`${shown} is not UTF-8 text, and the content has the \ufffd that stands for its letters, so writing it would lose them. Nothing was changed. Convert the file to UTF-8 first, or change it with a command that knows its encoding.`);
        // Read does not show a byte order mark, and Windows PowerShell 5.1 reads a script without one as ANSI: the file keeps it.
        if (before.startsWith('\ufeff') && !content.startsWith('\ufeff')) {
          content = `\ufeff${content}`;
          note = ' (its byte order mark was kept)';
        }
        // Read does not show Windows line ends, so a file that has only those keeps them.
        if (!content.includes('\r\n') && /\r\n/.test(before) && !/(^|[^\r])\n/.test(before)) {
          content = toCrlf(content);
          if (content.includes('\n')) note += ' (its Windows line ends were kept)';
        }
      }
      fs.mkdirSync(path.dirname(t.abs), { recursive: true });
      replaceFile(t.abs, content);
      wrote(ctx, t);
      return ok(`Wrote ${Buffer.byteLength(content)} bytes to ${shown}${note}`);
    } catch (e) {
      return fail(`Cannot write ${shown}: ${errText(e)}`);
    }
  },
};

const count = (text: string, find: string) => {
  let n = 0;
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + find.length)) n++;
  return n;
};

const toLf = (s: string) => s.replace(/\r\n/g, '\n');
const toCrlf = (s: string) => s.replace(/\r?\n/g, '\r\n');
/** The line end used at `at`: of the first line break from there on, else of the last one before. */
const eolAt = (text: string, at: number): string => {
  let k = text.indexOf('\n', at);
  if (k < 0) k = text.lastIndexOf('\n', at);
  return k > 0 && text[k - 1] === '\r' ? '\r\n' : '\n';
};
/** `old` (LF) replaced in a text that has CRLF line ends, some or all: it matches over either kind, and the new text takes the line end of its place. */
function replaceOverEols(text: string, old: string, now: string, all: boolean): string {
  const flat = toLf(text);
  let out = '', i = 0, j = 0;   // i in text, j the same place in flat
  const move = (to: number) => { for (; j < to; j++) i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1; };
  for (let hit = flat.indexOf(old); hit >= 0; hit = all ? flat.indexOf(old, hit + old.length) : -1) {
    const from = i;
    move(hit);
    out += text.slice(from, i) + (eolAt(text, i) === '\r\n' ? toCrlf(now) : now);
    move(hit + old.length);
  }
  return out + text.slice(i);
}

const EDIT_AROUND = 60;
// Under the engine's SPILL_AT, so these lines are never cut.
const EDIT_SHOWN_MAX = 12_000;

/**
 * A refused Edit of a file not read (or changed since) answers with the lines around `old`, and they count as a read, so the same call can be
 * sent again. Undefined (the plain refusal, nothing marked): not UTF-8, `old` not found exactly once, or too long to show.
 * The mark waits for the end of the reply, so a later Write or Edit in the same reply is still refused. Known limit: a user rule that blocks only
 * Read does not see these lines, as with Grep.
 */
function editLines(ctx: ToolCtx, t: Target, shown: string, got: Bounded, old: string): string | undefined {
  const text = got.buf.toString('utf8');
  if (isBinary(got.buf) || !Buffer.from(text, 'utf8').equals(got.buf)) return undefined;
  const all = toLf(text);
  const want = toLf(old);
  if (count(all, want) !== 1) return undefined;
  const first = all.slice(0, all.indexOf(want)).split('\n').length - 1;
  const size = want.replace(/\n$/, '').split('\n').length;
  const lines = all.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const from = Math.max(0, first - EDIT_AROUND);
  const why = ctx.reads!.has(t.abs) ? 'changed since you read it' : 'has not been read in this chat';
  const out = ctx.redactAll(
    `${shown} ${why}, so nothing was changed. The lines around old_string are below and count as a read. If the edit is still right, send the same call again.\n` +
      lines.slice(from, first + size + EDIT_AROUND).map((l, i) => `${String(from + i + 1).padStart(6)}\t${l}`).join('\n'),
  );
  if (out.length > EDIT_SHOWN_MAX) return undefined;
  (ctx.seenLater ?? ctx.reads!).set(t.abs, ms(got.st.mtimeMs));
  return out;
}

/**
 * The one place `old` matches when each line is compared without its indentation and trailing whitespace, or undefined (no place, or more than one:
 * a guess is never made). The span is whole lines. It is taken only when every non-blank line differs in indentation by the same text, made of one
 * indent character (tabs and spaces never mix); `repl` is then shifted by that difference. Any other difference is refused like no match.
 */
function looseMatch(text: string, old: string, repl: string): { start: number; upto: number; text: string } | undefined {
  const want = old.split(/\r?\n/);
  if (want.at(-1) === '') want.pop();
  if (!want.some((l) => l.trim() !== '')) return undefined;
  const lines = text.split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  const found: number[] = [];
  for (let i = 0; i + want.length <= lines.length; i++) if (want.every((w, k) => w.trim() === lines[i + k]!.trim())) found.push(i);
  if (found.length !== 1) return undefined;
  const i = found[0]!;
  const last = lines[i + want.length - 1]!;
  // Whole lines taken out (old_string ends with its line break, new_string is empty): the break goes too, or a blank line stays.
  const drop = repl === '' && /\n$/.test(old);
  const upto = (drop ? starts[i + want.length] : undefined) ?? starts[i + want.length - 1]! + last.replace(/\r$/, '').length;
  const indent = (l: string) => /^[ \t]*/.exec(l)![0];
  // The shift of each non-blank line: `+` text the file has more, `-` text old_string has more. Zero is `+`.
  const shifts = new Set<string>();
  want.forEach((w, k) => {
    if (w.trim() === '') return;
    const had = indent(w);
    const has = indent(lines[i + k]!);
    if (has.length >= had.length && has.endsWith(had)) shifts.add(`+${has.slice(0, has.length - had.length)}`);
    else if (had.endsWith(has)) shifts.add(`-${had.slice(0, had.length - has.length)}`);
    else shifts.add('?');
  });
  const [shift] = shifts;
  if (shifts.size !== 1 || shift === '?' || !/^[+-]( +|\t+)?$/.test(shift!)) return undefined;
  const by = shift!.slice(1);
  const eol = eolAt(text, starts[i]!);
  const body = repl.split(/\r?\n/);
  // old_string ended with a line break, which the span leaves to the file: drop the one new_string ends with.
  if (/\n$/.test(old) && body.at(-1) === '') body.pop();
  const out: string[] = [];
  for (const l of body) {
    if (l.trim() === '') out.push(l);
    else if (shift!.startsWith('+')) out.push(by + l);
    else if (l.startsWith(by)) out.push(l.slice(by.length));
    else return undefined;
  }
  return { start: starts[i]!, upto, text: out.join(eol) };
}

const edit: Tool = {
  name: 'Edit',
  class: 'write',
  refuse: keepFile('Edit'),
  description: 'Replaces text in an existing file. old_string must appear exactly once unless replace_all is true. Read the file first; Edit refuses one you have not read. Read shows each line as a number, a tab, then the text: old_string is only the text after the tab, never the number. After a successful edit do not read the file again, unless the result says old_string matched loosely.',
  words: 'Change the file {file_path}',
  schema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'The file to edit (any path).' },
      old_string: { type: 'string', description: 'The text to replace. Must be unique in the file unless replace_all is true.' },
      new_string: { type: 'string', description: 'The text to put in its place.' },
      replace_all: { type: 'boolean', description: 'Replace every occurrence of old_string.' },
    },
    required: ['file_path', 'old_string', 'new_string'],
    additionalProperties: false,
  },
  path: { arg: 'file_path' },
  // Synchronous on purpose: the read and the write happen with no await between, so two sessions in one process never interleave a read-modify-write.
  run(input, ctx, t) {
    const shown = rel(t, ctx);
    const old = input.old_string as string;
    const now = input.new_string as string;
    if (nameHoldsSecret(ctx, input, t)) return fail(KEY_IN_FILE_WORDS);
    if (old === '') return fail('old_string is empty. To make a new file use Write.');
    if (old === now) return fail('old_string and new_string are the same, so there is nothing to change.');
    try {
      const kind = fs.lstatSync(t.abs);
      if (kind.isDirectory()) return fail(`${shown} is a folder, not a file.`);
      if (!kind.isFile()) return fail(`${shown} is not a regular file, so Reins does not open it.`);
      const got = readBoundedSync(t.abs, MAX_FILE);
      if (got === 'notfile' || got === 'stopped') return fail(`${shown} is not a regular file, so Reins does not open it.`);
      if (got.over) return fail(overWords(shown, ', too big to edit.'));
      if (got.st.nlink > 1n) return fail(HARD_LINK_WORDS);
      const unread = mustRead(ctx, t, shown);
      if (unread) return fail(editLines(ctx, t, shown, got, old) ?? unread);
      const buf = got.buf;
      const text = buf.toString('utf8');
      // Text that does not survive a round trip through UTF-8 would be damaged by the write.
      if (isBinary(buf) || !Buffer.from(text, 'utf8').equals(buf)) return fail(`${shown} is not plain UTF-8 text, so Edit does not change it.`);
      // The model writes line breaks as \n. In a file with CRLF, some or all, old_string matches over either kind and each place keeps its own; an LF file stays LF.
      const crlf = text.includes('\r\n');
      const n = crlf ? count(toLf(text), toLf(old)) : count(text, old);
      const all = input.replace_all === true;
      if (n === 0 && !all) {
        const hit = looseMatch(text, old, now);
        if (hit) {
          let next = text.slice(0, hit.start) + hit.text + text.slice(hit.upto);
          // A match of the first line takes its byte order mark with it (a trim drops it): it goes back.
          if (text.startsWith('\ufeff') && !next.startsWith('\ufeff')) next = `\ufeff${next}`;
          if (Buffer.byteLength(next) > MAX_FILE) return fail(`The result would be over ${MAX_FILE / 1024 / 1024} MB, too big to edit. Change less at once.`);
          if (ctx.holdsSecret?.(next)) return fail(KEY_IN_FILE_WORDS);
          replaceFile(t.abs, next);
          wrote(ctx, t);
          return ok(`Edited ${shown}: replaced 1 occurrence. old_string matched loosely (whitespace and indentation differed); read the changed lines to check them.`);
        }
      }
      if (n === 0) return fail(`old_string was not found in ${shown}. Read the file again and copy the text exactly.`);
      if (n > 1 && !all) return fail(`old_string was found ${n} times in ${shown}; add more context or set replace_all.`);
      const [whole, part] = crlf ? [toLf(text), toLf(old)] : [text, old];
      if (!all && whole.indexOf(part) !== whole.lastIndexOf(part)) return fail(`old_string was found in two places that overlap in ${shown}; add more context.`);
      // The size of the result is known before the result is built, so a replacement that blows a file up is refused, not allocated.
      const grown = buf.length + (all ? n : 1) * (Buffer.byteLength(crlf ? toCrlf(now) : now) - Buffer.byteLength(crlf ? toLf(old) : old));
      if (grown > MAX_FILE) return fail(`The result would be over ${MAX_FILE / 1024 / 1024} MB, too big to edit. Change less at once.`);
      // split/join, not replace(): a $ in new_string is text.
      const next = crlf ? replaceOverEols(text, toLf(old), toLf(now), all) : all ? text.split(old).join(now) : text.slice(0, text.indexOf(old)) + now + text.slice(text.indexOf(old) + old.length);
      // The whole candidate: a key can be made by the join of the old text, the new text and what is around them.
      if (ctx.holdsSecret?.(next)) return fail(KEY_IN_FILE_WORDS);
      replaceFile(t.abs, next);
      wrote(ctx, t);
      return ok(`Edited ${shown}: replaced ${all ? n : 1} ${(all ? n : 1) === 1 ? 'occurrence' : 'occurrences'}.`);
    } catch (e) {
      return notFound(e, shown);
    }
  },
};

// ---- search tools ------------------------------------------------------------------------------------------------------------------

const dotdot = (pattern: unknown) =>
  typeof pattern === 'string' && pattern.split(/[\\/]/).includes('..')
    ? `Blocked by Reins: a pattern may not have .. segments (${pattern.slice(0, 200)}).`
    : undefined;

const ci = (platform: NodeJS.Platform) => platform === 'win32' || platform === 'darwin';
// A model on Windows writes src\**\*.ts; picomatch would take the backslash for an escape.
const slashes = (p: string, platform: NodeJS.Platform) => (platform === 'win32' ? p.replace(/\\/g, '/') : p);

interface WalkState {
  stopped?: 'entries' | 'deadline';
  single?: boolean;
}

/** One deadline for a whole Glob or Grep call: the walk, the reads and the matching. */
const DEADLINE_WORDS = (tool: string) => `${tool} stopped: it ran longer than ${CALL_MS / 1000} s`;

/**
 * The files below the target that pass confinement, one by one (spec 4.3: every result, and every folder before it is read). Walks without
 * following links. Yields `[abs, path relative to the search root]`, in name order. A folder or a result outside the cwd, or in the Reins home,
 * is never entered or dropped.
 */
async function* results(ctx: ToolCtx, t: Target, state: WalkState, deadline: number): AsyncGenerator<[string, string]> {
  try {
    state.single = fs.lstatSync(t.abs).isFile();
  } catch {
    return;
  }
  // `t.abs` already passed `confine` (real path, no forbidden link). The walk follows no link, so what is below it is real too: a text check per entry
  // (inside the cwd, or the approved path; never a closed file of the Reins home) replaces a `confine` per entry. That one redid
  // the link walks and the real paths of the cwd and the home each time: seconds for a few thousand files on a busy Windows machine.
  const real = (p: string) => { try { return (ctx.fs ?? fs).realpathSync.native(p); } catch { return p; } };
  const homes = [...new Set([path.resolve(ctx.home), real(path.resolve(ctx.home))])];
  const base = t.scope ?? t.root;
  // A search of a folder ABOVE the home (the user folder) does not go into it: chats and logs would drown the results. A search in the home does.
  const shut = homes.filter((h) => !isUnder(t.abs, h, ctx.platform));
  const allowed = (abs: string) => isUnder(abs, base, ctx.platform) && ((t.open !== undefined && isUnder(abs, t.open, ctx.platform)) || !(shut.some((h) => isUnder(abs, h, ctx.platform)) || homes.some((h) => homeCloses(abs, h, ctx.platform))));
  const files = state.single ? [t.abs] : walkFiles(t.abs, { allowDir: allowed, signal: ctx.signal, state, deadline, now: ctx.now ?? Date.now, ...(ctx.maxEntries ? { maxEntries: ctx.maxEntries } : {}) });
  for await (const abs of files) {
    if (ctx.signal.aborted) return;
    // One real-path call per file: a result that resolves elsewhere (a link made after the walk looked) is dropped.
    const at = state.single ? abs : real(abs);
    if (allowed(at)) yield [at, state.single ? path.basename(abs) : toRel(abs, t.abs, ctx.platform)];
  }
}

const TOO_MANY = 'search stopped: too many entries';
/** The rules mod marks a search's input with the files a Block rule closes (mods/rules): their names and text stay out of the answer. */
const closedIn = (input: Record<string, unknown>) => (input as { [k: symbol]: unknown })[Symbol.for('reins.closed')] as ((abs: string) => boolean) | undefined;
const leftOut = (n: number) => (n ? [`[left out ${n} file${n === 1 ? '' : 's'} that a rule blocks]`] : []);

/** What a search shows its results relative to: the cwd, or the approved path outside the project (its folder, for a single file). */
const shownRoot = (t: Target, state: WalkState) => (t.scope === undefined ? t.root : state.single ? path.dirname(t.abs) : t.abs);

const glob: Tool = {
  name: 'Glob',
  class: 'read',
  description: 'Lists files whose path matches a glob pattern such as src/**/*.ts. At most 500 paths, newest first, relative to the project folder. Does not follow links; skips node_modules and .git.',
  words: 'List files matching {pattern}',
  schema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'The glob pattern, matched against paths below the search folder. No .. segments.' },
      path: { type: 'string', description: 'The folder to search (default: the project folder).' },
    },
    required: ['pattern'],
    additionalProperties: false,
  },
  path: { arg: 'path', optional: true },
  refuse: (input) => dotdot(input.pattern),
  async run(input, ctx, t) {
    const match = picomatch(slashes(input.pattern as string, ctx.platform), { dot: true, nocase: ci(ctx.platform), windows: false });
    const all: Array<{ shown: string; mtime: number }> = [];
    const state: WalkState = {};
    const now = ctx.now ?? Date.now;
    const deadline = now() + CALL_MS;
    const closed = closedIn(input);
    let hidden = 0;
    // Every match is kept (the walk's entry and time limits bound it), so the cut at MAX_PATHS drops the oldest, not the last by name.
    for await (const [abs, below] of results(ctx, t, state, deadline)) {
      if (!match(below)) continue;
      if (closed?.(abs)) { hidden++; continue; }
      const mtime = (() => {
        try {
          return fs.lstatSync(abs).mtimeMs;
        } catch {
          return 0;
        }
      })();
      all.push({ shown: toRel(abs, shownRoot(t, state), ctx.platform), mtime });
    }
    if (ctx.signal.aborted) return fail('Interrupted.');
    all.sort((a, b) => b.mtime - a.mtime || (a.shown < b.shown ? -1 : 1));
    const cut = all.length > MAX_PATHS;
    const found = all.slice(0, MAX_PATHS).map((f) => f.shown);
    const notes = [...(cut ? [`[results cut at ${MAX_PATHS} paths, newest first]`] : []), ...leftOut(hidden), ...(state.stopped === 'entries' ? [TOO_MANY] : []), ...(state.stopped === 'deadline' ? [DEADLINE_WORDS('Glob')] : [])];
    // A search that was stopped did not look everywhere: it never says that nothing was found.
    return ok([found.length ? found.join('\n') : state.stopped ? '' : 'No files found.', ...notes].filter((s) => s !== '').join('\n'));
  },
};

// Runs one file's lines against the pattern inside the engine's own time limit: a pattern that backtracks without end is stopped by `timeout`,
// which a check from outside `re.test()` could never do. Gives the numbers of the matching lines.
const MATCH = new vm.Script(
  '(function () { const out = []; for (let i = 0; i < lines.length; i++) { const l = lines[i]; if (l.length > max) continue; if (re.test(l)) { out.push(i); if (first) break; } } return out; })()',
);

const grep: Tool = {
  name: 'Grep',
  class: 'read',
  description:
    'Searches file contents with a JavaScript regular expression. Use this, not grep or rg in the shell. Matching is line by line, so a pattern never matches across a line break. At most 500 matches; page with offset and head_limit. Skips binary files, files over 2 MB, links, node_modules and .git. output_mode: content (default), files_with_matches or count. -C adds lines around each match.',
  words: 'Search inside files for {pattern}',
  schema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'The regular expression (JavaScript syntax).' },
      path: { type: 'string', description: 'The file or folder to search (default: the project folder).' },
      glob: { type: 'string', description: 'Only search files whose path matches this glob: *.ts matches the file name, src/**/*.ts the path below the search folder. No .. segments.' },
      '-i': { type: 'boolean', description: 'Ignore case.' },
      '-C': { type: 'integer', description: 'Lines of context before and after each match (content mode).', minimum: 0, maximum: 10 },
      offset: { type: 'integer', description: 'Skip this many results first (a match in content mode, a file otherwise).', minimum: 0 },
      head_limit: { type: 'integer', description: 'Return at most this many results (default and most: 500).', minimum: 1, maximum: MAX_MATCHES },
      output_mode: { type: 'string', description: 'What to return.', enum: ['content', 'files_with_matches', 'count'] },
    },
    required: ['pattern'],
    additionalProperties: false,
  },
  path: { arg: 'path', optional: true },
  // `pattern` is a regular expression here, not a path; only the glob filter is.
  refuse: (input) => dotdot(input.glob),
  async run(input, ctx, t) {
    let re: RegExp;
    try {
      re = new RegExp(input.pattern as string, input['-i'] === true ? 'i' : '');
    } catch (e) {
      return fail(`The pattern is not a valid regular expression: ${errText(e)}`);
    }
    const mode = (input.output_mode as string | undefined) ?? 'content';
    // picomatch's `basename` is for a pattern with no slash; with a slash it would match nothing, so a path pattern is matched against the whole relative path.
    const only = typeof input.glob === 'string' ? picomatch(slashes(input.glob, ctx.platform), { dot: true, nocase: ci(ctx.platform), windows: false, basename: !slashes(input.glob, ctx.platform).includes('/') }) : undefined;
    const around = (input['-C'] as number | undefined) ?? 0;
    const skip = (input.offset as number | undefined) ?? 0;
    const limit = (input.head_limit as number | undefined) ?? MAX_MATCHES;
    // Results met so far (a hit in content mode, a file otherwise), and results shown.
    let seen = 0;
    let taken = 0;
    const sandbox = vm.createContext({ lines: [] as string[], re, first: mode === 'files_with_matches', max: MAX_LINE });
    const out: string[] = [];
    const state: WalkState = {};
    const now = ctx.now ?? Date.now;
    // One deadline for the whole call: the walk, the reads and the matching all count against it.
    const deadline = now() + CALL_MS;
    let cut = false;
    let scanned = 0;
    let budgetStop = false;
    let timeStop = false;
    let longLines = false;
    let bigFiles = 0;
    let slow: string | undefined;
    // The Reins home is looked at once per call, and only when a file has more than one name.
    const homed = homeGuard(ctx.home);
    const closed = closedIn(input);
    let hidden = 0;
    scan: for await (const [abs, below] of results(ctx, t, state, deadline)) {
      if (only && !only(below)) continue;
      if (closed?.(abs)) { hidden++; continue; }
      if (now() > deadline) {
        timeStop = true;
        break;
      }
      const shown = toRel(abs, shownRoot(t, state), ctx.platform);
      // Every byte is charged to the budget: a file over the limit is skipped by its size, and its size still counts.
      let size: number;
      try {
        size = fs.lstatSync(abs).size;
      } catch {
        continue;
      }
      if (scanned + size > MAX_GREP_BYTES) {
        budgetStop = true;
        break;
      }
      scanned += size;
      if (size > MAX_GREP_FILE) {
        bigFiles++;
        continue;
      }
      let got: Bounded | 'notfile' | 'stopped';
      try {
        got = readBoundedSync(abs, MAX_GREP_FILE, () => now() > deadline);
      } catch {
        continue;
      }
      if (got === 'stopped') {
        timeStop = true;
        break;
      }
      if (got === 'notfile') continue;
      if (got.over) {
        bigFiles++;
        continue;
      }
      // A file that grew since the listing is charged for what was read.
      if (got.buf.length > size) scanned += got.buf.length - size;
      const home = homed(got.st);
      if (home !== 'ok') {
        if (state.single) return fail(home === 'home' ? HOME_WORDS : HOME_UNKNOWN_WORDS);
        continue;
      }
      if (isBinary(got.buf)) continue;
      const lines = got.buf.toString('utf8').split('\n');
      // The empty piece after the last line break is not a line (context would show it as one).
      if (lines.at(-1) === '') lines.pop();
      if (lines.some((l) => l.length > MAX_LINE)) longLines = true;
      sandbox.lines = lines;
      const room = Math.min(FILE_MS, deadline - now());
      let hit: number[] = [];
      try {
        if (room <= 0) throw Object.assign(new Error('out of time'), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
        hit = MATCH.runInContext(sandbox, { timeout: room }) as number[];
      } catch (e) {
        if (code(e) !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw e;
        // The file's own 2 s ran out: the pattern is slow. The call's time ran out first: the deadline.
        if (room < FILE_MS) timeStop = true;
        else slow = shown;
        break;
      }
      if (mode === 'content') {
        const pick = new Set<number>();
        for (const i of hit) {
          if (seen++ < skip) continue;
          if (taken >= limit) {
            cut = true;
            break;
          }
          taken++;
          pick.add(i);
        }
        // A hit shows with its context; a line already shown as context of the one before is not shown twice, and a gap gets `--`.
        let last = -1;
        for (const i of pick) {
          const from = Math.max(i - around, last + 1);
          const to = Math.min(i + around, lines.length - 1);
          if (around > 0 && out.length && (last < 0 || from > last + 1)) out.push('--');
          for (let j = from; j <= to; j++) {
            const sep = pick.has(j) ? ':' : '-';
            // The whole line is redacted first and cut after (a key must not be clipped into a prefix that no later pass can recognise).
            const line = lines[j]!.replace(/\r$/, '');
            out.push(`${shown}${sep}${j + 1}${sep}${line.length > LINE_SHOWN ? ctx.redact(line, LINE_SHOWN) + '...' : line}`);
          }
          last = to;
        }
        if (cut) break scan;
      } else if (hit.length && seen++ >= skip) {
        if (taken >= limit) {
          cut = true;
          break;
        }
        taken++;
        out.push(mode === 'count' ? `${shown}:${hit.length}` : shown);
      }
    }
    if (ctx.signal.aborted) return fail('Interrupted.');
    const late = timeStop || state.stopped === 'deadline';
    const notes = [
      ...(cut ? [`[results cut at ${limit}: use offset ${skip + limit} for more]`] : []),
      ...(bigFiles ? [`[skipped ${bigFiles} file${bigFiles === 1 ? '' : 's'} over ${MAX_GREP_FILE / 1024 / 1024} MB]`] : []),
      ...(budgetStop ? [`search stopped: scanned ${MAX_GREP_BYTES / 1024 / 1024} MB`] : []),
      ...(longLines ? [`[lines over ${MAX_LINE} characters were not searched]`] : []),
      ...leftOut(hidden),
      ...(state.stopped === 'entries' ? [TOO_MANY] : []),
      ...(late ? [DEADLINE_WORDS('Grep')] : []),
      ...(slow !== undefined ? [`Grep stopped: the pattern is too slow on ${slow}`] : []),
    ];
    // A search that was stopped did not look everywhere: it never says that nothing was found.
    const incomplete = budgetStop || late || state.stopped === 'entries' || slow !== undefined;
    const body = out.length ? out.join('\n') : incomplete ? '' : 'No matches found.';
    const text = [body, ...notes].filter((s) => s !== '').join('\n');
    return slow !== undefined && !out.length ? fail(text) : ok(text);
  },
};

// ---- the todo list ----------------------------------------------------------------------------------------------------------------

const TODO_STATUS = ['pending', 'in_progress', 'completed'];
// A core tool like Read: listed with the file tools in every chat and in `reins ask`, so it needs no find or load. The only prompt cost is this schema.
// Class `read` because it touches no file: no path, no approval, and it may run in a parallel batch (it never awaits, so the list is never torn).
const todoWrite: Tool = {
  name: 'TodoWrite',
  class: 'read',
  description: 'Task list for a job of three or more steps; the user watches it. Send the whole list each time. One item in_progress; mark each completed once checked, in the same reply as the next work, the last before you finish.',
  words: 'Update the task list',
  schema: {
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        description: 'The whole list, in order.',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'The task, in a few words.' },
            status: { type: 'string', description: 'Where it stands.', enum: TODO_STATUS },
          },
          required: ['content', 'status'],
          additionalProperties: false,
        },
      },
    },
    required: ['todos'],
    additionalProperties: false,
  },
  run(input) {
    const items = input.todos as Todo[];
    const mark = { pending: '[ ]', in_progress: '[~]', completed: '[x]' };
    return ok(items.length ? `Task list:\n${items.map((i, n) => `${n + 1}. ${mark[i.status]} ${i.content}`).join('\n')}` : 'Task list is empty.');
  },
};

// ---- the shell --------------------------------------------------------------------------------------------------------------------

const shellSchema: Tool['schema'] = {
  type: 'object',
  properties: {
    command: { type: 'string', description: 'The command to run.' },
    timeout: { type: 'number', description: 'Seconds to wait (default 120, at most 600). The call returns as soon as the command ends, so set it high.', minimum: 1, maximum: 600 },
    background: { type: 'boolean', description: 'Run it in the background: you get a job id now and a message when it ends. For dev servers, watchers and builds over a few minutes.' },
    workdir: { type: 'string', description: 'The folder to run in, inside the project. Default: the project folder.' },
  },
  required: ['command'],
  additionalProperties: false,
};
/** The one shell tool the model is offered on this platform. `gitBash`: Settings chose Git Bash for Windows. */
export const shellToolName = (platform: NodeJS.Platform, gitBash = false) => (platform === 'win32' && !gitBash ? 'PowerShell' : 'Bash');

const shell = (name: string, what: string): Tool => ({
  name,
  class: 'shell',
  description: `Runs a ${what} command in the project folder and returns its output. At most 30000 characters come back (the first 10000 and the last 20000). Use it to run programs, builds, tests and git. Do not use it to read, create, change or find files: use Read, Write, Edit, Glob and Grep, not cat, head, tail, sed, awk, echo or heredocs.`,
  words: 'Run a command: {command}',
  schema: shellSchema,
  path: { arg: 'workdir', optional: true },
  refuse: (input, c) => {
    const command = input.command as string;
    if (namesHome(command, c)) return HOME_NAMED_WORDS;
    if (c.shellGuard === false) return undefined;
    return (
      fileWriteWords(command) ??
      keepWords(writeTargets(command, typeof input.workdir === 'string' ? path.resolve(c.cwd, input.workdir) : c.cwd, readScript, c.platform === 'win32' && c.gitBash), c, command)
    );
  },
  // Belt and braces: the engine only finds the tool this platform offers; a call that gets here for the other one is an unknown tool.
  run: (input, ctx, t) => (name === shellToolName(ctx.platform, ctx.gitBash) ? runShell(input as { command: string; timeout?: number; background?: boolean }, { ...ctx, cwd: t.abs }) : fail(noTool(name, ctx.platform, true, [], ctx.gitBash))),
});

export const TOOLS: readonly Tool[] = [read, write, edit, glob, grep, todoWrite, shell('Bash', 'bash'), shell('PowerShell', 'PowerShell')];

/** A tool of the table, or undefined. Not a property lookup: the name is the model's. */
export const findTool = (name: string): Tool | undefined => TOOLS.find((t) => t.name === name);

/** What the model is offered: the file tools and this platform's shell. */
export const offered = (platform: NodeJS.Platform, gitBash = false): Tool[] => TOOLS.filter((t) => t.class !== 'shell' || t.name === shellToolName(platform, gitBash));

export const toolSpecs = (platform: NodeJS.Platform, gitBash = false): ToolSpec[] =>
  offered(platform, gitBash).map((t) => ({ name: t.name, description: platform === 'win32' && t.name === 'Bash' ? t.description.replace('a bash command', 'a Git Bash command') : t.description, schema: t.schema }));

/** `more`: the host's tool names (the loader among them), so a model that calls a found tool by its own name sees the way in. */
export const noTool = (name: string, platform: NodeJS.Platform, hasTools: boolean, more: string[] = [], gitBash = false) =>
  hasTools
    ? `Reins has no tool ${name.slice(0, 100)}; use one of: ${[...offered(platform, gitBash).map((t) => t.name), ...more].join(', ')}.`
    : `Reins has no tool ${name.slice(0, 100)}; this model works without tools.`;

/** The first thing wrong with `input` for `tool`, naming the field, or undefined. Never throws. */
export function checkInput(tool: Tool, input: unknown): string | undefined {
  if (!isObj(input)) return `The input of ${tool.name} must be a JSON object with ${tool.schema.required.map((k) => `"${k}"`).join(', ')}.`;
  for (const k of tool.schema.required) if (input[k] === undefined) return `${tool.name}: "${k}" is required.`;
  for (const [k, spec] of Object.entries(tool.schema.properties)) {
    const v = input[k];
    if (v === undefined) continue;
    const okType =
      spec.type === 'string' ? typeof v === 'string'
      : spec.type === 'boolean' ? typeof v === 'boolean'
      : spec.type === 'integer' ? Number.isInteger(v)
      : spec.type === 'array' ? Array.isArray(v)
      : typeof v === 'number' && Number.isFinite(v);
    if (!okType) return `${tool.name}: "${k}" must be ${spec.type === 'string' ? 'a string' : spec.type === 'boolean' ? 'true or false' : spec.type === 'integer' ? 'a whole number' : spec.type === 'array' ? 'a list' : 'a number'}.`;
    if (spec.type === 'array' && spec.items) {
      for (const item of v as unknown[]) {
        const wrong = checkInput({ name: `${tool.name} ${k} item`, schema: spec.items } as Tool, item);
        if (wrong) return wrong;
      }
    }
    if (spec.enum && !spec.enum.includes(v as string)) return `${tool.name}: "${k}" must be one of: ${spec.enum.join(', ')}.`;
    if (typeof v === 'number' && ((spec.minimum !== undefined && v < spec.minimum) || (spec.maximum !== undefined && v > spec.maximum))) {
      return `${tool.name}: "${k}" must be ${spec.minimum !== undefined ? `at least ${spec.minimum}` : ''}${spec.minimum !== undefined && spec.maximum !== undefined ? ' and ' : ''}${spec.maximum !== undefined ? `at most ${spec.maximum}` : ''}.`;
    }
  }
  return undefined;
}
