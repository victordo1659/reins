// The pure checks and words of the agent's tools (the loader, reins_parallel, reins_run_playbook, reins_skill, reins_memory). The calls live in `session.ts`.
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { parseWorkflow, type AgentToolSpec } from '@reins/core';
import { SOURCES } from './finder.js';
import { filesOverlap, globWords } from './job-files.js';
import { liveRows } from './live-rows.js';
import { loadWorkflowText } from './run-cli.js';
import { KEY_IN_WORKFLOW } from './secrets.js';
import type { Skill } from './skills.js';

export const TEMPLATE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The refusal words of the agent's tools: the agent reads them and falls back to doing the job in the chat. */
const no = (s: string) => `Not started: ${s}`;
export const overlapWords = (a: string, b: string, x: string, y: string) => no(`"${a}" and "${b}" would change the same files (${x} and ${y}). Do the job in this chat, or split it so no two tasks share files.`);
export interface TaskLimits { min: number; max: number; filesOptional: boolean }
export const PARALLEL_LIMITS: TaskLimits = { min: 3, max: 8, filesOptional: false };
export const HELPERS_LIMITS: TaskLimits = { min: 2, max: 6, filesOptional: true };
export const countWords = (n: number, l: TaskLimits = PARALLEL_LIMITS) => no(`${l === HELPERS_LIMITS ? 'helpers take' : 'parallel takes'} ${l.min} to ${l.max} tasks, this has ${n}. Do the job in this chat.`);
export const noFilesWords = (name: string) => no(`"${name}" lists no folders. Name the folders each task changes, like lib/**.`);
export const manyStarsWords = (e: string) => no(`"${e}" has more than two **. Name the folders, like lib/**.`);
export const unknownFieldWords = (f: string, fields: string[]) => no(`"${f}" is not a task field. Use ${fields.slice(0, -1).join(', ')} and ${fields.at(-1)}.`);
const WHY_MAX = 120;
export const outsideWords = (e: string) => no(`"${e}" is not inside this project. Name the folders each task changes, like lib/**.`);
export const taskWords = no('each task needs a name, a prompt and a files list.');
export const NOT_GIT_WORDS = no('this folder is not a git project. Do the job in this chat.');
export const NO_COMMIT_WORDS = no('this git project has no saved version yet. Do the job in this chat.');
export const DIRTY_WORDS = no('this project has changes that are not saved in git, and the copies would leave them out. Do the job in this chat, or ask the user to save their changes in git first.');
export const BUSY_CHAT_WORDS = 'Not now: this chat is running a playbook. Do the job in this chat.';
export const NOT_APPROVED_WORDS = no('the user did not approve this tool. Do the job in this chat.');
const money = (n: number) => `$${+n.toFixed(2)}`;
export const capWords = (left: number, need: number) => no(`this chat's spending limit has ${money(left)} left, and this needs up to ${money(need)}. Do the job in this chat.`);
export const SPEND_UNKNOWN_WORDS = no('this chat\'s spending so far is not known, so Reins cannot keep it under its limit. Do the job in this chat.');
export const unknownPlaybookWords = (name: string) => `There is no playbook "${name}". Find one with reins_find, kind playbook.`;
export const NEEDS_CHECK_WORDS = 'This playbook needs a test command, and none was found here.';
export const notSavedWords = (why: string) => `Not saved: ${why}${why.endsWith('.') ? '' : '.'}`;

/** What a playbook may keep next to it: files, bytes per file, bytes in all. */
export const FILES_MAX = 30;
export const FILE_BYTES = 200_000;
export const FILES_BYTES = 1_000_000;

const closed = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

/**
 * The Reins agent tools with their input schemas and the plain words of their approval card: the one source for the loop's request and the feed.
 * A chat is sent only `FIXED_TOOLS` (the loader, the memory tool and the sub-agent tool); the rest are found with `reins_find` and called with `reins_call`.
 * The loader's descriptions are static: no count and no name that changes with what is installed (the counts line says that, once, at open).
 */
