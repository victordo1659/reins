import fs from 'node:fs';
import path from 'node:path';
import { heardVerdict, measureSound, windowsOf } from './sound.js';

// Structured rule files are data, never commands. Checks read only inputs already pinned by the job.
const word = (s: unknown): s is string => typeof s === 'string' && /^[a-z][a-z0-9_-]{0,39}$/i.test(s);
const line = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 180 && !/[\r\n]/.test(s);
const object = (s: unknown): s is Record<string, unknown> => !!s && typeof s === 'object' && !Array.isArray(s);
const frame = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

interface Rule { id: string; instruction: string; appliesTo: string[]; check?: unknown }

/** The rules of one structured rule file, checked; throws a plain sentence when the file is unreadable or a rule is malformed. */
function parseRules(file: string, read: (file: string) => string, ids = new Set<string>()): Rule[] {
  let entries: unknown;
  try { entries = JSON.parse(read(file)); } catch { throw new Error(`Cannot read rules from ${file}.`); }
  if (!Array.isArray(entries) || !entries.length) throw new Error(`${file} must contain a nonempty list of rules.`);
  for (const entry of entries as unknown[]) {
    if (!object(entry) || !word(entry.id) || ids.has(entry.id) || !line(entry.instruction) || !Array.isArray(entry.appliesTo) || !entry.appliesTo.length || entry.appliesTo.length > 6 || !entry.appliesTo.every(word)) throw new Error(`Invalid or duplicate rule in ${file}. Each rule needs an id, instruction and appliesTo.`);
    ids.add(entry.id);
    if (ids.size > 16) throw new Error('Use at most 16 structured rules per job step.');
  }
  return entries as Rule[];
}

/** What one worker is told: the rules whose appliesTo names it (any case), as a short brief, and their ids. A bad file is told, never skipped silently. */
export function workerRules(files: string[], worker: string, read: (file: string) => string): { text: string; ids: string[]; error?: string } {
  const ids = new Set<string>();
  const mine: Rule[] = [];
  try {
    for (const file of files) mine.push(...parseRules(file, read, ids).filter((r) => r.appliesTo.some((a) => a.toLowerCase() === worker.toLowerCase())));
  } catch (e) {
    return { text: `[Reins · job rules]\n${(e as Error).message} Tell the user; do not guess the rules.`, ids: [], error: (e as Error).message };
  }
  if (!mine.length) return { text: '', ids: [] };
  return { text: `[Reins · job rules for ${worker}]\nFollow these rules. Your reply is not proof: the owner checks the assembled result.\n${mine.map((r) => `- ${r.id}: ${r.instruction}`).join('\n')}`, ids: mine.map((r) => r.id) };
}

/** workerRules over files read from the project folder: a path outside it, a link out of it or a file over 256 KB is unreadable. */
export function workerRulesIn(cwd: string, files: string[], worker: string): { text: string; ids: string[]; error?: string } {
  const root = fs.realpathSync(cwd);
  return workerRules(files, worker, (rel) => {
    const real = fs.realpathSync(path.resolve(root, rel));
    const out = path.relative(root, real);
    if (!out || out.startsWith('..') || path.isAbsolute(out) || fs.statSync(real).size > 256 * 1024) throw new Error('outside the project or too big');
    return fs.readFileSync(real, 'utf8');
  });
}

const json = (file: string, read: (file: string) => string): unknown => { try { return JSON.parse(read(file)); } catch { return undefined; } };
const plural = (n: number) => `${n} frame${n === 1 ? '' : 's'}`;
const shown = (frames: number[]) => (frames.length > 12 ? `${frames.slice(0, 12).join(', ')}, ...` : frames.join(', '));

/** The times one side of a check names, in frames: `list` is a key of the file's object (none: the file is the list), `where` keeps items with those exact values, `fps` turns seconds into frames. Undefined when the evidence is not there. */
function times(side: Record<string, unknown>, fps: number | undefined, read: (file: string) => string): number[] | undefined {
  const data = json(side.file as string, read);
  const list = side.list === undefined ? data : object(data) && Object.hasOwn(data, side.list as string) ? data[side.list as string] : undefined;
  if (!Array.isArray(list) || !list.length) return undefined;
  const where = object(side.where) ? Object.entries(side.where) : [];
  const out: number[] = [];
  for (const item of list) {
    if (!object(item) || !where.every(([k, v]) => item[k] === v)) continue;
    const t = item[side.at as string];
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) return undefined;
    out.push(fps ? Math.round(t * fps) : t);
  }
  return out;
}

const sideOk = (side: unknown, inputs: string[]): side is Record<string, unknown> => object(side) && typeof side.file === 'string' && inputs.includes(side.file) && word(side.at)
  && (side.list === undefined || word(side.list)) && (side.where === undefined || (object(side.where) && Object.values(side.where).every((v) => ['string', 'number', 'boolean'].includes(typeof v))));

/** What a check may look at: the pinned files by name (`read`), and by real path (`abs`) for the ones ffmpeg listens to. */
export interface ReviewContext { read: (file: string) => string; abs?: (rel: string) => string; bin?: string; timeoutMs?: number }
type Ctx = ReviewContext & { inputs: string[]; preview: string };
type Verdict = { result: string; blocked: boolean };

const whole = (v: unknown): v is number => frame(v) && v <= 300;
const rateOk = (v: unknown): v is number => typeof v === 'number' && v > 0 && v <= 240;
const noTimes = (side: Record<string, unknown>): Verdict => ({ blocked: true, result: `Missing evidence: ${side.file as string} needs a nonempty list${side.list ? ` ${side.list as string}` : ''} with a number ${side.at as string} in each item.` });

