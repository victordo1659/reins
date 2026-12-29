// The checks and writes behind `reins_skill`: create, patch, file and playbook, only in `<home>/skills`. Fully sync; no chat wiring here.
// Every new byte is built and checked in memory first; a write is a dot-named temp file or folder and one rename, so a refusal leaves nothing behind.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { blocksNote, filesCheck, notSavedWords, playbookFile, saveCheck, stepsIn } from './agent-tools.js';
import { AGENTS_MAX } from './loop/system.js';
import { isUnder } from './loop/paths.js';
import { DEVICE_NAME } from './run-cli.js';
import { KEY_IN_SKILL } from './secrets.js';
import { homeSkillDir, SKILL_NAME, skillTextProblem, type Skill } from './skills.js';

const FIELDS: Record<string, string[]> = {
  create: ['name', 'description', 'text'],
  patch: ['name', 'old_text', 'text', 'file'],
  file: ['name', 'file', 'text'],
  playbook: ['name', 'description', 'text', 'files'],
};
const DESC_MAX = 1024;
const FILE_MAX = 1_048_576; // 1 MiB a supporting file (Hermes' cap)
const TREE_FILES = 200; // ponytail: a skill folder takes new files up to 200 and 10 MiB; real skills are far smaller
const TREE_BYTES = 10 * 1_048_576;
const DIRS = ['references', 'templates', 'scripts', 'assets'];
const LINK_LINE = 'Reins runs this as a playbook (playbook.reins.md). Other agents: follow the steps below.';

const PLAYBOOK = 'playbook.reins.md';
/** The run file Reins makes from the steps in a playbook's SKILL.md; undefined for a skill that is no such playbook. */
const madeFrom = (name: string, md: string): string | undefined => {
  const steps = md.replace(/\r\n/g, '\n').split(`\n\n${LINK_LINE}\n\n`)[1];
  return steps?.trim() ? playbookFile(name, steps) : undefined;
};
const readText = (file: string): string | undefined => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } };
/** True when the steps an agent reads (SKILL.md) are not the ones a run follows (playbook.reins.md). */
export function runFileDiffers(dir: string, name: string): boolean {
  const want = madeFrom(name, readText(path.join(dir, 'SKILL.md')) ?? '');
  return want !== undefined && want !== readText(path.join(dir, PLAYBOOK))?.replace(/\r\n/g, '\n');
}
/**
 * SKILL.md went from `before` to what it is now: the run file follows, when it was the one made from `before` or is gone. One that was changed by
 * hand (a model on a block, a check) stays. Returns false when it stays behind.
 */
export function followSteps(dir: string, name: string, before: string): boolean {
  const to = path.join(dir, PLAYBOOK);
  const now = readText(to)?.replace(/\r\n/g, '\n');
  const want = madeFrom(name, readText(path.join(dir, 'SKILL.md')) ?? '');
  if (want === undefined || want === now) return true;
  if (now !== undefined && now !== madeFrom(name, before)) return false;
  const tmp = path.join(dir, tmpName(PLAYBOOK));
  try { fs.writeFileSync(tmp, want); fs.renameSync(tmp, to); return true; } catch { fs.rmSync(tmp, { force: true }); return false; }
}
export const STEPS_DIFFER = `A run follows ${PLAYBOOK}, and that file does not have the same steps as SKILL.md. To make it from SKILL.md again, delete ${PLAYBOOK} and patch SKILL.md; to keep it, put the change in it too.`;

export type SkillSaved = { refused: string } | { saved: string; name: string; action: string };
interface Opts { home: string; skills: Skill[]; playbookNames: string[]; has(s: string): boolean }

const real = (p: string) => fs.realpathSync(p);
const refuse = (refused: string) => ({ refused });
const wrote = (to: string, text: string) => fs.writeFileSync(to, text, text.startsWith('#!') && process.platform !== 'win32' ? { mode: 0o755 } : {});
const tmpName = (base: string) => `.${base}.${process.pid}.${Date.now().toString(36)}.tmp`;

/** The words that refuse a relative path (with `/`), or undefined. */
export function pathProblem(rel: string): string | undefined {
  if (!rel || rel.includes('\0') || rel.includes('\\') || rel.includes(':') || rel.startsWith('/') || path.posix.normalize(rel) !== rel) return 'must be a relative path inside the skill, with no .. and no colon';
  const parts = rel.split('/');
  if (parts.some((s) => s === '..' || s === '.' || !s)) return 'must be a relative path inside the skill, with no .. and no colon';
  if (parts.some((s) => DEVICE_NAME.test(s))) return 'has a name Windows cannot use';
  return undefined;
}
/** What a new file's path must be on top of `pathProblem`. */
const dirProblem = (rel: string) => (rel.split('/').length < 2 || !DIRS.includes(rel.split('/')[0]!) ? `must be under ${DIRS.join('/, ')}/`
  : rel.split('/').some((s) => /[. ]$/.test(s)) ? 'has a name that ends in a dot or a space, which Windows cannot open' : undefined);

