// Skills: a folder with a SKILL.md that Reins finds and lists, and the text the agent reads (`reins_load`). Reins never runs one.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { noLoneSurrogate } from './cards.js';
import { envHome, loginPath } from './login.js';
import { readBoundedSync } from './loop/fileio.js';
import { isUnder, walkFiles } from './loop/paths.js';
import { AGENTS_BYTES, AGENTS_MAX } from './loop/system.js';
import type { LoginSpec } from './mods/types.js';

/** The same rule as `TEMPLATE_NAME` (agent-tools.ts); copied so this file imports no server file that imports it back. A test keeps them equal. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DESC_MAX = 250;
const DEPTH = 3; // ponytail: depth 3 below a source folder (Hermes nests groups); raise it if a real source nests deeper
const FILES_MAX = 200; // ponytail: the first 200 files then a count; a tree view if a skill ever holds more

/** One `skills` mod with `paths`, as its `mod.json` says: `read` true means the agent reads it; a relative path is in the project, any other is the login path form. */
export interface SkillSource {
  id: string;
  label?: string;
  read: boolean;
  paths: Array<{ path: string; dirEnv?: string }>;
  /** The source mod's own folder: what a bundled `@mod/x` path is under. No `dir` skips such a path. */
  dir?: string;
}

export interface Skill {
  name: string;
  description: string;
  dir: string;
  /** `home` for `<home>/skills`, else the id of the source mod. */
  source: string;
  /** The agent can read it (home and the sources marked `read`). False is a Browse entry. */
  read: boolean;
  userOnly?: boolean;
  /** Words in a message that bring this skill up (`triggers` in the front matter). */
  triggers?: string[];
  shadowedBy?: string;
  /** Set when the skill cannot be used; the words say why. */
  problem?: string;
  /** The absolute path of `playbook.reins.md` when the folder holds that plain file: the skill is also a playbook Reins runs. */
  playbook?: string;
}

const isFile = (p: string) => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
const real = (p: string) => { try { return fs.realpathSync(p); } catch { return p; } };
const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const cut = (s: string) => (s.length > DESC_MAX ? `${s.slice(0, DESC_MAX)}...` : s);

type Redact = (text: string, max?: number) => string;
const keep: Redact = (t, max) => (max === undefined ? t : t.slice(0, max));

/** The file as prompt text, bounded as a project file is; a file past the bound or AGENTS_MAX ends with the words that name where the rest is. Undefined when it is not a readable plain file. */
function load(abs: string, redact: Redact): string | undefined {
  try {
    const got = readBoundedSync(abs, AGENTS_BYTES);
    if (typeof got === 'string') return undefined;
    const raw = got.over ? got.buf.subarray(0, AGENTS_BYTES).toString('utf8').replace(/\uFFFD$/, '') : got.buf.toString('utf8');
    if (!got.over) {
      const whole = redact(raw);
      if (whole.length <= AGENTS_MAX) return whole;
    }
    return `${noLoneSurrogate(redact(raw, AGENTS_MAX))}\n[cut: the rest is in ${abs}; read it with your shell]`;
  } catch { return undefined; }
}

const FRONT = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
function split(text: string): { fm: Record<string, unknown>; body: string; error?: string } {
  const m = FRONT.exec(text);
  if (!m) return { fm: {}, body: text };
  const body = text.slice(m[0].length);
  try {
    const v: unknown = parse(m[1]!);
    return { fm: typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}, body };
  } catch (e) {
    return { fm: {}, body, error: collapse(e instanceof Error ? e.message : String(e)).slice(0, 120) };
  }
}

const TRIGGERS_MAX = 20;
const TRIGGER_MAX = 40;
/** The good entries of a front matter `triggers` list: one line of 1 to 40 characters each, the first 20. Anything else is dropped; undefined when none is left. */
function triggersOf(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((t): t is string => typeof t === 'string' && t.trim() !== '' && t.trim().length <= TRIGGER_MAX && !/[\r\n]/.test(t.trim())).map((t) => t.trim()).slice(0, TRIGGERS_MAX);
  return out.length ? out : undefined;
}

