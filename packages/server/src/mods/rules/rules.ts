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
  globMatcher: (glob: string, o?: { dot?: boolean }) => (rel: string) => boolean;
  isValidGlob: (glob: string) => boolean;
  /** True when the text holds a known key. */
  has?: (text: string) => boolean;
}
export type Verdict = { block: string } | { ask: string } | undefined;

const MAX_WORDS = 200;
const MAX_PATTERN = 300;
export const MAX_RULES = 100;
const MAX_PROMPT = 4_000;
const MORE = '- (more rules on the Rules page)';
// ponytail: each pattern gets a 50 ms vm timer, then one more try with 4 times that (a busy machine is slow, a bad pattern stays slow); a call gets 2 s in all
// (a sync regex cannot be raced with Stop). A worker thread would lift the limits. A save runs the pattern on hard texts (SAVE_MS) and refuses one that is slow.
const PATTERN_MS = 50;
const RETRY_MS = 200;
const TOTAL_MS = 2_000;
const SAVE_MS = 250;
const SLOW = 'A rule check took too long, so the call was blocked. Fix the slow pattern on the Rules page.';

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

const isTimeout = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT';

/** One vm context for a whole check; a regex is built inside it from its source text. Throws on a bad pattern or a timeout. */
function tester(): (src: string, s: string, ms?: number) => boolean {
  const ctx = vm.createContext({ src: '', s: '' }) as { src: string; s: string };
  return (src, s, ms = PATTERN_MS) => {
    ctx.src = src;
    ctx.s = s;
    return vm.runInContext('new RegExp(src).test(s)', ctx, { timeout: ms }) as boolean;
  };
}

/** Texts that make a backtracking pattern show itself: a long run of one thing that ends in something else. */
const HARD = ['a'.repeat(40) + '!', ' '.repeat(40) + 'x', 'ab'.repeat(25) + '!', '0'.repeat(40) + '/'];

const lower = (rel: string) => (process.platform === 'win32' ? rel.toLowerCase() : rel);
const real = (p: string): string => {
  // A path that is not there yet: the nearest folder that is, however far up, then the rest as written.
  const below: string[] = [];
  for (let at = p; ; at = path.dirname(at)) {
    try { return path.join(fs.realpathSync(at), ...below); } catch { /* not there: try its folder */ }
    if (path.dirname(at) === at) return p;
    below.unshift(path.basename(at));
  }
};
/** A rule's path pattern. It takes dot files too: a rule that closes a folder closes all of it. */
const pathMatcher = (glob: string, h: RuleHelpers) => h.globMatcher(process.platform === 'win32' ? glob.toLowerCase() : glob, { dot: true });

/** A path as the glob sees it, as written and as the tool opens it (links followed): resolved from the folder, relative when inside, forward slashes, no case on win32. */
function relsOf(p: string, cwd: string, h: RuleHelpers): string[] {
  const abs = path.resolve(cwd, p);
  const out = [lower(slash(h.relPath(abs, cwd)))];
  try {
    const r = lower(slash(h.relPath(real(abs), real(cwd))));
    if (!out.includes(r)) out.push(r);
  } catch { /* the as-written path stands alone */ }
  return out;
}

