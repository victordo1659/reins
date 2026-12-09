// The pure checks and words of the agent's tools (the loader, reins_parallel, reins_run_playbook, reins_skill, reins_memory). The calls live in `session.ts`.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentToolSpec } from '@reins/core';
import { SOURCES } from './finder.js';
import { filesOverlap, globWords } from './job-files.js';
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
export const unknownFieldWords = (f: string, roles = false) => no(`"${f}" is not a task field. Use ${roles ? 'name, prompt, files, role, model and why' : 'name, prompt and files'}.`);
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
    description: 'Run 3 to 8 big, separate pieces of the job at the same time, each in its own copy of the project. Use it only when the pieces touch different folders and none needs another\'s result. Call it before you change any file. If it says no, do the job in this chat.',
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
    description: 'Hand 2 to 6 separate parts of this job to helpers that run at once in this folder; their short answers come back here. Use it when the parts need nothing from each other and each takes many tool calls, or for a wide search across many files or areas, and always when the user asks for subagents or parallel work. Do small or linked work yourself. `files` is the only files a helper may write; without it a helper only reads (Read, Grep, Glob) and runs no commands. Shared files are yours: change them after.',
    schema: closed({
      tasks: {
        type: 'array',
        items: closed({
          name: { type: 'string', description: 'A short name for this part.' },
          prompt: { type: 'string', description: 'What to do in this part, in full: the helper sees nothing else of this chat.' },
          files: { type: 'array', items: { type: 'string' }, description: 'The files or folders this helper may write, like src/cmd/sort.rs or lib/**. Leave out for a helper that only reads.' },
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
    description: 'Save know-how as a skill so later chats and other agents can use it. create: a new skill (name, description, text is the SKILL.md body). patch: fix a skill in place (old_text is a unique part of the file, text replaces it; file for another file of the skill). file: add or replace a file under references/, templates/, scripts/ or assets/. playbook: save a large job whose steps fit the blocks as a skill Reins can also run (text is the steps in plain Markdown, files the scripts you wrote). Save only what lasts: a method that worked, a pitfall and its fix. When a skill you loaded was wrong or missed a step, patch it. No secrets.',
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
    description: 'Save to your memory files, which are in your instructions in every later chat. Only short always-on rules and preferences (a few lines); facts, decisions, findings and history go to the memory store tool when the chat has one, never both. user: about the user, every project. project: this project. add needs text; replace needs old_text (a unique part of one entry) and text; remove needs old_text. All changes apply together or none do. Put all of a turn\'s changes in one call.',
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

export interface AgentTask { name: string; prompt: string; files: string[]; role?: string; model?: string; why?: string }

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
  const fields = roles ? ['name', 'prompt', 'files', 'role', 'model', 'why'] : ['name', 'prompt', 'files'];
  for (const t of list) {
    const extra = t && typeof t === 'object' ? Object.keys(t).find((k) => !fields.includes(k)) : undefined;
    if (extra !== undefined) return { refused: unknownFieldWords(extra, roles !== undefined) };
  }
  const sub = under(at.repo, at.cwd);
  const tasks: AgentTask[] = [];
  for (const t of list as Array<{ name?: unknown; prompt?: unknown; files?: unknown; role?: unknown; model?: unknown; why?: unknown }>) {
    if (typeof t?.name !== 'string' || !t.name.trim() || typeof t.prompt !== 'string' || !t.prompt.trim()) return { refused: taskWords };
    if (t.role !== undefined && (typeof t.role !== 'string' || !roles!.includes(t.role))) return { refused: no(`"${t.name}" has a role that is not one of: ${roles!.join(', ')}.`) };
    if (t.model !== undefined && (typeof t.model !== 'string' || !t.model.trim())) return { refused: no(`"${t.name}" has a model that is not a name.`) };
    if (t.why !== undefined && (typeof t.why !== 'string' || /[\r\n]/.test(t.why) || t.why.length > WHY_MAX)) return { refused: no(`"${t.name}" has a why that is not one line of at most ${WHY_MAX} characters.`) };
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
    tasks.push({ name: t.name, prompt: sub ? `Work in the folder ${sub}.\n${t.prompt}` : t.prompt, files, ...(t.role ? { role: t.role } : {}), ...(t.model ? { model: t.model.trim() } : {}), ...(t.why?.trim() ? { why: t.why.trim() } : {}) });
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
export function contextOf(rows: Array<{ type: string; data: unknown }>, redact: (s: string) => string): string {
  const texts: string[] = [];
  for (const r of rows) {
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
export interface Playbook { id: string; label?: string; purpose?: string; broken?: string; needs?: 'check'; usd?: number; steps?: string; triggers?: string[]; files?: string[]; /** A skill folder's `playbook.reins.md`: the know-how is the skill's text, not `steps`. */ skill?: true }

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
export const STEPS_MAX = 2000;
export const stepsIn = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/).filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, ''));
  const s = lines.join('\n').trim();
  return s ? (s.length > STEPS_MAX ? `${s.slice(0, STEPS_MAX)} (cut)` : s) : undefined;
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
const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * The saved playbook a chat message fits, with its steps, so the agent reads them without a tool call (W15 benchmark: a playbook
 * the agent had to search for was reused in 2 of 4 chats; other harnesses load a fitting skill by relevance).
 * `seen` holds the ids already given in this chat: each is given once.
 */
// ponytail: word overlap (words of 4+ letters, 2 shared) on the id and purpose; a real relevance score if it fires wrongly.
export function playbookFor(text: string, workflows: Playbook[], seen: ReadonlySet<string>): { id: string; note: string } | undefined {
  const long = (s: string) => new Set(wordsOf(s).filter((w) => w.length >= 4));
  const q = long(text);
  let best: { p: Playbook; score: number } | undefined;
  for (const p of workflows) {
    if (!p.steps || p.broken || seen.has(p.id)) continue;
    const score = [...long(`${p.id.replace(/[-_]/g, ' ')} ${p.purpose ?? ''}`)].filter((w) => q.has(w)).length;
    if (score >= 2 && (!best || score > best.score)) best = { p, score };
  }
  if (!best) return undefined;
  const { p } = best;
  return { id: p.id, note: `A saved playbook may fit this job: ${p.id}. Follow its steps if they fit, skip them if not.\n\n${p.steps}${filesNote(p.files)}` };
}

/** Whether a playbook may be saved: a good name, no saved key, text that loads with no error. Returns `{}` or the refusal. */
/**
 * The file the agent's save writes. Agents write skills as plain Markdown, not the playbook syntax (the W15 benchmark: three tries, three refusals),
 * so plain text becomes a one-phase playbook whose prompt is that text; a whole playbook file (it starts with front matter) is used as it is.
 */
export function playbookFile(name: string, text: string): string {
  if (/^---\r?\n/.test(text)) return text;
  const prompt = text.trim().split(/\r?\n/).map((l) => (l.trim() ? `> ${l}` : '>')).join('\n');
  return `---\nreins: 1\nname: ${name}\nalways: []\n---\n\n## phase do\n${prompt}\n`;
}

export function saveCheck(name: string, text: string, redactor: { has(s: string): boolean }): { refused?: string } {
  if (!TEMPLATE_NAME.test(name)) return { refused: notSavedWords('the name must be 1 to 64 lowercase letters, digits or dashes, starting with a letter or digit') };
  if (redactor.has(name) || redactor.has(text)) return { refused: KEY_IN_WORKFLOW };   // before the load: a diagnostic may quote the text
  const first = loadWorkflowText(text, `${name}.reins.md`).diagnostics.find((d) => d.severity === 'error');
  return first ? { refused: notSavedWords(first.message) } : {};
}
