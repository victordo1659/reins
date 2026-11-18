import type { ProviderManifest } from './mods/types.js';
import type { CheckResult, PointFile } from './safety-types.js';

export type AutoAs = 'rule' | 'told';
export interface ExtractMod { id: string; generation: number; prompt: string; hints: string[]; refuse: string[]; danger: string[]; maxItems: number }
export interface Candidate { msg: number; quote: string; as: AutoAs; replaces?: string; key?: string }

const QUOTE_MIN = 3;
const QUOTE_MAX = 300;
const TITLE_MAX = 80;
const TASK_MAX = 300;
const FILES_MAX = 30;
const LONG_TOKEN = /[A-Za-z0-9_-]{32,}/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const URLISH = /https?:\/\/|file:|ftp:\/\//;
// A shell character with a non-space on both sides, or followed by a word.
const SHELL = /\S[|;<>]\S|[|;<>]\s*\w/;
// 6.2 step 4: a leading timestamp, a level word, a stack frame, a shell prompt, a path:line:col token.
const LOG_LINES = [
  /^\s*\[?\d{4}-\d{2}-\d{2}/,
  /^\s*\[?\d{1,2}:\d{2}(:\d{2})?/,
  /^\s*\[?(ERROR|WARN|INFO|DEBUG|TRACE)\b/,
  /^\s*at\s+\S.*\(.*:\d+(:\d+)?\)\s*$/,
  /^\s*File ".*", line \d+/,
  /^\s*(\$ |> |>>> |PS [A-Za-z]:\\|[A-Za-z]:\\[^>\r\n]*>)/,
  /[\w./\\-]+\.\w+:\d+:\d+/,
];

const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** NFC, lower case, whitespace collapsed, trimmed. */
export function norm(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** A message longer than this is a pasted file or log, never a person talking: dropped whole. */
const MAX_RAW = 20_000;

/**
 * 6.2 step 4: undefined when the message is dropped (a single block over `maxChars`, a message over MAX_RAW, or under 3 chars left); else the text without
 * fenced, indented, quoted and log-looking lines. A long brief keeps its short paragraphs (what the person said about themselves sits there) and drops the long ones.
 */
export function clean(text: string, maxChars: number): string | undefined {
  if (text.length > maxChars) {
    const short = text.length > MAX_RAW ? [] : text.split(/\r?\n[ \t]*\r?\n/).filter((p) => p.length <= maxChars);
    if (!short.length) return undefined;
    text = short.join('\n\n');
  }
  const kept: string[] = [];
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      const t = line.trim();
      if (t.startsWith(fence) && /^[`~]+$/.test(t)) fence = undefined;
      continue;
    }
    const open = FENCE.exec(line);
    if (open) { fence = open[1]; continue; }
    if (/^( {4}|\t)/.test(line) || /^\s*>/.test(line)) continue;
    if (LOG_LINES.some((re) => re.test(line))) continue;
    kept.push(line);
  }
  const out = kept.join('\n').trim();
  return out.length < QUOTE_MIN ? undefined : out;
}

/** A saved key, a refuse phrase, or a run of 32 or more of [A-Za-z0-9_-]. */
export function refused(text: string, refuse: string[], has: (t: string) => boolean): boolean {
  if (has(text) || LONG_TOKEN.test(text)) return true;
  const n = norm(text);
  return refuse.some((p) => { const q = norm(p); return q !== '' && n.includes(q); });
}

/** 6.3. */
export function commandLike(text: string, danger: string[]): boolean {
  const n = norm(text);
  if (n.includes('`') || n.includes('$(') || n.includes('&&') || n.includes('||') || SHELL.test(n) || URLISH.test(n)) return true;
  return danger.some((p) => { const q = norm(p); return q !== '' && new RegExp(`(?<!\\p{L})${escape(q)}(?!\\p{L})`, 'u').test(n); });
}

/** `{messages}`, `{rules}`, `{hints}` and `{max}` filled; everything else as written. */
export function promptOf(template: string, o: { messages: Array<{ seq: number; text: string }>; rules: Array<{ id: string; text: string }>; hints: string[]; max: number }): string {
  const fill: Record<string, string> = {
    messages: o.messages.map((m) => JSON.stringify({ msg: m.seq, text: m.text })).join('\n'),
    rules: o.rules.map((r) => JSON.stringify({ id: r.id, text: r.text })).join('\n'),
    hints: o.hints.map((h) => `- ${h}`).join('\n'),
    max: String(o.max),
  };
  // One pass, so a hole written inside a message is never filled again.
  return template.replace(/\{(messages|rules|hints|max)\}/g, (_m, k: string) => fill[k] ?? '');
}

/** `[a-z0-9-]`, 1 to 40 chars, or undefined. */
export function slugKey(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined;
  const k = cut(s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, ''), 40).replace(/-+$/, '');
  return k === '' ? undefined : k;
}

/** 6.2 step 9 over the CLEANED messages. Never throws. */
export function verifyTake(reply: string, given: { messages: Array<{ seq: number; text: string }>; ruleIds: string[]; max: number; refuse: string[]; danger: string[]; has: (t: string) => boolean }): { kept: Candidate[]; dropped: number } {
  let take: unknown;
  try {
    take = (JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)) as { take?: unknown } | null)?.take;
  } catch { /* garbage */ }
  if (!Array.isArray(take)) return { kept: [], dropped: 1 };
  const kept: Candidate[] = [];
  let dropped = 0;
  for (const e of take as unknown[]) {
    const c = candidateOf(e, given);
    if (c && kept.length < given.max) kept.push(c);
    else dropped++;
  }
  return { kept, dropped };
}

function candidateOf(e: unknown, g: Parameters<typeof verifyTake>[1]): Candidate | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const r = e as Record<string, unknown>;
  const m = g.messages.find((x) => x.seq === r.msg);
  if (!m || typeof r.quote !== 'string') return undefined;
  const quote = r.quote.trim();
  if (quote.length < QUOTE_MIN || quote.length > QUOTE_MAX || /[\r\n]/.test(quote)) return undefined;
  if (!norm(m.text).includes(norm(quote))) return undefined;
  if (r.as !== 'rule' && r.as !== 'told') return undefined;
  if (r.replaces !== undefined && (typeof r.replaces !== 'string' || !g.ruleIds.includes(r.replaces))) return undefined;
  if (refused(quote, g.refuse, g.has)) return undefined;
  if (r.as === 'rule' && commandLike(quote, g.danger)) return undefined;
  const key = slugKey(r.key);
  return { msg: m.seq, quote, as: r.as, ...(r.replaces !== undefined ? { replaces: r.replaces as string } : {}), ...(key ? { key } : {}) };
}

/** The lowest `price.input` of the manifest's models (ties: manifest order); none priced: `defaultModel`. */
export function cheapestModel(p: Pick<ProviderManifest, 'models' | 'defaultModel'>): string {
  let best: { id: string; price: number } | undefined;
  for (const m of p.models) {
    const price = m.price?.input;
    if (typeof price === 'number' && (!best || price < best.price)) best = { id: m.id, price };
  }
  return best?.id ?? p.defaultModel;
}

/** The first `efforts` entry, or undefined. */
export function lowestEffort(p: Pick<ProviderManifest, 'efforts'>): string | undefined {
  return p.efforts?.[0]?.id;
}

const fileLine = (f: PointFile, red: (s: string) => string): string => {
  const path = red(f.path);
  if (f.was === 'added') return `${path} new`;
  if (f.was === 'removed') return `${path} deleted`;
  return f.add === null || f.del === null ? `${path} changed` : `${path} +${f.add} -${f.del}`;
};

const checkLine = (c: CheckResult, red: (s: string) => string): string => {
  if (c.skipped) return `Check: ${red(c.skipped)}`;
  const cmd = red(c.command);
  return c.passed ? `Check: ${cmd} passed in ${Math.round(c.ms / 1000)} s` : `Check: ${cmd} failed (exit ${c.exitCode})`;
};

/** 5.3; `red` runs before every cut. */
export function jobNote(o: { task: string; files: PointFile[]; check?: CheckResult; red: (s: string) => string }): { title: string; text: string; paths: string[] } {
  const task = o.red(o.task).trim();
  const first = task.split(/\r?\n/)[0] ?? '';
  const files = o.files.slice(0, FILES_MAX);
  const lines = [
    `Task: ${cut(task.replace(/\s+/g, ' '), TASK_MAX)}`,
    ...(files.length ? [`Changed: ${files.map((f) => fileLine(f, o.red)).join(', ')}`] : []),
    ...(o.check ? [checkLine(o.check, o.red)] : []),
  ];
  return { title: `Job finished: ${cut(first, TITLE_MAX)}`, text: lines.join('\n'), paths: files.map((f) => o.red(f.path)) };
}
