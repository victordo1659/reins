// W40 T8 (spec 2.1, 2.3 to 2.6): the pure parts of the learn pass. Parse the two answers, check each action, pick the model, build the lesson input.
import type { CatalogModel } from './catalog.js';
import { suggest, type Item } from './finder.js';
import { dayPasses, daySpend } from './learn-log.js';
import type { Signal } from './learn-signals.js';
import { BAD_ANSWER, DAY_LIMIT, dayCapLine, NO_CHEAP } from './learn-words.js';
import type { LearnItem, LessonPromptInput } from './review.js';

export interface Bad { bad: string }
type Why = { why_seq: number[] };
export type LearnAction = Why & (
  | { do: 'rule'; target: 'user' | 'project'; op: 'add' | 'replace'; text: string; old_text?: string }
  | { do: 'patch'; skill: string; file: 'SKILL.md' | 'playbook.reins.md'; old_text: string; text: string }
  | { do: 'create'; kind: 'skill' | 'playbook'; name: string; description: string; text: string }
);

const ACTIONS_MAX = 3;
const RULE_MAX = 300;
const PATCH_MAX = 4000;
const CREATE_MAX = 8000;
const INPUT_MAX = 16_000;
const SKILL_TEXT_MAX = 6000;
const TEXTS_EACH = 2;
const CALL1_USD = 0.02;
const CALL2_USD = 0.05;

const bad: Bad = { bad: BAD_ANSWER };

/** The whole answer as one JSON object (a ```json fence is stripped), else undefined. */
function object(text: string): Record<string, unknown> | undefined {
  const body = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/, '$1');
  try {
    const o: unknown = JSON.parse(body);
    return o && typeof o === 'object' && !Array.isArray(o) ? o as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

export function parseFlags(text: string, items: LearnItem[]): number[] | Bad {
  const flag = object(text)?.flag;
  const known = new Set<unknown>(items.map((i) => i.n));
  return Array.isArray(flag) && flag.every((n) => known.has(n)) ? flag as number[] : bad;
}

function action(v: unknown): LearnAction | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const a = v as Record<string, unknown>;
  const has = (...keys: string[]) => keys.every((k) => typeof a[k] === 'string');
  const why_seq = a.why_seq as number[];
  if (!Array.isArray(why_seq) || !why_seq.every((n) => Number.isInteger(n))) return undefined;
  const s = a as Record<string, string>;
  if (a.do === 'rule') {
    if ((a.target !== 'user' && a.target !== 'project') || (a.op !== 'add' && a.op !== 'replace') || !has('text') || (a.op === 'replace' && !has('old_text'))) return undefined;
    return { do: 'rule', target: a.target, op: a.op, text: s.text!, ...(a.op === 'replace' ? { old_text: s.old_text! } : {}), why_seq };
  }
  if (a.do === 'patch') {
    if ((a.file !== 'SKILL.md' && a.file !== 'playbook.reins.md') || !has('skill', 'old_text', 'text')) return undefined;
    return { do: 'patch', skill: s.skill!, file: a.file, old_text: s.old_text!, text: s.text!, why_seq };
  }
  if (a.do === 'create') {
    if ((a.kind !== 'skill' && a.kind !== 'playbook') || !has('name', 'description', 'text')) return undefined;
    return { do: 'create', kind: a.kind, name: s.name!, description: s.description!, text: s.text!, why_seq };
  }
  return undefined;
}

/** At most 3; one bad action among them and nothing is kept. */
export function parseActions(text: string): LearnAction[] | Bad {
  const list = object(text)?.actions;
  if (!Array.isArray(list)) return bad;
  const out = list.slice(0, ACTIONS_MAX).map(action);
  return out.every((a) => a !== undefined) ? out : bad;
}

export interface CheckCtx {
  /** The flagged rows of this pass. */
  flagged: LearnItem[];
  /** The home skill a new one would copy, if any (nearSkill). */
  similar: (name: string, description: string) => string | undefined;
  dayCount: number;
  dayMax: number;
}