/** What the rules say about one tool call. A block beats an ask. A Block rule that cannot be checked in time blocks, an Ask rule asks. `clock` is the time source (a test's). */
export function checkRules(rules: Rule[], call: { tool: string; input: Record<string, unknown>; cwd: string }, h: RuleHelpers, clock: () => number = Date.now): Verdict {
  const end = clock() + TOTAL_MS;
  const test = tester();
  let ask: string | undefined;
  // The whole command, never a cut one: a rule must not let a text by that it did not read. A pattern too slow for a long one blocks (the timers above).
  const cmd = typeof call.input.command === 'string' ? call.input.command : undefined;
  const p = call.input.file_path ?? call.input.path;
  for (const r of rules) {
    const c = r.check;
    if (!r.on || !c || (!c.tool && !c.command && !c.path) || !inScope(r, call.cwd)) continue;
    if (r.do === 'ask' && ask !== undefined) continue;   // it asks already: only a Block rule can change that
    let hit: boolean;
    // One more try with a longer limit when the first times out: a busy machine passes, a catastrophic pattern still fails.
    const t = (src: string, s: string) => {
      try { return test(src, s); } catch (e) { if (!isTimeout(e)) throw e; return test(src, s, RETRY_MS); }
    };
    try {
      if (clock() > end) throw Object.assign(new Error('budget'), { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT' });
      hit = true;
      // On Windows a rule for PowerShell is a rule for the shell: it holds for Git Bash too.
      if (c.tool) hit = t(`^(?:${c.tool})$`, call.tool) || (process.platform === 'win32' && call.tool === 'Bash' && t(`^(?:${c.tool})$`, 'PowerShell'));
      if (hit && c.command) hit = cmd !== undefined && t(c.command, cmd);
      if (hit && c.path) {
        const match = pathMatcher(c.path, h);
        hit = typeof p === 'string' && relsOf(p, call.cwd, h).some((rel) => match(rel));
      }
    } catch (e) {
      // An Ask rule that is too slow for this call asks: the person decides, nothing passes unread.
      if (r.do === 'ask' && isTimeout(e)) { ask ??= r.words; continue; }
      return { block: isTimeout(e) ? SLOW : 'A rule could not be checked, so the call was blocked. Fix its pattern on the Rules page.' };
    }
    if (!hit) continue;
    if (r.do === 'block') return { block: `Blocked by rule: ${r.words}` };
    ask ??= r.words;
  }
  return ask === undefined ? undefined : { ask };
}

/**
 * For a search that `checkRules` let through: says which of the files it meets a Block path rule closes, so their names and text stay out of the answer.
 * Undefined: no such rule. The files are real paths (a search follows no link).
 */
export function closedFiles(rules: Rule[], call: { tool: string; cwd: string }, h: RuleHelpers): ((abs: string) => boolean) | undefined {
  const test = tester();
  const match = rules
    .filter((r) => r.on && r.do === 'block' && r.check?.path && !r.check.command && inScope(r, call.cwd) && (!r.check.tool || test(`^(?:${r.check.tool})$`, call.tool, RETRY_MS)))
    .map((r) => pathMatcher(r.check!.path!, h));
  if (!match.length) return undefined;
  const roots = [...new Set([path.resolve(call.cwd), real(path.resolve(call.cwd))])];
  return (abs) => roots.some((root) => { const rel = lower(slash(h.relPath(abs, root))); return match.some((m) => m(rel)); });
}

/** Why a rule cannot be saved, or a warning that goes with a save. */
export function validate(r: Rule, h: RuleHelpers): { error?: string; warning?: string } {
  if (typeof r.words !== 'string' || !r.words.trim()) return { error: 'Write the rule in a line.' };
  if (r.words.length > MAX_WORDS) return { error: `Keep the rule to ${MAX_WORDS} characters.` };
  if (/[\r\n]/.test(r.words)) return { error: 'Write the rule in one line.' };
  if (r.do !== 'block' && r.do !== 'ask') return { error: 'Choose Block or Ask.' };
  // Everything readRules checks, so a save can never write a file that readRules then refuses.
  if (typeof r.id !== 'string' || !r.id) return { error: 'The rule has no id.' };
  if (typeof r.on !== 'boolean') return { error: 'On must be true or false.' };
  if (r.folder !== undefined && typeof r.folder !== 'string') return { error: 'The folder must be text.' };
  if (r.check !== undefined && (!r.check || typeof r.check !== 'object' || Array.isArray(r.check))) return { error: 'The check is not valid.' };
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
      // A pattern that backtracks without end is refused here, where a person can fix it, not met later as a block.
      const test = tester();
      for (const s of HARD) {
        try { test(k === 'tool' ? `^(?:${v})$` : v, s, SAVE_MS); } catch (e) { if (isTimeout(e)) return { error: `The ${k} pattern is too slow. Make it simpler.` }; }
      }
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