/** Each cue has sound in the rendered file itself (an input or the preview), measured with ffmpeg. */
async function heardCheck(id: string, check: Record<string, unknown>, ctx: Ctx): Promise<Verdict> {
  const { heard, cues, fps, within, floor = -45 } = check;
  if (typeof heard !== 'string' || !(ctx.inputs.includes(heard) || heard === ctx.preview) || !sideOk(cues, ctx.inputs) || !rateOk(fps) || !whole(within)
    || !(typeof floor === 'number' && floor >= -90 && floor <= 0) || check.rise !== undefined) {
    throw new Error(`Invalid check for ${id}. Name a staged input or the preview in "heard", staged cues with an "at" field, an fps, a whole-frame "within" and an optional floor.`);
  }
  const frames = times(cues, fps, ctx.read);
  if (!frames?.length) return noTimes(cues);
  if (frames.length > 300) throw new Error('Use at most 300 cues in one sound check.');
  if (!ctx.abs) return { blocked: true, result: `Missing evidence: ${heard} was not measured.` };
  // ponytail: one ffmpeg run per rule; share one run per file if a job has several sound rules.
  const measured = await measureSound(ctx.abs(heard), windowsOf(frames, fps, within).ranges, ctx);
  return heardVerdict(heard, frames, measured, { fps, within, floor, timeoutMs: ctx.timeoutMs });
}

/** Each time in one list has a time in the other within `within` frames: a card and its sound hit, a cut and its beat. */
function eachCheck(id: string, check: Record<string, unknown>, { inputs, read }: Ctx): Verdict {
  const { each, near, fps, within } = check;
  if (!sideOk(each, inputs) || !sideOk(near, inputs) || (fps !== undefined && !rateOk(fps)) || !whole(within)) {
    throw new Error(`Invalid check for ${id}. Name two staged inputs with an "at" field, an optional fps and a whole-frame "within".`);
  }
  const rate = fps as number | undefined;
  const a = times(each, rate, read);
  if (!a?.length) return noTimes(each);
  const b = times(near, rate, read) ?? [];
  for (const x of a) {
    const best = b.reduce<number | undefined>((m, y) => (m === undefined || Math.abs(y - x) < Math.abs(m - x) ? y : m), undefined);
    if (best === undefined || Math.abs(best - x) > within) return { blocked: true, result: `Failed: frame ${x} in ${each.file} has no match in ${near.file as string} within ${plural(within)} (nearest ${best ?? 'none'}).` };
  }
  return { blocked: false, result: `Passed: all ${a.length} at frames ${shown(a)} have a match within ${plural(within)}.` };
}

/** Two frame numbers in one file are the same. */
function fieldsCheck(id: string, check: Record<string, unknown>, { inputs, read }: Ctx): Verdict {
  if (typeof check.file !== 'string' || !inputs.includes(check.file) || !Array.isArray(check.fields) || check.fields.length !== 2 || !check.fields.every(word) || check.fields[0] === check.fields[1]) throw new Error(`Invalid check for ${id}. Name a staged input and two different frame fields.`);
  const [a, b] = check.fields as [string, string];
  const data = json(check.file, read);
  const x = object(data) && Object.hasOwn(data, a) ? data[a] : undefined;
  const y = object(data) && Object.hasOwn(data, b) ? data[b] : undefined;
  if (!frame(x) || !frame(y)) return { blocked: true, result: `Missing evidence: ${check.file} needs frame numbers for ${a} and ${b}.` };
  if (x !== y) return { blocked: true, result: `Failed: ${a} at frame ${x}, ${b} at frame ${y}.` };
  return { blocked: false, result: `Passed: ${a} and ${b} at frame ${x}.` };
}

/** The kinds of check, picked by the one kind key a check has; a check with none is read as the two-field form. */
const kinds: { key: string; run: (id: string, check: Record<string, unknown>, ctx: Ctx) => Verdict | Promise<Verdict> }[] = [
  { key: 'heard', run: heardCheck },
  { key: 'each', run: eachCheck },
  { key: 'fields', run: fieldsCheck },
];

/** One rule's check, run on the pinned files only. The verdict is these words, never a worker's reply. */
function runCheck(id: string, check: unknown, ctx: Ctx): Verdict | Promise<Verdict> {
  const data = object(check) ? check : {};
  const [kind, other] = kinds.filter((k) => data[k.key] !== undefined);
  if (other) throw new Error(`Invalid check for ${id}. Use only one of "heard", "each" and "fields".`);
  return (kind?.run ?? fieldsCheck)(id, data, ctx);
}

export async function ruleReview(rules: string[], inputs: string[], preview: string, context: ReviewContext) {
  const ids = new Set<string>();
  const rows: string[] = [];
  let blocked = false;
  for (const file of rules) {
    if (!file.endsWith('.json')) {
      rows.push(`${file}\nNeeds review: unstructured rule file.`);
      continue;
    }
    for (const entry of parseRules(file, context.read, ids)) {
      let result = 'Needs review: no automatic check.';
      if (entry.check !== undefined) {
        const r = await runCheck(entry.id, entry.check, { ...context, inputs, preview });
        result = r.result;
        if (r.blocked) blocked = true;
      }
      rows.push(`${entry.instruction}\nApplies to: ${entry.appliesTo.join(' + ')}\n${result}`);
    }
  }
  rows.push(`${blocked ? 'Action blocked' : 'Ready for your review'}\nPreview file: ${preview}`);
  const text = rows.join('\n\n');
  if (text.length > 8192) throw new Error('The rule review is too long. Shorten the rules or split the workflow.');
  return { text, blocked };
}
