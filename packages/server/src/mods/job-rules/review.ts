import fs from 'node:fs';
import path from 'node:path';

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
export function workerRules(files: string[], worker: string, read: (file: string) => string): { text: string; ids: string[] } {
  const ids = new Set<string>();
  const mine: Rule[] = [];
  try {
    for (const file of files) mine.push(...parseRules(file, read, ids).filter((r) => r.appliesTo.some((a) => a.toLowerCase() === worker.toLowerCase())));
  } catch (e) {
    return { text: `[Reins · job rules]\n${(e as Error).message} Tell the user; do not guess the rules.`, ids: [] };
  }
  if (!mine.length) return { text: '', ids: [] };
  return { text: `[Reins · job rules for ${worker}]\nFollow these rules. Your reply is not proof: the owner checks the assembled result.\n${mine.map((r) => `- ${r.id}: ${r.instruction}`).join('\n')}`, ids: mine.map((r) => r.id) };
}

/** workerRules over files read from the project folder: a path outside it, a link out of it or a file over 256 KB is unreadable. */
export function workerRulesIn(cwd: string, files: string[], worker: string): { text: string; ids: string[] } {
  const root = fs.realpathSync(cwd);
  return workerRules(files, worker, (rel) => {
    const real = fs.realpathSync(path.resolve(root, rel));
    const out = path.relative(root, real);
    if (!out || out.startsWith('..') || path.isAbsolute(out) || fs.statSync(real).size > 256 * 1024) throw new Error('outside the project or too big');
    return fs.readFileSync(real, 'utf8');
  });
}

export function ruleReview(rules: string[], inputs: string[], preview: string, read: (file: string) => string) {
  const ids = new Set<string>();
  const rows: string[] = [];
  let blocked = false;
  for (const file of rules) {
    if (!file.endsWith('.json')) {
      rows.push(`${file}\nNeeds review: unstructured rule file.`);
      continue;
    }
    for (const entry of parseRules(file, read, ids)) {
      let result = 'Needs review: no automatic check.';
      const check = entry.check;
      if (check !== undefined) {
        if (!object(check) || typeof check.file !== 'string' || !inputs.includes(check.file) || !Array.isArray(check.fields) || check.fields.length !== 2 || !check.fields.every(word) || check.fields[0] === check.fields[1]) throw new Error(`Invalid check for ${entry.id}. Name a staged input and two different frame fields.`);
        const [a, b] = check.fields as [string, string];
        let data: unknown;
        try { data = JSON.parse(read(check.file)); } catch { /* report unavailable evidence */ }
        const x = object(data) && Object.hasOwn(data, a) ? data[a] : undefined;
        const y = object(data) && Object.hasOwn(data, b) ? data[b] : undefined;
        if (!frame(x) || !frame(y)) { blocked = true; result = `Missing evidence: ${check.file} needs frame numbers for ${a} and ${b}.`; }
        else if (x !== y) { blocked = true; result = `Failed: ${a} at frame ${x}, ${b} at frame ${y}.`; }
        else result = `Passed: ${a} and ${b} at frame ${x}.`;
      }
      rows.push(`${entry.instruction}\nApplies to: ${entry.appliesTo.join(' + ')}\n${result}`);
    }
  }
  rows.push(`${blocked ? 'Action blocked' : 'Ready for your review'}\nPreview file: ${preview}`);
  const text = rows.join('\n\n');
  if (text.length > 8192) throw new Error('The rule review is too long. Shorten the rules or split the workflow.');
  return { text, blocked };
}
