// Skills: a folder with a SKILL.md that Reins finds and lists, and the text the agent reads (`reins_load`). Reins never runs one.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { noLoneSurrogate } from './cards.js';
import { envHome, loginPath } from './login.js';
import { readBoundedSync } from './loop/fileio.js';
import { isUnder, walkFiles } from './loop/paths.js';
import { AGENTS_BYTES, AGENTS_MAX, SKILL_MAX } from './loop/system.js';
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
  /** False: its skills are found and loaded as any other, but their names are not in the system prompt (`namesBlock`), which every chat pays for. */
  listed?: boolean;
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
  /** From a source that is not `listed`. */
  unlisted?: true;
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

/** The room for one more skill after `used` characters of others went in the same message, where `max` is the most one skill gets (`skillLimit`): each gets at least what a project file gets, until all together reach one and a half skills. */
export const skillRoom = (used: number, max = SKILL_MAX): number => Math.max(0, Math.min(Math.max(AGENTS_MAX, max - used), max, Math.floor(max * 1.5) - used));

const LOOK_BYTES = 2 * 1024 * 1024; // the part of a cut file that is looked at for its size and headings
const HEADINGS_MAX = 40;
const HEADING_MAX = 100;
/** The words at the end of a cut text: how much is missing, where it starts, and the headings there with their lines, so the agent can Read the part it needs. */
function cutNote(abs: string, shown: string, redact: Redact): string {
  const got = readBoundedSync(abs, LOOK_BYTES);
  if (typeof got === 'string') return `[cut: the rest is in ${abs}]`;
  const text = got.buf.toString('utf8');
  const lines = text.split('\n');
  const from = shown.split('\n').length;
  const heads: string[] = [];
  let fence = '';
  if (shown && /\.(md|mdx|markdown)$/i.test(abs)) lines.forEach((l, i) => {
    // CommonMark fences: a closing one has nothing after it; an opening backtick one has no backtick after it.
    const [, f, rest = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l.trimEnd()) ?? [];
    if (f) {
      if (!fence) { if (f[0] === '~' || !rest.includes('`')) { fence = f; return; } }
      else { if (!rest && f.startsWith(fence)) fence = ''; return; }
    }
    if (!fence && i + 1 >= from && /^ {0,3}#{1,6}[ \t]+\S/.test(l)) heads.push(`line ${i + 1}: ${noLoneSurrogate(redact(l.trim(), HEADING_MAX))}`);
  });
  const more = got.over ? 'more than' : 'about';
  const n = (x: number) => x.toLocaleString('en-US');
  return [
    `[cut: ${more} ${n(Math.max(1, text.length - shown.length))} more characters, from line ${from} of ${got.over ? 'more than ' : ''}${n(lines.length)}, are in ${abs}. Read that file with offset ${from} before you rely on what is missing.${heads.length ? ' Its headings from there:' : ''}]`,
    ...heads.slice(0, HEADINGS_MAX),
    ...(heads.length > HEADINGS_MAX ? [`(and ${heads.length - HEADINGS_MAX} more)`] : []),
  ].join('\n');
}

/** The file as prompt text, at most `max` characters; a longer one ends with `cutNote`. Undefined when it is not a readable plain file. */
function load(abs: string, redact: Redact, max: number): string | undefined {
  try {
    const bytes = max * 4; // the most UTF-8 spends on them
    const got = readBoundedSync(abs, bytes);
    if (typeof got === 'string') return undefined;
    const raw = got.over ? got.buf.subarray(0, bytes).toString('utf8').replace(/\uFFFD$/, '') : got.buf.toString('utf8');
    if (!got.over) {
      const whole = redact(raw);
      if (whole.length <= max) return whole;
    }
    const shown = noLoneSurrogate(redact(raw, max));
    return `${shown}\n${cutNote(abs, shown, redact)}`;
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

// The skill index (W49 F1). One mechanism: per skills root, the folder list (valid while every folder keeps its modified time) and per SKILL.md its parsed head
// (name, description, triggers, problem), kept by path and valid while the file keeps its modified time and size. Nothing here reads a skill's body: `readSkill` does, for one skill.
type Head = Pick<Skill, 'name' | 'description' | 'userOnly' | 'triggers' | 'problem'>;
const TRUST_MS = 1000;
const HEADS = new Map<string, { mtime: number; size: number; head: Head }>();

function headOf(text: string | undefined, folder: string): Head {
  const { fm, name, description, problem } = readText(text, folder);
  const h: Head = { name, description };
  if (fm['disable-model-invocation'] === true) h.userOnly = true;
  const triggers = triggersOf(fm.triggers);
  if (triggers) h.triggers = triggers;
  if (problem !== undefined) h.problem = problem;
  return h;
}

/** A file changed in the last second is not trusted yet: a coarse clock could hide the next change in the same tick. */
const keepHead = (md: string, st: { mtime: number; size: number } | undefined, head: Head) => {
  if (st && st.mtime < Date.now() - TRUST_MS) HEADS.set(md, { ...st, head }); else HEADS.delete(md);
};
const same = (hit: { mtime: number; size: number } | undefined, st: { mtime: number; size: number } | undefined) => !!hit && !!st && hit.mtime === st.mtime && hit.size === st.size;

/** The head of `<dir>/SKILL.md`. `quick`: the root was looked at within the caller's `ttl`, so the kept head is used with no stat. */
function headAt(dir: string, quick: boolean): Head {
  const md = path.join(dir, 'SKILL.md');
  const hit = HEADS.get(md);
  if (hit && quick) return hit.head;
  let st: { mtime: number; size: number } | undefined;
  try { const s = fs.statSync(md); st = { mtime: s.mtimeMs, size: s.size }; } catch { st = undefined; }
  if (hit && same(hit, st)) return hit.head;
  const head = headOf(load(md, keep, AGENTS_MAX), path.basename(dir));
  keepHead(md, st, head);
  return head;
}

/** The same head with async fs, for the index built off the request path. */
async function warmHead(dir: string): Promise<void> {
  const md = path.join(dir, 'SKILL.md');
  let st: { mtime: number; size: number } | undefined;
  try { const s = await fsp.stat(md); st = { mtime: s.mtimeMs, size: s.size }; } catch { st = undefined; }
  if (same(HEADS.get(md), st)) return;
  let text: string | undefined;
  try {
    const fh = await fsp.open(md, 'r');
    try {
      const s = await fh.stat();
      if (s.isFile()) {
        const buf = Buffer.alloc(Math.min(s.size, AGENTS_BYTES));
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        text = buf.subarray(0, bytesRead).toString('utf8');
        if (s.size > AGENTS_BYTES) text = text.replace(/ÃƒÂ¯Ã‚Â¿Ã‚Â½$/, '');
        if (text.length > AGENTS_MAX) text = text.slice(0, AGENTS_MAX);
      }
    } finally { await fh.close(); }
  } catch { text = undefined; }
  keepHead(md, st, headOf(text, path.basename(dir)));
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
function scan(root: string, links: boolean, ttl: number): { out: Found[]; quick: boolean } {
  const key = `${links}|${root}`;
  const hit = ROOTS.get(key);
  if (hit && Date.now() - hit.at < ttl) return { out: hit.out, quick: true };
  if (hit && [...hit.seen].every(([d, m]) => mtimeOf(d) === m)) { hit.at = Date.now(); return { out: hit.out, quick: false }; }
  const seen = new Map<string, number>([[root, mtimeOf(root)]]);
  const out: Found[] = [];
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
      if (isFile(path.join(p, 'SKILL.md'))) out.push(found(p, isFile(path.join(p, PLAYBOOK))));
      else if (level < DEPTH) go(p, level + 1);
    }
  };
  go(root, 1);
  keepRoot(key, seen, out);
  return { out, quick: false };
}

/** A skill folder the scan found; `playbook`: the folder holds `playbook.reins.md`. */
interface Found { dir: string; playbook?: string }
const PLAYBOOK = 'playbook.reins.md';
const found = (dir: string, hasPlaybook: boolean): Found => (hasPlaybook ? { dir, playbook: path.join(dir, PLAYBOOK) } : { dir });
/** The folder lists, valid while every folder they looked at keeps its modified time (a skill added or removed changes its parent's); `at`: when they were last checked. */
const ROOTS = new Map<string, { at: number; seen: Map<string, number>; out: Found[] }>();
const mtimeOf = (d: string): number => { try { return fs.statSync(d).mtimeMs; } catch { return -1; } };
/** Counts `forgetSkills` calls: a scan that began before one is kept, but the next lookup checks it. */
let forgot = 0;
const keepRoot = (key: string, seen: Map<string, number>, out: Found[], began = forgot) => {
  if ([...seen.values()].every((m) => m < Date.now() - TRUST_MS)) ROOTS.set(key, { at: began === forgot ? Date.now() : -Infinity, seen, out });
  else ROOTS.delete(key);
};

/** The same scan with async fs. */
async function warmScan(root: string, links: boolean): Promise<Found[]> {
  const mtime = async (d: string) => { try { return (await fsp.stat(d)).mtimeMs; } catch { return -1; } };
  const file = async (f: string) => { try { return (await fsp.lstat(f)).isFile(); } catch { return false; } };
  const began = forgot;
  const key = `${links}|${root}`;
  const hit = ROOTS.get(key);
  if (hit && (await Promise.all([...hit.seen].map(async ([d, m]) => (await mtime(d)) === m))).every(Boolean)) { keepRoot(key, hit.seen, hit.out, began); return hit.out; }   // nothing moved: no new scan
  const seen = new Map<string, number>([[root, await mtime(root)]]);
  const out: Found[] = [];
  const go = async (dir: string, level: number): Promise<void> => {
    let names: string[];
    try { names = (await fsp.readdir(dir)).sort(); } catch { return; }
    for (const n of names) {
      if (n.startsWith('.')) continue;
      const p = path.join(dir, n);
      try {
        if (!(level === 1 && links ? await fsp.stat(p) : await fsp.lstat(p)).isDirectory()) continue;
      } catch { continue; }
      seen.set(p, await mtime(p));
      if (await file(path.join(p, 'SKILL.md'))) out.push(found(p, await file(path.join(p, PLAYBOOK))));
      else if (level < DEPTH) await go(p, level + 1);
    }
  };
  await go(root, 1);
  keepRoot(key, seen, out, began);
  return out;
}

/** What a skills lookup is asked: `ttl` (ms): a root looked at within it is not looked at again (the server asks 1000; the default 0 checks every call). */
export interface SkillsAsk { home: string; cwd: string; sources: SkillSource[]; env?: NodeJS.ProcessEnv; browse?: boolean; ttl?: number }

/** The skills roots of a lookup, in order: `<home>/skills` first, then the sources the agent reads (project folders), then the Browse sources when `browse`. */
function rootsOf(o: SkillsAsk): Array<{ root: string; links: boolean; source: string; read: boolean; unlisted?: true }> {
  const env = o.env ?? process.env;
  const roots: ReturnType<typeof rootsOf> = [{ root: path.join(o.home, 'skills'), links: true, source: 'home', read: true }];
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
      roots.push({ root, links: far, source: src.id, read: src.read, ...(src.listed === false ? { unlisted: true } : {}) });
    }
  }
  return roots;
}