export const AGENT_TOOL_SPECS: AgentToolSpec[] = [
  {
    name: 'reins_parallel',
    words: 'Start these tasks in parallel, each in its own copy of the project: {tasks}.',
    description: 'Run 3 to 8 big, separate pieces of the job at the same time, each in its own copy of the project. Use it only when the pieces touch different folders and none needs another\'s result. Call it before you change any file. Do not ask the user in the chat first; Reins asks when it needs to. If it says no, do the job in this chat.',
    schema: closed({
      tasks: {
        type: 'array',
        items: closed({
          name: { type: 'string', description: 'A short name for this piece.' },
          prompt: { type: 'string', description: 'What to do in this piece, in full.' },
          files: { type: 'array', items: { type: 'string' }, description: 'The folders this piece changes, like lib/**.' },
        }, ['name', 'prompt', 'files']),
      },
    }, ['tasks']),
  },
  {
    name: 'reins_helpers',
    words: 'Give these parts to helpers: {tasks}.',
    description: 'Hand 2 to 6 separate parts of this job to helpers that run at once in this folder; their short answers come back here. Use it for parts that need nothing from each other and take many tool calls, for a wide search, and whenever the user asks for subagents or parallel work. `files` is all a helper may write; without it a helper only reads and runs no commands. Shared files (build files, module lists) are yours: change them after.',
    schema: closed({
      tasks: {
        type: 'array',
        items: closed({
          name: { type: 'string', description: 'A short name for this part.' },
          prompt: { type: 'string', description: 'What to do in this part, in full: the helper sees nothing else of this chat.' },
          files: { type: 'array', items: { type: 'string' }, description: 'The files or folders this helper may write, like src/cmd/sort.rs or lib/**. Leave out for a helper that only reads.' },
          skills: { type: 'array', items: { type: 'string' }, description: 'Skills whose text this helper gets, like test-driven-development. It cannot load one itself.' },
        }, ['name', 'prompt']),
      },
      background: { type: 'boolean', description: 'Return at once; their answers come as a message when all end.' },
    }, ['tasks']),
  },
  {
    name: 'reins_run_playbook',
    words: 'Run the playbook {name}.',
    description: 'Run a playbook by its id, as reins_load shows it. It starts when you end your turn.',
    schema: closed({ name: { type: 'string', description: 'The playbook id.' }, task: { type: 'string', description: 'What the playbook should work on.' } }, ['name']),
  },
  {
    name: 'reins_skill',
    words: 'Save to the skill {name} ({action}).',
    description: 'Save know-how as a skill for later chats. create: a new skill (text is the SKILL.md body). patch: fix a skill (old_text is a unique part, text replaces it). file: add a file under references/, templates/, scripts/ or assets/. playbook: a large job as a skill Reins can run (text is a numbered list, a block per item; files the scripts). Save only what lasts. Patch a skill that was wrong. No secrets.',
    schema: closed({
      action: { type: 'string', enum: ['create', 'patch', 'file', 'playbook'] },
      name: { type: 'string', description: 'Skill name, lower case with dashes.' },
      description: { type: 'string', description: 'One line: what the skill is for.' },
      text: { type: 'string', description: 'The new text.' },
      old_text: { type: 'string', description: 'patch: a unique part of the file.' },
      file: { type: 'string', description: 'The file in the skill folder.' },
      files: { type: 'object', additionalProperties: { type: 'string' }, description: 'playbook: path to text, under references/, templates/, scripts/ or assets/.' },
    }, ['action', 'name']),
  },
  {
    name: 'reins_memory',
    readOnly: true,
    words: 'Change the memory files.',
    description: 'Save to your memory files, which are in your instructions in every later chat. Only short always-on rules and preferences; facts, decisions and history go to the memory store tool when the chat has one, never both. user: who the user is and how they want you to work, in every project. project: this one. add needs text; replace needs old_text (a unique part of one entry) and text; remove needs old_text. One call per turn.',
    schema: closed({
      ops: {
        type: 'array',
        items: closed({
          op: { type: 'string', enum: ['add', 'replace', 'remove'] },
          target: { type: 'string', enum: ['user', 'project'] },
          text: { type: 'string' },
          old_text: { type: 'string' },
        }, ['op', 'target']),
      },
    }, ['ops']),
  },
  {
    name: 'reins_find',
    readOnly: true,
    words: 'Look for: {query}.',
    description: 'Search what is installed here and not loaded yet: skills, playbooks, MCP tools, Reins tools and blocks. Give a few words about the job, and a kind if you know it. Returns the best matches, one line each, with their ids. Load one with reins_load.',
    // The kind list is the loader's table (`SOURCES`), read when the schema is first used: `finder.ts` imports this file, so a plain value here would run before the table exists.
    schema: closed({
      query: { type: 'string', description: 'A few words about the job.' },
      get kind() { return { type: 'string', enum: SOURCES.map((r) => r.kind), description: 'Only this kind of item.' }; },
    }, ['query']),
  },
  {
    name: 'reins_load',
    readOnly: true,
    words: 'Load {id}.',
    description: 'Load one item that reins_find showed, by its id: a skill gives its instructions, a playbook its steps, a tool its description and input schema. file: one file of a skill, by the path the skill lists. A loaded tool is then called with reins_call.',
    schema: closed({ id: { type: 'string', description: 'The id from reins_find, like skill:name.' }, file: { type: 'string', description: 'One file of a skill, by the path the skill lists.' } }, ['id']),
  },
  {
    name: 'reins_call',
    words: 'Use {id}.',
    description: 'Call a tool or run a playbook that you loaded with reins_load, by its id, with the input its schema asks for. Load it first.',
    schema: closed({ id: { type: 'string', description: 'The id you loaded.' }, input: { type: 'object', additionalProperties: true, description: 'The input for it.' } }, ['id']),
  },
];

