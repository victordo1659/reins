// The owner's rules (W47): a file in the Reins home, a matcher that runs before a tool does, and the words for the prompt.
// Pure functions: the glob helpers come in as arguments (a mod gets them from `api.core`).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { folderKey } from '../../growth-types.js';

export interface RuleCheck { tool?: string; command?: string; path?: string }
export interface Rule { id: string; words: string; on: boolean; do: 'block' | 'ask'; folder?: string; check?: RuleCheck }
export interface RuleHelpers {
  relPath: (p: string, cwd: string) => string;
  globMatcher: (glob: string) => (rel: string) => boolean;
  isValidGlob: (glob: string) => boolean;
  /** True when the text holds a known key. */
  has?: (text: string) => boolean;
}
export type Verdict = { block: string } | { ask: string } | undefined;

const MAX_WORDS = 200;
const MAX_PATTERN = 300;
const MAX_RULES = 100;
const MAX_COMMAND = 10_000;
const MAX_PROMPT = 4_000;
const MORE = '- (more rules on the Rules page)';
// ponytail: each pattern gets a 50 ms vm timer and a call gets 300 ms in all (a sync regex cannot be raced with Stop); a worker thread would lift both limits.
const PATTERN_MS = 50;
const TOTAL_MS = 300;

const file = (home: string) => path.join(home, 'rules.json');

/** The rules in `<home>/rules.json`. No file: none. A broken file: `{ rules: [], error }` in words. */
export function readRules(home: string): { rules: Rule[]; error?: string } {
  let text: string;
  try { text = fs.readFileSync(file(home), 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { rules: [] };
    return { rules: [], error: 'rules.json: the file cannot be read.' };
  }
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { rules: [], error: 'rules.json: the file is not valid JSON.' }; }
  const list = (raw as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) return { rules: [], error: 'rules.json: there is no list of rules.' };
  if (list.length > MAX_RULES) return { rules: [], error: `rules.json: more than ${MAX_RULES} rules.` };
  for (let i = 0; i < list.length; i++) {
    const r = list[i] as Partial<Rule> | null;
    const n = i + 1;
    if (!r || typeof r !== 'object') return { rules: [], error: `rules.json: rule ${n} is not an object.` };
    if (typeof r.id !== 'string' || !r.id) return { rules: [], error: `rules.json: rule ${n} has no id.` };
    if (typeof r.words !== 'string' || !r.words.trim()) return { rules: [], error: `rules.json: rule ${n} has no words.` };
    if (r.do !== 'block' && r.do !== 'ask') return { rules: [], error: `rules.json: rule ${n} must be Block or Ask.` };
    if (typeof r.on !== 'boolean') return { rules: [], error: `rules.json: rule ${n} has no On setting.` };
    if (r.folder !== undefined && typeof r.folder !== 'string') return { rules: [], error: `rules.json: rule ${n} has a bad folder.` };
    const c = r.check as Record<string, unknown> | undefined;
    if (c !== undefined && (!c || typeof c !== 'object' || ['tool', 'command', 'path'].some((k) => c[k] !== undefined && typeof c[k] !== 'string'))) {
      return { rules: [], error: `rules.json: rule ${n} has a bad check.` };
    }
  }
  return { rules: list as Rule[] };
}