/**
 * Every skill: `<home>/skills` first, then the sources the agent reads (project folders), then the Browse sources, each in order.
 * A name already taken makes the later one `shadowedBy` the first; it stays in the list. Answers from the index (folder lists and SKILL.md heads kept, see above); never throws.
 */
/** `browse`: also scan the sources the agent does not read (other apps' folders, shown on Browse). They can hold hundreds of skills
 * (about 160 ms a call on a machine with Hermes' set), so only the Marketplace list asks for them; the agent, the palette and a message never do. */
export function findSkills(o: SkillsAsk): Skill[] {
  const out: Skill[] = [];
  const taken = new Map<string, string>();
  for (const r of rootsOf(o)) {
    const { out: list, quick } = scan(r.root, r.links, o.ttl ?? 0);
    for (const f of list) {
      const s: Skill = { ...headAt(f.dir, quick), dir: f.dir, source: r.source, read: r.read, ...(r.unlisted ? { unlisted: true } : {}) };
      if (f.playbook) s.playbook = f.playbook;
      const by = taken.get(s.name);
      if (by !== undefined) s.shadowedBy = by;
      else if (s.problem === undefined) taken.set(s.name, r.source);
      out.push(s);
    }
  }
  return out;
}

const WARMING = new Map<string, Promise<void>>();
/** Builds the index of a lookup's roots with async fs, off the request path. A root already being built is waited for, not built twice. Never rejects. */
export async function warmSkills(o: SkillsAsk): Promise<void> {
  await Promise.all(rootsOf(o).map(({ root, links }) => {
    const key = `${links}|${root}`;
    let p = WARMING.get(key);
    if (!p) {
      p = (async () => {
        const list = await warmScan(root, links);
        for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map((f) => warmHead(f.dir)));
      })().catch(() => undefined).finally(() => WARMING.delete(key));
      WARMING.set(key, p);
    }
    return p;
  }));
}