/** The tools a chat is sent in its tool list, whatever is installed (the loader, the memory tool and the sub-agent tool); every other spec is loadable. */
export const FIXED_TOOLS: ReadonlySet<string> = new Set(['reins_memory', 'reins_skill', 'reins_helpers', 'reins_find', 'reins_load', 'reins_call']);

export interface AgentTask { name: string; prompt: string; files: string[]; role?: string; model?: string; why?: string; skills?: string[] }

/**
 * W34 roles (spec D8): with a role map set, `reins_helpers` and `reins_parallel` take `role`, `model` and `why` on each task and say which roles have a model;
 * `reins_skill` asks for `role:` on each step of a playbook. `line` is `rolesLine`; empty = nothing is offered and the specs are the same objects as before.
 */
export function roleSpecs(specs: AgentToolSpec[], ids: string[], line: string): AgentToolSpec[] {
  if (!line) return specs;
  const fields = {
    role: { type: 'string', enum: ids, description: 'The kind of work.' },
    model: { type: 'string', description: 'A model, only when no role fits. Give why.' },
    why: { type: 'string', description: 'A few words: why this role or model, when it is not the usual one.' },
  };
  return specs.map((t) => {
    if (t.name === 'reins_skill') return { ...t, description: `${t.description} Give each playbook step a \`role:\` (${ids.join(', ')}) by the kind of work, never a raw model, and \`why:\` when you pick against the usual role.` };
    if (t.name !== 'reins_helpers' && t.name !== 'reins_parallel') return t;
    const props = t.schema.properties as { tasks: { items: { properties: Record<string, unknown> } } };
    const items = { ...props.tasks.items, properties: { ...props.tasks.items.properties, ...fields } };
    return { ...t, description: `${t.description} ${line}`, schema: { ...t.schema, properties: { ...props, tasks: { ...props.tasks, items } } } };
  });
}

const MAX_STARS = 2;
const wild = /[*?]/;
const winPath = (s: string) => /^[a-zA-Z]:/.test(s);

/** A task's file entry as globs: a bare entry counts as itself and as `<entry>/**`. */
export const forms = (f: string) => (wild.test(f) ? [f] : [f, `${f}/**`]);

/** A repo-relative path with `/`, or undefined when `p` is not inside `repo`. */
function under(repo: string, p: string): string | undefined {
  const lib = winPath(repo) || winPath(p) ? path.win32 : path.posix;
  const rel = lib.relative(repo, p);
  return rel === '' || rel.startsWith('..') || lib.isAbsolute(rel) ? undefined : rel.replace(/\\/g, '/');
}

/**
 * The agent's tasks, checked in the order of the spec: count, fields, files per task (absolute to relative, subfolder prefix, glob words,
 * at most two `**`), then every pair for overlap. A bare entry counts as itself and as `<entry>/**`. Returns the tasks with checked files and prompts,
 * or the words that refuse the call.
 */