/** Write the file through a temp file and a rename, so it is never torn. */
export function writeRules(home: string, rules: Rule[]): void {
  fs.mkdirSync(home, { recursive: true });
  const tmp = `${file(home)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, rules }, null, 2) + '\n');
  fs.renameSync(tmp, file(home));
}

const slash = (p: string) => p.replace(/\\/g, '/');
function inScope(r: Rule, cwd: string): boolean {
  if (!r.folder) return true;
  const a = slash(folderKey(r.folder)).replace(/\/+$/, '');
  const b = slash(folderKey(cwd)).replace(/\/+$/, '');
  return b === a || b.startsWith(a + '/');
}

/** One regex test, built inside the vm from its source text. Throws on a bad pattern or a timeout. */
function test(src: string, s: string): boolean {
  return vm.runInNewContext('new RegExp(src).test(s)', { src, s }, { timeout: PATTERN_MS }) as boolean;
}

/** A path as the glob sees it: resolved from the folder, relative when inside, forward slashes, no case on win32. */
function relOf(p: string, cwd: string, h: RuleHelpers): string {
  const rel = slash(h.relPath(path.resolve(cwd, p), cwd));
  return process.platform === 'win32' ? rel.toLowerCase() : rel;
}

/** What the rules say about one tool call. A block beats an ask. A rule that cannot be checked in time blocks. */
export function checkRules(rules: Rule[], call: { tool: string; input: Record<string, unknown>; cwd: string }, h: RuleHelpers): Verdict {
  const end = Date.now() + TOTAL_MS;
  let ask: string | undefined;
  const cmd = typeof call.input.command === 'string' ? call.input.command.slice(0, MAX_COMMAND) : undefined;
  const p = call.input.file_path ?? call.input.path;
  for (const r of rules) {
    const c = r.check;
    if (!r.on || !c || (!c.tool && !c.command && !c.path) || !inScope(r, call.cwd)) continue;
    let hit: boolean;
    try {
      if (Date.now() > end) throw new Error('budget');
      hit = true;
      if (c.tool) hit = test(`^(?:${c.tool})$`, call.tool);
      if (hit && c.command) hit = cmd !== undefined && test(c.command, cmd);
      if (hit && c.path) {
        const g = process.platform === 'win32' ? c.path.toLowerCase() : c.path;
        hit = typeof p === 'string' && h.globMatcher(g)(relOf(p, call.cwd, h));
      }
    } catch {
      return { block: `Reins could not check the rule "${r.words}" in time, so the call was blocked. Fix its pattern on the Rules page.` };
    }
    if (!hit) continue;
    if (r.do === 'block') return { block: `Blocked by rule: ${r.words}` };
    ask ??= r.words;
  }
  return ask === undefined ? undefined : { ask };
}

/** Why a rule cannot be saved, or a warning that goes with a save. */
export function validate(r: Rule, h: RuleHelpers): { error?: string; warning?: string } {
  if (typeof r.words !== 'string' || !r.words.trim()) return { error: 'Write the rule in a line.' };
  if (r.words.length > MAX_WORDS) return { error: `Keep the rule to ${MAX_WORDS} characters.` };
  if (/[\r\n]/.test(r.words)) return { error: 'Write the rule in one line.' };
  if (r.do !== 'block' && r.do !== 'ask') return { error: 'Choose Block or Ask.' };
  const c = r.check;
  const texts = [r.words, r.folder, c?.tool, c?.command, c?.path];
  if (h.has && texts.some((t) => typeof t === 'string' && h.has!(t))) return { error: 'That rule holds a saved key. Take it out.' };
  if (!c) return {};
  for (const k of ['tool', 'command', 'path'] as const) {
    const v = c[k];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !v) return { error: `The ${k} pattern is empty.` };
    if (v.length > MAX_PATTERN) return { error: `The ${k} pattern is longer than ${MAX_PATTERN} characters.` };
    if (k === 'path') {
      if (!h.isValidGlob(v)) return { error: 'The path pattern is not a valid path pattern.' };
    } else {
      try { new RegExp(k === 'tool' ? `^(?:${v})$` : v); } catch { return { error: `The ${k} pattern is not valid.` }; }
    }
  }
  return c.tool === '.*' ? { warning: 'This rule stops every tool.' } : {};
}

/** The rules that are on and in scope, as a short prompt block. Empty when none. */
export function promptBlock(rules: Rule[], cwd: string): string {
  const lines = rules.filter((r) => r.on && inScope(r, cwd)).map((r) => `- ${r.words}`);
  if (!lines.length) return '';
  let out = '## Rules from the owner';
  for (let i = 0; i < lines.length; i++) {
    // keep room for the "more" line unless this is the last rule
    const room = MAX_PROMPT - (i === lines.length - 1 ? 0 : MORE.length + 1);
    if (out.length + 1 + lines[i].length > room) return `${out}\n${MORE}`;
    out += `\n${lines[i]}`;
  }
  return out;
}

/** A check from the words: a backticked command, or a backticked text with `/` or `*` as a path. Else none. */
export function suggestCheck(words: string): RuleCheck | undefined {
  const t = /`([^`\n]+)`/.exec(words)?.[1].trim();
  if (!t) return undefined;
  if (/[/*]/.test(t)) return { path: t };
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { command: `${/^\w/.test(t) ? '\\b' : ''}${esc}${/\w$/.test(t) ? '\\b' : ''}` };
}
