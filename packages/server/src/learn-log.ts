// W40: the log of every change Reins made to itself (`<home>/learned.jsonl`, spec 2.8) and the one way to undo one (spec 2.9).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { projectPath, same, userPath, type Change } from './memory-files.js';
import { undoSkill, type SkillRow } from './skill-undo.js';
import { undone as undoneWords } from './learn-words.js';

export interface LearnLine {
  v: 1;
  id: string;
  at: number;
  /** `mod` is reserved for W41; nothing writes it yet. */
  kind: 'memory' | 'skill' | 'note' | 'mod';
  by: 'agent' | 'review' | 'learn';
  what: string;
  why?: { signal: 'model' | 'stop' | 'rule'; quote: string };
  chat: { session: string; seq: number };
  /** For a project rule. */
  cwd?: string;
  undo: Change | SkillRow | { mod: string; sha: string } | null;
}
export interface UndoLine { v: 1; undid: string; at: number }
export interface PassLine { v: 1; pass: true; rows: number; flagged: number; spent: number; unknown: boolean; at: number; session: string }
export type LogLine = LearnLine | UndoLine | PassLine;
export type Listed = LearnLine & { code: string; undone?: number; undoable: boolean };

export interface UndoDeps {
  applyBatch: (cwd: string, ops: unknown) => Promise<{ answer: string; changes: Change[] } | { refused: string }>;
  markChat: (session: string, seq: number, words: string) => unknown;
}

export const NO_CHANGE = 'There is no such change.';
const WORDS = {
  already: 'This change is undone already.',
  changed: 'The rule changed after Reins saved it, so it was left as it is.',
  newer: (name: string) => `Undo the newer change to the skill ${name} first.`,
  notHere: 'Reins cannot undo this one here. Use the Memory page.',
  never: 'Reins cannot undo this one.',
  none: NO_CHANGE,
};

const fileOf = (home: string) => path.join(home, 'learned.jsonl');

export const newId = (): string => `l_${randomBytes(4).toString('hex')}`;

// ponytail: the file grows by one short line per change and is read whole each time; rotate it if that ever shows.
export function appendLine(home: string, line: LogLine): void {
  const file = fileOf(home);
  fs.mkdirSync(home, { recursive: true });
  // A torn last line (no newline) must not swallow this one.
  let torn = false;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const { size } = fs.fstatSync(fd);
      const last = Buffer.alloc(1);
      torn = size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10;
    } finally { fs.closeSync(fd); }
  } catch { /* no file yet */ }
  fs.appendFileSync(file, `${torn ? '\n' : ''}${JSON.stringify(line)}\n`);
}