export function checkTasks(raw: unknown, at: { repo: string; cwd: string }, limits: TaskLimits = PARALLEL_LIMITS, roles?: string[]): { tasks: AgentTask[] } | { refused: string } {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length < limits.min || list.length > limits.max) return { refused: countWords(list.length, limits) };
  const fields = ['name', 'prompt', 'files', ...(roles ? ['role', 'model', 'why'] : []), ...(limits === HELPERS_LIMITS ? ['skills'] : [])];
  for (const t of list) {
    const extra = t && typeof t === 'object' ? Object.keys(t).find((k) => !fields.includes(k)) : undefined;
    if (extra !== undefined) return { refused: unknownFieldWords(extra, fields) };
  }
  const sub = under(at.repo, at.cwd);
  const tasks: AgentTask[] = [];
  for (const t of list as Array<{ name?: unknown; prompt?: unknown; files?: unknown; role?: unknown; model?: unknown; why?: unknown; skills?: unknown }>) {
    if (typeof t?.name !== 'string' || !t.name.trim() || typeof t.prompt !== 'string' || !t.prompt.trim()) return { refused: taskWords };
    if (t.role !== undefined && (typeof t.role !== 'string' || !roles!.includes(t.role))) return { refused: no(`"${t.name}" has a role that is not one of: ${roles!.join(', ')}.`) };
    if (t.model !== undefined && (typeof t.model !== 'string' || !t.model.trim())) return { refused: no(`"${t.name}" has a model that is not a name.`) };
    if (t.why !== undefined && (typeof t.why !== 'string' || /[\r\n]/.test(t.why) || t.why.length > WHY_MAX)) return { refused: no(`"${t.name}" has a why that is not one line of at most ${WHY_MAX} characters.`) };
    if (t.skills !== undefined && (!Array.isArray(t.skills) || !t.skills.every((s) => typeof s === 'string' && s.trim()))) return { refused: no(`"${t.name}" has skills that are not a list of names.`) };
    const skills = [...new Set((t.skills as string[] | undefined)?.map((s) => s.trim().replace(/^skill:/, '')))];
    const none = limits.filesOptional && t.files === undefined;
    if (!none && (!Array.isArray(t.files) || !t.files.length || !t.files.every((f) => typeof f === 'string'))) return { refused: noFilesWords(t.name) };
    const files: string[] = [];
    for (const e of none ? [] : (t.files as string[])) {
      const abs = path.isAbsolute(e) || path.win32.isAbsolute(e);
      let f = e;
      if (abs) {
        const rel = under(at.repo, e);
        if (rel === undefined) return { refused: outsideWords(e) };
        f = rel;
      }
      f = f.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
      if (!abs && sub) f = `${sub}/${f}`;
      const why = globWords(f);
      if (why !== undefined) return { refused: why };
      if ((f.match(/\*\*/g) ?? []).length > MAX_STARS) return { refused: manyStarsWords(f) };
      files.push(f);
    }
    tasks.push({ name: t.name, prompt: sub ? `Work in the folder ${sub}.\n${t.prompt}` : t.prompt, files, ...(t.role ? { role: t.role } : {}), ...(t.model ? { model: t.model.trim() } : {}), ...(t.why?.trim() ? { why: t.why.trim() } : {}), ...(skills.length ? { skills } : {}) });
  }
  const checked = tasks.map((t) => t.files.flatMap(forms));
  for (let i = 0; i < tasks.length; i++) {
    for (let j = i + 1; j < tasks.length; j++) {
      if (!filesOverlap(checked[i]!, checked[j]!)) continue;
      const x = tasks[i]!.files.find((f) => filesOverlap(forms(f), checked[j]!))!;
      const y = tasks[j]!.files.find((f) => filesOverlap(forms(f), forms(x)))!;
      return { refused: overlapWords(tasks[i]!.name, tasks[j]!.name, x, y) };
    }
  }
  return { tasks };
}

/** What a helper is told: its own part, the files it may write, and that it is one of `n`. Nothing of the chat's request, so it cannot take the whole job for its own. */
export function helperPrompt(t: AgentTask, i: number, n: number): string {
  const files = t.files.length ? `You may write only these files: ${t.files.join(', ')}. ` : 'You only read: you cannot write files or run commands. ';
  return `You are helper ${i + 1} of ${n}. The others do the other parts at the same time; do only your part below, not theirs, and do not start helpers of your own. ${files}When done, reply in a few lines: what you did, the key results (what you wrote or found), and anything the lead must know.\n\nYour part (${t.name}):\n${t.prompt}`;
}

const CONTEXT_CHARS = 4000;

/** The chat's user messages (not Reins' own), oldest first, redacted, the newest 4,000 characters: the whole job, not only the last word. */
export function contextOf(rows: Array<{ seq?: number; type: string; data: unknown }>, redact: (s: string) => string): string {
  const texts: string[] = [];
  for (const r of liveRows(rows)) {
    const d = r.data as { role?: unknown; text?: unknown; by?: unknown } | null;
    if (r.type === 'message' && d?.role === 'user' && d.by !== 'reins' && typeof d.text === 'string') texts.push(redact(d.text));
  }
  return texts.join('\n\n').slice(-CONTEXT_CHARS);
}

/** The cost words after a card or an answer: the run's cap (none unless the chat has one) and what the chat has spent. */
export function costLine(capUsd: number | undefined, spent: number | undefined): string {
  return `${capUsd === undefined ? ' This run has no limit.' : ` Up to ${money(capUsd)} in all.`}${spent === undefined ? '' : ` This chat has spent ${money(spent)} so far.`}`;
}