/** The skills this process wrote changed: the next lookup looks at the disk, whatever `ttl` says. */
export const forgetSkills = (): void => { forgot++; for (const r of ROOTS.values()) r.at = -Infinity; };

/**
 * The text `reins_load` returns for a skill: with no `file`, the SKILL.md body between begin and end marks, then the folder and its file list; with
 * `file`, that one file. `max`: the most characters of it (SKILL_MAX). `redact` is the secret filter (text, then an optional cut length). A refusal or miss is `error: true` with words.
 */
export async function readSkill(skill: Skill, file?: string, opts: { redact?: Redact; max?: number } = {}): Promise<{ text: string; error?: true }> {
  const redact = opts.redact ?? keep;
  const max = opts.max ?? SKILL_MAX;
  const fail = (text: string) => ({ text, error: true as const });
  const dir = real(skill.dir);
  if (file !== undefined) {
    if (file === '' || path.isAbsolute(file) || file.includes('\0') || file.split(/[\\/]/).includes('..')) return fail(`Blocked by Reins: "${file}" is not a path inside the skill "${skill.name}".`);
    let abs: string;
    try { abs = fs.realpathSync(path.resolve(dir, file)); } catch { return fail(`There is no file "${file}" in the skill "${skill.name}". Loading the skill lists its files.`); }
    if (!isUnder(abs, dir)) return fail(`Blocked by Reins: "${file}" leads outside the skill "${skill.name}".`);
    const text = load(abs, redact, max);
    return text === undefined ? fail(`There is no file "${file}" in the skill "${skill.name}". Loading the skill lists its files.`) : { text };
  }
  const whole = load(path.join(dir, 'SKILL.md'), redact, max);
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