export const shaOf = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
/** The note of what a create or playbook save wrote: `{ <path in the skill>: <sha256> }`, named by the hash of its SKILL.md (the `sha` of the chat's row). Undo removes only these files. */
export const madePath = (home: string, name: string, md: Buffer | string) => path.join(home, 'skill-undo', name, `made-${shaOf(md)}.json`);

/** What the save that left this SKILL.md wrote. `noted` false: a save from before the note, where only SKILL.md and a playbook built from its steps are known. */
export function madeFiles(home: string, name: string, md: Buffer): { files: Record<string, unknown>; noted: boolean } {
  try {
    const v = JSON.parse(fs.readFileSync(madePath(home, name, md), 'utf8')) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return { files: v as Record<string, unknown>, noted: true };
  } catch { /* no note */ }
  const steps = md.toString('utf8').split(`\n\n${LINK_LINE}\n\n`)[1];
  return { files: { 'SKILL.md': shaOf(md), ...(steps ? { 'playbook.reins.md': shaOf(playbookFile(name, steps)) } : {}) }, noted: false };
}

/** `{ count, bytes }` of the plain files below `dir`. */
function tree(dir: string): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const t = tree(p); count += t.count; bytes += t.bytes; } else if (e.isFile()) { count++; bytes += fs.statSync(p).size; }
  }
  return { count, bytes };
}

/** The frontmatter, a blank line, then the body. `yaml.stringify` with no folding keeps the description on one line. */
const skillMd = (name: string, description: string, body: string) => `---\n${stringify({ name, description }, { lineWidth: 0 })}---\n\n${body.trim()}\n`;

/** SKILL.md text checked as a saved skill must be: reads with no problem, within the load cap. */
function mdProblem(text: string, folder: string): string | undefined {
  const bad = skillTextProblem(text, folder);
  if (bad) return bad;
  return text.length > AGENTS_MAX ? `SKILL.md would be over ${AGENTS_MAX} characters, so the agent would get it cut` : undefined;
}

export function saveSkill(input: unknown, o: Opts): SkillSaved {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return refuse(notSavedWords('the call needs an action and the fields of that action'));
  const i = input as Record<string, unknown>;
  const action = i.action;
  if (typeof action !== 'string' || !FIELDS[action]) return refuse(`Unknown action ${JSON.stringify(String(action).slice(0, 40))}. Use create, patch, file or playbook.`);
  const allowed = FIELDS[action]!;
  for (const k of Object.keys(i)) if (k !== 'action' && !allowed.includes(k)) return refuse(`The ${action} action does not take "${k.slice(0, 40)}". It takes: ${allowed.join(', ')}.`);
  for (const k of allowed) {
    const v = i[k];
    if (v === undefined ? k !== 'file' && k !== 'files' : k === 'files' ? typeof v !== 'object' || v === null || Array.isArray(v) : typeof v !== 'string') return refuse(notSavedWords(`${k} is ${v === undefined ? 'missing' : 'not the right type'}`));
  }
  const name = i.name as string;
  const text = i.text as string;
  const files = i.files as Record<string, unknown> | undefined;
  // Keys first, over every string: a later check may quote the text in its words.
  const strings = [...allowed.filter((k) => k !== 'files').map((k) => i[k]), ...(files ? Object.entries(files).flat() : [])];
  if (strings.some((s) => typeof s === 'string' && o.has(s))) return refuse(KEY_IN_SKILL);
  if (!SKILL_NAME.test(name) || DEVICE_NAME.test(name)) return refuse(notSavedWords('the name must be 1 to 64 lowercase letters, digits or dashes, starting with a letter or digit, and not a Windows device name'));
  return action === 'patch' ? patch(name, i.old_text as string, text, i.file as string | undefined, o)
    : action === 'file' ? addFile(name, i.file as string, text, o)
      : make(action, name, i.description as string, text, files, o);
}