/** A template or a saved playbook as the lookups see it; `usd` is its own budget. */
export interface Playbook { id: string; label?: string; purpose?: string; broken?: string; needs?: 'check'; usd?: number; steps?: string | undefined; triggers?: string[]; skills?: string[]; files?: string[]; /** A skill folder's `playbook.reins.md`: the know-how is the skill's text, not `steps`. */ skill?: true; /** It stops for the user's OK, which only a run enforces. */ gated?: true; /** The run file has other steps than the know-how. */ differs?: true }

const SKILL_PLAYBOOK = 'playbook.reins.md';
/** The folder of a playbook's files: `<name>.files` next to `<name>.reins.md` (the workflow list reads only `*.reins.md`, so the folder never shows as a playbook); a skill folder's `playbook.reins.md` is its own folder. */
export const filesDirOf = (playbookPath: string) => path.basename(playbookPath) === SKILL_PLAYBOOK ? path.dirname(playbookPath) : playbookPath.replace(/\.reins\.md$/, '.files');

/** The absolute paths of a playbook's saved files (none for an old single-file playbook). Links are skipped. */
export const savedFiles = (playbookPath: string): string[] => filesIn(filesDirOf(playbookPath), path.basename(playbookPath) === SKILL_PLAYBOOK);

/**
 * Copies a playbook's `.files` folder to `dest` (cleared first) and returns the copied paths. The shell refuses any command that names a `.reins` path,
 * so the agent runs the copy, and the saved original stays closed: nothing the agent writes there can change the playbook.
 */
export function copyFilesTo(playbookPath: string, dest: string): string[] {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(filesDirOf(playbookPath), dest, { recursive: true });
  return filesIn(dest, path.basename(playbookPath) === SKILL_PLAYBOOK);
}

/** `skill`: the root is a skill folder, so its top-level SKILL.md and playbook.reins.md are not the job's files (copying them is harmless). */
function filesIn(root: string, skill = false): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let ents: fs.Dirent[];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (skill && d === root && (e.name === 'SKILL.md' || e.name === SKILL_PLAYBOOK)) continue;
      if (e.isDirectory()) walk(p); else if (e.isFile() && out.length < FILES_MAX) out.push(p);
    }
  };
  walk(root);
  return out;
}

/** The lines that tell the agent where a playbook's files are, so it runs them instead of writing the code again. */
export const filesNote = (files: string[] | undefined): string =>
  files?.length ? `\n\nSaved files of this playbook (the code from the first run, copied for this chat: run the entry script at these paths directly, do not rewrite it):\n${files.map((f) => `- ${f}`).join('\n')}` : '';

/** The files of a save, checked: relative names that stay in the folder, no secret, within the caps. Returns the files to write, or the refusal. */
export function filesCheck(files: unknown, redactor: { has(s: string): boolean }): { refused: string } | { files: Array<[string, string]> } {
  if (files === undefined) return { files: [] };
  if (typeof files !== 'object' || files === null || Array.isArray(files)) return { refused: notSavedWords('files must map a relative path to the text of the file') };
  const all = Object.entries(files);
  if (all.length > FILES_MAX) return { refused: notSavedWords(`at most ${FILES_MAX} files`) };
  let total = 0;
  for (const [rel, text] of all) {
    if (typeof text !== 'string') return { refused: notSavedWords(`the file ${rel} is not text`) };
    if (!rel || rel.includes('\0') || rel.includes('\\') || rel.includes(':') || rel.startsWith('/') || path.posix.normalize(rel) !== rel || rel.split('/').some((s) => s === '..' || s === '.' || !s)) {
      return { refused: notSavedWords(`the file name ${JSON.stringify(rel.slice(0, 80))} must be a relative path inside the folder, with no .. and no colon`) };
    }
    const bytes = Buffer.byteLength(text);
    total += bytes;
    if (bytes > FILE_BYTES) return { refused: notSavedWords(`the file ${rel} is over ${FILE_BYTES / 1000} KB`) };
    if (redactor.has(rel) || redactor.has(text)) return { refused: KEY_IN_WORKFLOW };
  }
  if (total > FILES_BYTES) return { refused: notSavedWords(`the files are over ${FILES_BYTES / 1000} KB in all`) };
  return { files: all };
}