/** Every line, oldest first. A bad or torn one is skipped. */
export function readLines(home: string): LogLine[] {
  let text: string;
  try { text = fs.readFileSync(fileOf(home), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap((l) => {
    try {
      const o = JSON.parse(l) as LogLine | null;
      return o && typeof o === 'object' && o.v === 1 ? [o] : [];
    } catch { return []; }
  });
}

const changesIn = (lines: LogLine[]) => lines.filter((l): l is LearnLine => 'id' in l);
const undosIn = (lines: LogLine[]) => new Map(lines.flatMap((l) => ('undid' in l ? [[l.undid, l.at] as const] : [])));

/** The first 4 hex of the id, 6 when another id starts the same. */
export function codeOf(id: string, ids: string[]): string {
  const head = id.slice(2, 6);
  return ids.some((o) => o !== id && o.slice(2, 6) === head) ? id.slice(2, 8) : head;
}

/** Newest first. */
export function listChanges(home: string): Listed[] {
  const lines = readLines(home);
  const changes = changesIn(lines);
  const undone = undosIn(lines);
  const ids = changes.map((c) => c.id);
  return changes.reverse().map((c) => {
    const at = undone.get(c.id);
    return { ...c, code: codeOf(c.id, ids), ...(at === undefined ? {} : { undone: at }), undoable: (c.kind === 'memory' || c.kind === 'skill') && c.undo !== null };
  });
}

/** The changes whose id starts with the code (4 hex or more). */
export function matchCode(home: string, code: string): Listed[] {
  const c = code.trim().toLowerCase();
  return c.length < 4 ? [] : listChanges(home).filter((l) => l.id.slice(2).startsWith(c));
}

/** The one change with the code; none when two have it. */
export function findByCode(home: string, code: string): Listed | undefined {
  const hits = matchCode(home, code);
  return hits.length === 1 ? hits[0] : undefined;
}

const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);
const passesToday = (home: string, now: number) => readLines(home).filter((l): l is PassLine => 'pass' in l && l.at >= midnight(now));

export const dayCount = (home: string, now = Date.now()): number => changesIn(readLines(home)).filter((l) => l.by === 'learn' && l.at >= midnight(now)).length;
export const dayPasses = (home: string, now = Date.now()): number => passesToday(home, now).length;
/** The known spend; a call with an unknown price adds nothing. */
export const daySpend = (home: string, now = Date.now()): number => passesToday(home, now).reduce((sum, l) => sum + (Number.isFinite(l.spent) ? l.spent : 0), 0);

/** The owner's words behind the lessons undone in the last `days` days. */
export function undoneQuotes(home: string, days: number, now = Date.now()): string[] {
  const lines = readLines(home);
  const undone = undosIn(lines);
  return changesIn(lines).flatMap((c) => ((undone.get(c.id) ?? -Infinity) >= now - days * 86_400_000 && c.why ? [c.why.quote] : []));
}

async function undoMemory(home: string, line: LearnLine, deps: UndoDeps): Promise<{ refused: string } | undefined> {
  const u = line.undo as Change;
  if (u.target === 'project' && !line.cwd) return { refused: WORDS.changed };
  const cwd = line.cwd ?? home;
  let op: unknown;
  if (u.op === 'remove') op = { op: 'add', target: u.target, text: u.old };
  else {
    let text = '';
    try { text = fs.readFileSync(u.target === 'user' ? userPath(home) : projectPath(cwd), 'utf8'); } catch { /* gone: no entry */ }
    const hits = text.split(/\r?\n/).filter((l) => l.startsWith('- ') && same(l.slice(2)) === same(u.text ?? ''));
    if (hits.length !== 1) return { refused: WORDS.changed };
    const old_text = hits[0]!.slice(2);
    op = u.op === 'add' ? { op: 'remove', target: u.target, old_text } : { op: 'replace', target: u.target, old_text, text: u.old };
  }
  const r = await deps.applyBatch(cwd, [op]);
  return 'refused' in r ? r : undefined;
}

const running = new Set<string>();

/** Undo one change by its id: put it back, note it in the log, and say so in the chat it came from. */
export async function undoChange(home: string, id: string, deps: UndoDeps): Promise<{ undone: string } | { refused: string }> {
  const lines = readLines(home);
  const changes = changesIn(lines);
  const at = changes.findIndex((c) => c.id === id);
  const line = changes[at];
  if (!line) return { refused: WORDS.none };
  const undone = undosIn(lines);
  if (undone.has(id) || running.has(id)) return { refused: WORDS.already };
  // The Memory page can change a rule or a memory note, not a skill.
  if (!line.undo || (line.kind !== 'memory' && line.kind !== 'skill')) return { refused: line.kind === 'skill' ? WORDS.never : WORDS.notHere };
  running.add(id); // two clicks at once must not both undo
  try {
    if (line.kind === 'skill') {
      const row = line.undo as SkillRow;
      if (changes.slice(at + 1).some((c) => c.kind === 'skill' && !undone.has(c.id) && (c.undo as SkillRow | null)?.skill === row.skill)) return { refused: WORDS.newer(row.skill) };
      const r = undoSkill(home, row);
      if ('refused' in r) return r;
    } else {
      const r = await undoMemory(home, line, deps);
      if (r) return r;
    }
    appendLine(home, { v: 1, undid: id, at: Date.now() });
  } finally { running.delete(id); }
  const words = undoneWords(line.what);
  try { await deps.markChat(line.chat.session, line.chat.seq, words); } catch { /* the chat is gone; the undo stands */ }
  return { undone: words };
}