// Words of 4+ letters, or 2+ when the word has a letter outside ASCII: Vietnamese words are short but carry marks ("dùng", "đừng").
// Common English words say nothing about what the rule is.
const COMMON = new Set('that with from this have will your they them then than when what just like also into only some more make does done been were here there about should would could'.split(' '));
const wordsOf = (s: string): string[] => (s.normalize('NFC').toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => !COMMON.has(w) && (w.length >= 4 || (w.length >= 2 && /\P{ASCII}/u.test(w))));

/** Why this action is not saved, or undefined. `cap` marks the day limit. The writers' own checks come after. */
export function checkLearnSave(a: LearnAction, ctx: CheckCtx): { refused: string; cap?: true } | undefined {
  const no = (why: string) => ({ refused: `Not saved: ${why}` });
  const quotes = a.why_seq.map((n) => ctx.flagged.find((f) => f.n === n)?.owner);
  if (!quotes.length || quotes.includes(undefined)) return no("say which of the owner's words this comes from (why_seq).");
  if (a.do === 'rule') {
    const said = new Set(wordsOf(quotes.join(' ')));
    if (!wordsOf(a.text).some((w) => said.has(w))) return no("the rule must come from the owner's words.");
    if (a.text.length > RULE_MAX || /[\r\n]/.test(a.text)) return no(`a rule is one line of at most ${RULE_MAX} characters.`);
  } else if (a.do === 'patch') {
    if (a.text.length > PATCH_MAX) return no(`a fix is at most ${PATCH_MAX} characters.`);
  } else {
    if (a.text.length > CREATE_MAX) return no(`a new ${a.kind} is at most ${CREATE_MAX} characters.`);
    if (new Set(a.why_seq).size < 2) return no(`a new ${a.kind} needs two or more moments with the same wish.`);
    const like = ctx.similar(a.name, a.description);
    if (like !== undefined) return { refused: `A skill like this exists: ${like}. Patch it instead.` };
  }
  return ctx.dayMax > 0 && ctx.dayCount >= ctx.dayMax ? { refused: dayCapLine(ctx.dayCount), cap: true } : undefined;
}

/** The input of the writer that saves this action (`reins_memory` or `reins_skill`). */
export function toWriterArgs(a: LearnAction): { tool: 'reins_memory' | 'reins_skill'; input: Record<string, unknown> } {
  if (a.do === 'rule') return { tool: 'reins_memory', input: { ops: [{ op: a.op, target: a.target, text: a.text, ...(a.old_text === undefined ? {} : { old_text: a.old_text }) }] } };
  if (a.do === 'patch') return { tool: 'reins_skill', input: { action: 'patch', name: a.skill, file: a.file, old_text: a.old_text, text: a.text } };
  return { tool: 'reins_skill', input: { action: a.kind === 'playbook' ? 'playbook' : 'create', name: a.name, description: a.description, text: a.text } };
}

export interface SkillInfo { name: string; description: string }
export interface LessonInputArgs {
  flagged: Array<LearnItem & { signal?: Signal['signal'] | string }>;
  /** The skills and playbooks in use in this chat. */
  inUse: SkillInfo[];
  /** The text of a home skill (SKILL.md or playbook.reins.md); undefined for any other. */
  skillText: (name: string) => string | undefined;
  /** Home skills that `suggest` matched on the flagged words. */
  suggested: SkillInfo[];
  memory: string;
  undone: string[];
  redact: (s: string) => string;
}

/**
 * The lesson call's input, redacted, at most 16,000 characters as JSON. Filled in this order until full: the flagged rows, the undone quotes, the memory, the skills.
 * ponytail: a pass with very many flagged rows leaves no room for skill texts; give the skills their own share if that shows.
 */