/** A saved playbook's prompt text, so the agent can follow it in the chat like a skill (W15 benchmark: a playbook that only runs as a separate run was never used for a small job). */
export const STEPS_MAX = 8000;
export const stepsIn = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/).filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, ''));
  const body = lines.join('\n').trim();
  if (!body) return undefined;   // skill-save relies on this: the rules alone are no steps
  const always = parseWorkflow(text).workflow?.always ?? [];
  const s = always.length ? `Rules for every step:\n${always.map((r) => `- ${r}`).join('\n')}\n\n${body}` : body;
  return s.length > STEPS_MAX ? `${s.slice(0, STEPS_MAX)} (cut)` : s;
};
/** Whether a playbook has a gate block: a stop for the user's OK. */
export const hasGate = (text: string): boolean => /^#{2,6} gate\b/m.test(text);
/** The skill names of a playbook's `skills:` lines, each once, in order (the lines the run reads, core/src/nodes/turn.ts). */
export const skillsIn = (text: string): string[] => {
  const out: string[] = [];
  for (const m of text.matchAll(/^skills:[ \t]*(.+)$/gm)) for (const n of m[1]!.split(',').map((s) => s.trim()).filter(Boolean)) if (!out.includes(n)) out.push(n);
  return out;
};

const fits = (p: Playbook, left: number | undefined) => left === undefined || p.usd === undefined || p.usd <= left;

/** The entry named `name` (templates first), or the words that refuse it. `chatLeft` is undefined when the chat has no cap. */
export function playbookLookup(name: string, o: { templates: Playbook[]; workflows: Playbook[]; chatLeft: number | undefined; hasCheck: boolean }): { entry: Playbook } | { refused: string } {
  const entry = [...o.templates, ...o.workflows].find((p) => p.id === name);
  if (!entry) return { refused: unknownPlaybookWords(name) };
  if (entry.broken) return { refused: entry.broken };
  if (entry.needs === 'check' && !o.hasCheck) return { refused: NEEDS_CHECK_WORDS };
  if (!fits(entry, o.chatLeft)) return { refused: capWords(o.chatLeft!, entry.usd!) };
  return { entry };
}

/** The skills the agent can load: read by the agent, with no problem, not hidden by a same-named one. */
export const usableSkills = (all: Skill[]): Skill[] => all.filter((s) => s.read && !s.problem && !s.shadowedBy);

const JUDGE = '>\n> You did not make this work. Judge only what you open and see yourself, not what anyone says about it. Change nothing. For each point write PASS or FAIL with what you see. If you could not open something, that point is FAIL. End with one line: VERDICT: PASS only when every point passes, else VERDICT: FAIL.';
const JUDGED = '> Read the verdict of the judge above. On VERDICT: PASS change nothing and end your reply with REINS: done. Else fix every point that failed, then end your reply with the line REINS: again in place of REINS: done: a new judge looks at it. Never overrule the judge.';

const WORKER = '>\n> You are a subagent: you see nothing of the chat, and the next steps see only your answer and the files. End with a short report: what you made, the paths, what is left. Commands here have no background: start one that takes over 10 minutes as its own process with its output in a log file, then wait for it with commands of under 10 minutes. Do not end while it runs.';
const roleOf = (text: string) => /\brole: ([a-z0-9-]{1,30})\b/.exec(text)?.[1];
/** Who does a step: a role other than the chat's own (orchestrator) means a subagent, since a role picks a model only there. */
const workerOf = (text: string): string | undefined => /\bby: (judge|subagent)\b/.exec(text)?.[1] ?? ((roleOf(text) ?? 'orchestrator') !== 'orchestrator' ? 'role' : undefined);
/** The role and the skills of a subagent step. A subagent cannot load a skill, so the ones its text names are sent with it. */
const workerAttrs = (text: string): string => {
  const role = roleOf(text), skills = [...new Set([...text.matchAll(/\bskill:([a-z0-9][a-z0-9-]*)/g)].map((m) => m[1]!))];
  return `${role ? `role: ${role}\n` : ''}${skills.length ? `skills: ${skills.join(', ')}\n` : ''}`;
};