/** What a SKILL.md says: the name (the folder's when the front matter has none), the description, the front matter, and the words that say why it cannot be used (undefined when it can). */
function readText(text: string | undefined, folder: string) {
  const { fm, body, error } = split(text ?? '');
  const given = typeof fm.name === 'string' ? fm.name.trim() : '';
  const name = SKILL_NAME.test(given) ? given : folder;
  const raw = typeof fm.description === 'string' ? fm.description : '';
  const first = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '' && !l.startsWith('#')) ?? '';
  const description = cut(collapse(raw) || collapse(first));
  let problem: string | undefined;
  if (error !== undefined) problem = `front matter could not be read: ${error}`;
  else if (text === undefined) problem = 'SKILL.md could not be read';
  else if (!SKILL_NAME.test(name)) problem = 'the name must be lowercase letters, digits and hyphens';
  else if (description === '') problem = 'has no description, so the agent cannot tell when to use it';
  return { fm, name, description, problem };
}

/** The words that say why this SKILL.md text would not be a usable skill in a folder named `folder`; undefined when it is fine. Pure: no disk. */
export const skillTextProblem = (text: string, folder: string): string | undefined => readText(text, folder).problem;

function skillAt(dir: string, source: string, read: boolean): Skill {
  const { fm, name, description, problem } = readText(load(path.join(dir, 'SKILL.md'), keep), path.basename(dir));
  const s: Skill = { name, description, dir, source, read };
  if (fm['disable-model-invocation'] === true) s.userOnly = true;
  const triggers = triggersOf(fm.triggers);
  if (triggers) s.triggers = triggers;
  if (problem !== undefined) s.problem = problem;
  const playbook = path.join(dir, 'playbook.reins.md');
  if (isFile(playbook)) s.playbook = playbook;
  return s;
}

/** The real folder of the home skill `<home>/skills/<name>` when it is a real folder (not a link) whose realpath stays under the real `<home>/skills`; else undefined. The only folders Reins writes in. */
export function homeSkillDir(home: string, name: string): string | undefined {
  if (!name || name.startsWith('.') || /[\\/\0]/.test(name)) return undefined;
  const root = path.join(home, 'skills');
  const dir = path.join(root, name);
  try {
    if (!fs.lstatSync(dir).isDirectory()) return undefined;
    const r = fs.realpathSync(dir);
    return isUnder(r, real(root)) ? r : undefined;
  } catch { return undefined; }
}

/** The skill folders below `root` to DEPTH: a folder with SKILL.md is a skill and is not entered. Dot entries are skipped; only a top-level entry may be a link, and only when `links` (the user's own folder). */
function scan(root: string, links: boolean): string[] {
  const key = `${links}|${root}`;
  const hit = SCANS.get(key);
  if (hit && [...hit.seen].every(([d, m]) => mtimeOf(d) === m)) return hit.out;
  const seen = new Map<string, number>([[root, mtimeOf(root)]]);
  const out: string[] = [];
  const go = (dir: string, level: number) => {
    let names: string[];
    try { names = fs.readdirSync(dir).sort(); } catch { return; }
    for (const n of names) {
      if (n.startsWith('.')) continue;
      const p = path.join(dir, n);
      try {
        if (!(level === 1 && links ? fs.statSync(p) : fs.lstatSync(p)).isDirectory()) continue;
      } catch { continue; }
      seen.set(p, mtimeOf(p));
      if (isFile(path.join(p, 'SKILL.md'))) out.push(p);
      else if (level < DEPTH) go(p, level + 1);
    }
  };
  go(root, 1);
  // A folder changed in the last second is not trusted yet: a coarse clock could hide the next change in the same tick.
  if ([...seen.values()].every((m) => m < Date.now() - 1000)) SCANS.set(key, { seen, out });
  else SCANS.delete(key);
  return out;
}

/** The folder lists `scan` found, valid while every folder it looked at keeps its modified time (a skill added or removed changes its parent's). SKILL.md files are still read on every call. */
const SCANS = new Map<string, { seen: Map<string, number>; out: string[] }>();
const mtimeOf = (d: string): number => { try { return fs.statSync(d).mtimeMs; } catch { return -1; } };