export function lessonInput(o: LessonInputArgs): LessonPromptInput {
  const r = o.redact;
  const out: LessonPromptInput = { flagged: [], skills: [], memory: '', undone: [] };
  const fits = () => JSON.stringify(out).length <= INPUT_MAX;
  const push = <T>(list: T[], v: T) => { list.push(v); if (!fits()) list.pop(); };
  /** The longest head of `text` that still fits once `set` puts it in. */
  const fill = (text: string, set: (s: string) => void) => {
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      set(text.slice(0, mid));
      if (fits()) lo = mid; else hi = mid - 1;
    }
    set(text.slice(0, lo));
  };
  for (const f of o.flagged) push(out.flagged, { n: f.n, owner: r(f.owner), tail: r(f.tail), ...(f.signal ? { signal: f.signal } : {}) });
  for (const q of o.undone) push(out.undone, r(q));
  fill(r(o.memory), (s) => { out.memory = s; });
  const seen = new Set<string>();
  const add = (list: SkillInfo[], isUsed: boolean) => {
    let texts = 0;
    for (const s of list) {
      if (seen.has(s.name)) continue;
      const text = texts < TEXTS_EACH ? o.skillText(s.name) : undefined;
      // A suggested skill is only worth sending with its text.
      if (!isUsed && text === undefined) continue;
      seen.add(s.name);
      const entry: LessonPromptInput['skills'][number] = { name: s.name, description: r(s.description) };
      out.skills.push(entry);
      if (!fits()) { out.skills.pop(); continue; }
      if (text === undefined) continue;
      texts++;
      fill(r(text).slice(0, SKILL_TEXT_MAX), (t) => { if (t) entry.text = t; else delete entry.text; });
    }
  };
  add(o.inUse, true);
  add(o.suggested, false);
  return out;
}

/** The home skill that already covers a new skill of this name and description. `homeSkills`: the finder items of the home skills and playbooks. */
export function nearSkill(name: string, description: string, homeSkills: Item[]): string | undefined {
  return suggest(`${name} ${description}`, homeSkills, new Set())[0]?.name;
}

export interface Price { input: number; output: number }
const CONTEXT_MIN = 16_000;
// ponytail: by name, since some embedding and safety models pass as cheap text models; use a catalog field if it gets one.
const NOT_A_WRITER = /embed|rerank|moderation|guard/i;

/** The cheapest catalog model that can answer in text, never one priced over the chat's own. */
function cheapest(catalog: CatalogModel[], chat: Price | undefined): string | undefined {
  const sum = (p: Price) => p.input + p.output;
  return catalog
    .filter((m) => m.price && !m.noText && (m.context ?? 0) >= CONTEXT_MIN && !NOT_A_WRITER.test(m.id) && (!chat || sum(m.price) <= sum(chat)))
    .sort((a, b) => sum(a.price!) - sum(b.price!))[0]?.id;
}

/** The owner's `bgreview` role, then `small`, then the provider's cheapest catalog model, then the chat's model only when it is free. */
export function pickModel<R>(o: { roleModel?: R | undefined; small?: string | undefined; catalog: CatalogModel[]; chat?: Price | undefined }): { role: R } | { small: string } | { model: string } | { chat: true } | { skip: string } {
  if (o.roleModel !== undefined) return { role: o.roleModel };
  if (o.small) return { small: o.small };
  const free = o.chat?.input === 0 && o.chat.output === 0;
  const model = cheapest(o.catalog, o.chat);
  if (model !== undefined) return { model };
  return free ? { chat: true } : { skip: NO_CHEAP };
}
/** May a pass start, and the most each of its two calls may spend. */
export function passRoom(home: string, settings: { dayPasses: number; dayUsd: number }, now = Date.now()): { stop: string } | { maxUsd1: number; maxUsd2: number } {
  const spent = daySpend(home, now);
  // 0 is no limit.
  if ((settings.dayPasses > 0 && dayPasses(home, now) >= settings.dayPasses) || (settings.dayUsd > 0 && spent >= settings.dayUsd)) return { stop: DAY_LIMIT };
  return { maxUsd1: CALL1_USD, maxUsd2: settings.dayUsd > 0 ? Math.min(CALL2_USD, settings.dayUsd - spent) : CALL2_USD };
}