/** create and playbook: a whole new folder, written in a temp folder and renamed. */
function make(action: string, name: string, description: string, text: string, files: Record<string, unknown> | undefined, o: Opts): SkillSaved {
  const taken = `A skill or playbook named ${name} exists. Patch it, or pick another name.`;
  const root = path.join(o.home, 'skills');
  const target = path.join(root, name);
  const exists = () => { try { fs.lstatSync(target); return true; } catch { return false; } };
  if (o.skills.some((s) => s.name === name) || o.playbookNames.includes(name) || exists()) return refuse(taken);
  if (description.length < 1 || description.length > DESC_MAX || /[\r\n]/.test(description)) return refuse(notSavedWords(`the description must be one line of 1 to ${DESC_MAX} characters`));
  if (!text.trim()) return refuse(notSavedWords('text is empty'));
  const out: Array<[string, string]> = [];
  let body = text;
  if (action === 'playbook') {
    const whole = /^---\r?\n/.test(text);
    const steps = whole ? stepsIn(text) : text.trim();
    if (!steps) return refuse(notSavedWords('the playbook has no steps in plain text'));
    body = `${LINK_LINE}\n\n${steps}`;
    const check = saveCheck(name, playbookFile(name, text), o);
    if (check.refused) return refuse(check.refused);
    out.push(['playbook.reins.md', playbookFile(name, text)]);
    const fc = filesCheck(files, o);
    if ('refused' in fc) return refuse(fc.refused);
    for (const [rel] of fc.files) {
      const bad = pathProblem(rel) ?? dirProblem(rel);
      if (bad) return refuse(notSavedWords(`the file ${JSON.stringify(rel.slice(0, 80))} ${bad}`));
    }
    if (new Set(fc.files.map(([rel]) => rel.toLowerCase())).size < fc.files.length) return refuse(notSavedWords('two files have names that differ only in capital letters'));   // one file on Windows and Mac
    out.push(...fc.files);
  }
  const md = skillMd(name, description, body);
  const bad = mdProblem(md, name);
  if (bad) return refuse(notSavedWords(bad));
  const tmp = path.join(root, tmpName(name));
  try {
    fs.mkdirSync(tmp, { recursive: true });
    wrote(path.join(tmp, 'SKILL.md'), md);
    for (const [rel, body2] of out) {
      const to = path.join(tmp, ...rel.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      wrote(to, body2);
    }
    if (exists()) { fs.rmSync(tmp, { recursive: true, force: true }); return refuse(taken); }
    fs.renameSync(tmp, target);
  } catch {
    fs.rmSync(tmp, { recursive: true, force: true });
    return refuse(notSavedWords('Reins could not write the skill'));
  }
  try {
    const note = madePath(o.home, name, md);
    fs.mkdirSync(path.dirname(note), { recursive: true });
    fs.writeFileSync(note, JSON.stringify(Object.fromEntries([['SKILL.md', md], ...out].map(([rel, t]) => [rel, shaOf(t!)]))));
  } catch { /* the save is done; Undo then takes only what it can tell is from Reins */ }
  return { saved: `Saved the skill ${name} (${action}). It is in ${target}.${action === 'playbook' ? blocksNote(playbookFile(name, text)) : ''}`, name, action };
}

/** The real folder of a home skill Reins may write in, or the words that refuse. */
function homeDir(name: string, o: Opts): { dir: string } | { refused: string } {
  const s = o.skills.find((k) => k.name === name && k.read && !k.problem && !k.shadowedBy);
  if (!s) return refuse(`There is no skill ${name} that Reins can change. Load it first, or create it.`);
  // W52 F1: an imported skill (Hermes, a project folder) is read-only to Reins; never invite editing its files
  if (s.source !== 'home') return refuse(`This skill is imported read-only from ${s.dir}. Save the lesson as a new Reins skill (reins_skill create) or in memory.`);
  const dir = homeSkillDir(o.home, path.basename(s.dir));
  if (!dir || dir !== real(s.dir)) return refuse(`The skill ${name} is a link or sits outside the Reins skills folder, so Reins does not change it.`);
  return { dir };
}

/** Write `text` to `abs` through a dot-named temp file in its folder. `before` is the bytes the checks saw (undefined: a new file); the target is read again just before the rename. */
function replace(abs: string, text: string, before: Buffer | undefined): string | undefined {
  const tmp = path.join(path.dirname(abs), tmpName(path.basename(abs)));
  try {
    wrote(tmp, text);
    if (before && process.platform !== 'win32') fs.chmodSync(tmp, fs.statSync(abs).mode & 0o777 | (text.startsWith('#!') ? 0o755 : 0));
    let now: Buffer | undefined;
    try { now = fs.readFileSync(abs); } catch { now = undefined; }
    if (before ? !now || !now.equals(before) : now) { fs.rmSync(tmp, { force: true }); return 'The skill changed meanwhile; load it again.'; }
    fs.renameSync(tmp, abs);
    return undefined;
  } catch {
    fs.rmSync(tmp, { force: true });
    return notSavedWords('Reins could not write the file');
  }
}

function patch(name: string, old: string, text: string, file: string | undefined, o: Opts): SkillSaved {
  const h = homeDir(name, o);
  if ('refused' in h) return h;
  const rel = file ?? 'SKILL.md';
  const bad = pathProblem(rel);
  if (bad) return refuse(notSavedWords(`the file ${JSON.stringify(rel.slice(0, 80))} ${bad}`));
  const abs = path.join(h.dir, ...rel.split('/'));
  let before: Buffer;
  try {
    if (!isUnder(real(path.dirname(abs)), h.dir)) return refuse(`Blocked by Reins: "${rel}" leads outside the skill ${name}.`);
    const st = fs.lstatSync(abs);
    if (!st.isFile()) return refuse(`"${rel}" is not a plain file in the skill ${name}.`);
    if (st.size > FILE_MAX) return refuse(notSavedWords(`the file ${rel} is over 1 MiB`));
    before = fs.readFileSync(abs);
  } catch { return refuse(`There is no file "${rel}" in the skill ${name}.`); }
  const raw = before.toString('utf8');
  if (!Buffer.from(raw).equals(before)) return refuse(notSavedWords(`the file ${rel} is not UTF-8 text, and a patch would break its other letters`));
  const body = raw; // a leading BOM stays in the text, so it is kept
  if (!old) return refuse(notSavedWords('old_text is empty'));
  const crlf = body.includes('\r\n') && !old.includes('\r\n');
  const find = crlf ? old.replace(/\n/g, '\r\n') : old;
  const put = crlf ? text.replace(/\r?\n/g, '\r\n') : text;
  const at: number[] = [];
  for (let k = body.indexOf(find); k >= 0; k = body.indexOf(find, k + find.length)) at.push(k);
  if (at.length === 0) return refuse(`old_text was not found in ${rel}. Load the skill and copy the part exactly.`);
  if (at.length > 1) return refuse(`old_text was found ${at.length} times in ${rel}. Give more of the text around it, so it is found once.`);
  const next = body.slice(0, at[0]) + put + body.slice(at[0]! + find.length);
  if (Buffer.byteLength(next) > FILE_MAX) return refuse(notSavedWords(`the file ${rel} would be over 1 MiB`));
  const top = rel.toLowerCase();
  const why = top === 'skill.md' ? mdProblem(next, path.basename(h.dir)) : top === 'playbook.reins.md' ? saveCheck(name, next, o).refused : undefined;
  if (why) return refuse(top === 'skill.md' ? notSavedWords(why) : why);
  const failed = replace(abs, next, before);
  if (failed) return refuse(failed);
  const same = top === 'skill.md' ? followSteps(h.dir, name, raw) : top !== PLAYBOOK || !runFileDiffers(h.dir, name);
  return { saved: `Saved the skill ${name} (patch). It is in ${h.dir}.${same ? '' : ` ${STEPS_DIFFER}`}`, name, action: 'patch' };
}

function addFile(name: string, rel: string, text: string, o: Opts): SkillSaved {
  const h = homeDir(name, o);
  if ('refused' in h) return h;
  const bad = pathProblem(rel) ?? dirProblem(rel);
  if (bad) return refuse(notSavedWords(`the file ${JSON.stringify(rel.slice(0, 80))} ${bad}`));
  if (Buffer.byteLength(text) > FILE_MAX) return refuse(notSavedWords(`the file ${rel} is over 1 MiB`));
  const abs = path.join(h.dir, ...rel.split('/'));
  let before: Buffer | undefined;
  try {
    // The nearest folder that exists must be a real folder inside the skill (a link that leads out is refused).
    let up = path.dirname(abs);
    while (!fs.existsSync(up)) up = path.dirname(up);
    if (!isUnder(real(up), h.dir) || !fs.statSync(up).isDirectory()) return refuse(`Blocked by Reins: "${rel}" leads outside the skill ${name}.`);
    try {
      const st = fs.lstatSync(abs);
      if (!st.isFile()) return refuse(`"${rel}" is not a plain file in the skill ${name}.`);
      before = fs.readFileSync(abs);
    } catch (e) { if ((e as { code?: string }).code !== 'ENOENT') throw e; }
    const t = tree(h.dir);
    if (!before && (t.count >= TREE_FILES || t.bytes + Buffer.byteLength(text) > TREE_BYTES)) return refuse(notSavedWords(`the skill folder is full (${TREE_FILES} files, ${TREE_BYTES / 1_048_576} MiB)`));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
  } catch { return refuse(notSavedWords('Reins could not write the file')); }
  const failed = replace(abs, text, before);
  return failed ? refuse(failed) : { saved: `Saved the skill ${name} (file). It is in ${h.dir}.`, name, action: 'file' };
}