/**
 * Every skill: `<home>/skills` first, then the sources the agent reads (project folders), then the Browse sources, each in order.
 * A name already taken makes the later one `shadowedBy` the first; it stays in the list. Read on each call; never throws.
 */
/** `browse`: also scan the sources the agent does not read (other apps' folders, shown on Browse). They can hold hundreds of skills
 * (about 160 ms a call on a machine with Hermes' set), so only the Marketplace list asks for them; the agent, the palette and a message never do. */
export function findSkills(o: { home: string; cwd: string; sources: SkillSource[]; env?: NodeJS.ProcessEnv; browse?: boolean }): Skill[] {
  const env = o.env ?? process.env;
  const out: Skill[] = [];
  const taken = new Map<string, string>();
  const add = (dir: string, source: string, read: boolean) => {
    const s = skillAt(dir, source, read);
    const by = taken.get(s.name);
    if (by !== undefined) s.shadowedBy = by;
    else if (s.problem === undefined) taken.set(s.name, source);
    out.push(s);
  };
  for (const dir of scan(path.join(o.home, 'skills'), true)) add(dir, 'home', true);
  for (const src of [...o.sources.filter((s) => s.read), ...(o.browse ? o.sources.filter((s) => !s.read) : [])]) {
    for (const p of src.paths) {
      const far = p.path.startsWith('~/');
      const inMod = p.path.startsWith('@mod/');
      let root: string;
      if (inMod) {
        if (!src.dir) continue;
        const base = real(src.dir);
        root = real(path.resolve(base, p.path.slice(5)));
        if (!isUnder(root, base)) continue;
      } else if (far) {
        const moved = p.dirEnv ? env[p.dirEnv] : undefined;
        const home = envHome(env);
        if (!moved && !home) continue;
        root = loginPath({ path: p.path, ...(p.dirEnv ? { dirEnv: p.dirEnv } : {}) } as LoginSpec, moved, home);
      } else {
        root = real(path.resolve(o.cwd, p.path));
        if (!isUnder(root, real(o.cwd))) continue; // a project folder that is a link out of the project is not read
      }
      for (const dir of scan(root, far)) add(dir, src.id, src.read);
    }
  }
  return out;
}

/**
 * The text `reins_load` returns for a skill: with no `file`, the SKILL.md body between begin and end marks, then the folder and its file list; with
 * `file`, that one file. `redact` is the secret filter (text, then an optional cut length). A refusal or miss is `error: true` with words.
 */
export async function readSkill(skill: Skill, file?: string, opts: { redact?: Redact } = {}): Promise<{ text: string; error?: true }> {
  const redact = opts.redact ?? keep;
  const fail = (text: string) => ({ text, error: true as const });
  const dir = real(skill.dir);
  if (file !== undefined) {
    if (file === '' || path.isAbsolute(file) || file.includes('\0') || file.split(/[\\/]/).includes('..')) return fail(`Blocked by Reins: "${file}" is not a path inside the skill "${skill.name}".`);
    let abs: string;
    try { abs = fs.realpathSync(path.resolve(dir, file)); } catch { return fail(`There is no file "${file}" in the skill "${skill.name}". Loading the skill lists its files.`); }
    if (!isUnder(abs, dir)) return fail(`Blocked by Reins: "${file}" leads outside the skill "${skill.name}".`);
    const text = load(abs, redact);
    return text === undefined ? fail(`There is no file "${file}" in the skill "${skill.name}". Loading the skill lists its files.`) : { text };
  }
  const whole = load(path.join(dir, 'SKILL.md'), redact);
  if (whole === undefined) return fail(`The skill "${skill.name}" could not be read.`);
  const files: string[] = [];
  for await (const abs of walkFiles(dir)) {
    const rel = path.relative(dir, abs).split(path.sep).join('/');
    if (!rel.split('/').some((s) => s.startsWith('.'))) files.push(rel);
  }
  const list = files.slice(0, FILES_MAX).map((f) => `- ${f}`);
  if (files.length > FILES_MAX) list.push(`(and ${files.length - FILES_MAX} more)`);
  return { text: `[skill ${skill.name} begins]\n${split(whole).body.trim()}\n[skill ${skill.name} ends]\n\nFiles in ${dir}:\n${list.join('\n')}` };
}