/** What a step of a saved playbook can be besides a plain step. Said when the agent loads a block, and when it saves a playbook of plain steps only. */
export const STEP_KINDS = [
  'Steps in the numbered list of a playbook can be more than a plain step. Write it inside the step:',
  '- `by: judge`: a fresh subagent that did not make the work checks it and cannot edit; the role of the step before fixes what it refuses, then a new judge looks. PASS goes on at once; after 2 rounds the run goes on with the work as it is and the report says what is still open (`max: 2`, `at-max: go on` in playbook.reins.md; `at-max: ask` stops for the user, for work that must not go out unpassed). Never raise max to get past a judge: a third rewrite rarely helps, drop that item. Ask for the 3 to 5 points that matter, not a dozen, and one judge for the finished work, not one per draft. Add `role: review` for that role\'s model. For looks, writing, a review. Name in the step the files to open, the example to compare with and the points to judge: the judge sees nothing else of the chat.',
  '- `role: build` (or plan, review, easy): a fresh subagent does the step on the model the user set for that role, and hands back a short report. Use it for all heavy work, so it does not fill the chat. It sees only its step and the rules above the list: name the files to read and write, and write skill:<name> for a skill it needs.',
  '- no role, or `role: orchestrator`: the step runs in the chat, on the chat\'s model. For picking the next item, talking to the user, and starting and waiting for a job of hours.',
  '- check: `command`: Reins runs the command after the step and sends the step again while it fails, 3 times at most. For all a script can measure. The command runs as written, so no <name> in it.',
  '- a step that starts "Wait for the user\'s OK": the run stops until the user approves. Put it before the slow or costly step.',
  '- a last step "Repeat from step N until ...": a loop.',
  'For branches at the same time (fork), a condition (if) or a model switch (model), change playbook.reins.md of the saved playbook by hand.',
].join('\n');

/** The note after a save: the blocks that were made, and what else there is when all of them are plain. */
export function blocksNote(file: string): string {
  const kinds = [...file.matchAll(/^#{2,6} (?!phase\b)([a-z][a-z-]*)\b/gm)].map((m) => m[1]!);
  const plain = [...file.matchAll(/^#{2,6} phase\b/gm)].length;
  if (plain + kinds.length < 3) return '';
  const count = [...new Set(kinds)].map((k) => `${kinds.filter((x) => x === k).length} ${k}`);
  const inChat = [...file.matchAll(/^#{2,6} phase (.+)$/gm)].map((m) => m[1]!);
  const where = inChat.length ? `\nThese steps run in the chat, on its model, and fill its context: ${inChat.join('; ')}. Give the ones with heavy work a \`role:\`.` : '';
  return `\nBlocks: ${[`${plain} phase`, ...count].join(', ')}.${where}${/^#{2,6} (?:subagent|run)\b/m.test(file) ? '' : `\nNothing in it checks the work but the one who made it. If a step can be judged or measured, patch SKILL.md now.\n${STEP_KINDS}`}`;
}

/**
 * The file the agent's save writes. Agents write skills as plain Markdown, not the playbook syntax (the W15 benchmark: three tries, three refusals),
 * so Reins makes the blocks from a numbered list: each item is a phase, the text above the list goes to every step (`always`), and a last item
 * "Repeat from step N until ..." puts the steps from N on in a repeat block. A step that starts "Wait for the user's OK" gets a gate after it;
 * a `role:`, `by: judge` and check: `command` make a subagent, a judged loop and a checked loop (STEP_KINDS). Text with no such list is one phase.
 * A whole playbook file (it starts with front matter) is used as it is.
 */
export function playbookFile(name: string, text: string): string {
  if (/^---\r?\n/.test(text)) return text;
  const quote = (s: string) => s.trim().split(/\r?\n/).map((l) => (l.trim() ? `> ${l}` : '>')).join('\n');
  const head = (always: string[]) => `---\n${stringify({ reins: 1, name, always }, { lineWidth: 0 })}---\n\n`;
  const { intro, steps } = numbered(text);
  if (steps.length < 2) return `${head([])}## phase do\n${quote(text)}\n`;
  const always = intro.map((l) => l.replace(/^\s*(?:[-*]\s+|#+\s+)?/, '').trim()).filter((l) => l && !l.endsWith(':'));
  const from = Number(/^repeat\b.*?\bstep (\d+)/i.exec(steps.at(-1)!.title)?.[1] ?? 0);
  const loops = from >= 1 && from < steps.length;
  const blocks = steps.map((s, i) => {
    const last = loops && i === steps.length - 1;
    const title = last ? 'go again or stop' : s.title.split(/[.:](?:\s|$)/)[0]!.trim().slice(0, 60) || `step ${i + 1}`;
    const ask = last ? '\n>\n> Do not start the next round yourself, Reins does. If it is not time to stop, end your reply with the line REINS: again in place of REINS: done. REINS: done ends the whole playbook.' : '';
    const h = loops && i >= from - 1 ? '###' : '##';
    // The step shows the work; the gate after it stops the run for the person (auto-approve never answers a gate).
    const gate = !last && /^(?:wait for|get|ask for)\b.*\b(?:ok|approval|yes)\b/i.test(title) ? `\n${h} gate\nid: ok-${i + 1}\nuntil: you approve\n` : '';
    // A step that shows something to the person stays in the chat, whatever its role.
    const by = last || gate ? undefined : workerOf(s.text);
    const cmd = last || by === 'judge' ? undefined : /\bcheck: `([^`\n]+)`/.exec(s.text)?.[1]?.trim();
    const checked = cmd ? `\n>\n> Reins runs \`${cmd}\` after this step and sends the step again while it fails. If you get this step again, run it, read what fails and fix that.` : '';
    const work = (at: string) => (by
      ? `${at} subagent ${title}\nid: step-${i + 1}\n${workerAttrs(s.text)}${by === 'judge' ? 'mode: read-only\nblind: yes\n' : ''}${quote(s.text)}${by === 'judge' ? `\n${JUDGE}` : `${checked}\n${WORKER}`}\n`
      : `${at} phase ${title}\nid: step-${i + 1}\n${quote(s.text)}${ask}${checked}\n`);
    // Who fixes what a judge refused: the worker of the step before, as a new subagent that gets that step's text; else the chat.
    const before = i > 0 ? steps[i - 1]!.text : '';
    const maker = by === 'judge' && !['judge', undefined].includes(workerOf(before)) ? before : undefined;
    const fixer = maker
      ? `subagent Fix what the judge refused\nid: fix-${i + 1}\n${workerAttrs(maker)}${JUDGED}\n>\n> The work was made by this step. Do not do it all again, only what the judge refused:\n>\n${quote(maker)}\n${WORKER}\n>\n> The last line of the report is REINS: done or REINS: again, as said above.`
      : `phase Fix what the judge refused\nid: fix-${i + 1}\n${JUDGED}`;
    const loop = (until: string, body: string, limit = 'max: 3') => `${h} repeat\nid: loop-${i + 1}\nuntil: ${until}\n${limit}\n\n${body}`;
    // A judge gives an opinion: two rounds, then on, with what is open in the report. A command that fails is a fact: that loop stops for the person.
    if (by === 'judge') return `${loop('agent says done', `${work(`${h}#`)}\n${h}# ${fixer}\n`, 'max: 2\nat-max: go on')}${gate}`;
    if (cmd) return `${loop(`\`${cmd}\` passes`, `${work(`${h}#`)}\n${h}# run \`${cmd}\`\nid: check-${i + 1}\n`)}${gate}`;
    return work(h) + gate;
  });
  // `agent says done`, not `llm says`: that one asks the person at every round (drive.ts askJudge).
  // ponytail: a repeat block must have a max; 99 rounds, then the run pauses and the person can allow more.
  if (loops) blocks.splice(from - 1, 0, '## repeat\nid: rounds\nuntil: agent says done\nmax: 99\n');
  return head(always) + blocks.join('\n');
}

/** The numbered steps at the left edge of a plain text ("1. Pick", "## 1. Pick", "**Step 1:** Pick"), outside code fences, and the lines above them. A list of another style inside a step stays in the step. */
function numbered(text: string): { intro: string[]; steps: Array<{ title: string; text: string }> } {
  const intro: string[] = [];
  const steps: Array<{ title: string; text: string }> = [];
  let style: string | undefined;
  let fence = false;
  for (const l of text.trim().split(/\r?\n/)) {
    if (/^\s*```/.test(l)) fence = !fence;
    const m = fence ? null : /^((?:#{1,6}\s+)?(?:\*\*)?(?:step\s+)?)(\d+)[.):](?=[\s*])(.+)$/i.exec(l);
    if (m && Number(m[2]) === steps.length + 1 && (style === undefined || style === m[1])) {
      style = m[1]!;
      steps.push({ title: m[3]!.replace(/[*_`#]/g, '').trim(), text: l });
    } else if (steps.length) steps.at(-1)!.text += `\n${l}`;
    else intro.push(l);
  }
  return { intro, steps };
}

/** Whether a playbook may be saved: a good name, no saved key, text that loads with no error. Returns `{}` or the refusal. */
export function saveCheck(name: string, text: string, redactor: { has(s: string): boolean }): { refused?: string } {
  if (!TEMPLATE_NAME.test(name)) return { refused: notSavedWords('the name must be 1 to 64 lowercase letters, digits or dashes, starting with a letter or digit') };
  if (redactor.has(name) || redactor.has(text)) return { refused: KEY_IN_WORKFLOW };   // before the load: a diagnostic may quote the text
  const first = loadWorkflowText(text, `${name}.reins.md`).diagnostics.find((d) => d.severity === 'error');
  return first ? { refused: notSavedWords(first.message) } : {};
}
