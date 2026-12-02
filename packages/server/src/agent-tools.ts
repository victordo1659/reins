// The pure checks and words of the agent's three tools (reins_parallel, reins_run_playbook, reins_save_playbook). The calls live in `session.ts`.
import path from 'node:path';
import type { AgentToolSpec } from '@reins/core';
import { filesOverlap, globWords } from './job-files.js';
import { loadWorkflowText } from './run-cli.js';
import { KEY_IN_WORKFLOW } from './secrets.js';
import type { Skill } from './skills.js';

export const TEMPLATE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The refusal words of the agent's tools: the agent reads them and falls back to doing the job in the chat. */
const no = (s: string) => `Not started: ${s}`;
export const overlapWords = (a: string, b: string, x: string, y: string) => no(`"${a}" and "${b}" would change the same files (${x} and ${y}). Do the job in this chat, or split it so no two tasks share files.`);
export const countWords = (n: number) => no(`parallel takes 3 to 8 tasks, this has ${n}. Do the job in this chat.`);
export const noFilesWords = (name: string) => no(`"${name}" lists no folders. Name the folders each task changes, like lib/**.`);
export const manyStarsWords = (e: string) => no(`"${e}" has more than two **. Name the folders, like lib/**.`);
export const unknownFieldWords = (f: string) => no(`"${f}" is not a task field. Use name, prompt and files.`);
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
export const unknownPlaybookWords = (name: string) => `There is no playbook "${name}". Call reins_find_playbook to find one.`;
export const noMatchWords = (query: string) => `No playbook matches "${query.slice(0, 60)}". Do the job in this chat. If it turns out large, with several steps that fit the blocks, and the user does it again, call reins_suggest_playbook as your last step.`;
export const moreMatchWords = (n: number) => `${n} more match; use more words.`;
export const NEEDS_CHECK_WORDS = 'This playbook needs a test command, and none was found here.';
export const notSavedWords = (why: string) => `Not saved: ${why}${why.endsWith('.') ? '' : '.'}`;
export const NAME_TAKEN_WORDS = 'A playbook with that name already exists.';

const closed = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });

/** The five Reins agent tools with their input schemas and the plain words of their approval card: the one source for the loop's request and the feed. */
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
    name: 'reins_run_playbook',
    words: 'Run the playbook {name}.',
    description: 'Run a playbook by its id, from your instructions or from reins_find_playbook. It starts when you end your turn.',
    schema: closed({ name: { type: 'string', description: 'The playbook id.' }, task: { type: 'string', description: 'What the playbook should work on.' } }, ['name']),
  },
  {
    name: 'reins_save_playbook',
    words: 'Save a playbook named {name}.',
    description: 'Save a playbook for next time. Call it only after the user said yes.',
    schema: closed({ name: { type: 'string', description: 'The playbook name.' }, text: { type: 'string', description: 'How to do this kind of job next time, in plain Markdown: the steps, files, commands and checks. Its first line says what the playbook is for. Reins turns it into a playbook; a whole .reins.md file is used as it is.' } }, ['name', 'text']),
  },
  {
    name: 'reins_memory',
    words: 'Change the memory files.',
    description: 'Save to your memory files, which are in your instructions in every later chat. user: about the user, every project. project: this project. add needs text; replace needs old_text (a unique part of one entry) and text; remove needs old_text. All changes apply together or none do. Put all of a turn\'s changes in one call.',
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
    name: 'reins_find_playbook',
    words: 'Look for a playbook: {query}.',
    description: 'Find saved playbooks and Reins templates by what they do. Give a few words about the job. Returns the best matches with id, what it does and what it needs; run one with reins_run_playbook.',
    schema: closed({ query: { type: 'string', description: 'A few words about the job.' } }, ['query']),
  },
  {
    name: 'reins_suggest_playbook',
    words: 'Suggest saving this job as a playbook.',
    description: 'Offer the user a Save card for this chat\'s job as a playbook. Call it once, as your last step, when the job was large, with several distinct steps that fit the blocks in your instructions, and the user said or showed that this kind of job comes back. Never for a question, a small fix, a small edit or a one-off job. The user decides on the card: do not ask again in words.',
    schema: closed({ name: { type: 'string', description: 'A short name in lower case with dashes, like add-resource.' }, why: { type: 'string', description: 'One line: why this job is worth a playbook.' } }, ['name', 'why']),
  },
  {
    name: 'reins_skill',
    words: 'Load the skill {name}.',
    description: 'Load a skill from the skills line: its instructions and the list of its files. Load one when the task fits its description, before you start. file: one file of the skill, by the path the list shows. No name: every skill with its description.',
    schema: closed({ name: { type: 'string', description: 'The skill name.' }, file: { type: 'string', description: 'One file of the skill, by the path the list shows.' } }, []),
  },
];

export interface AgentTask { name: string; prompt: string; files: string[] }

const MAX_STARS = 2;
const wild = /[*?]/;
const winPath = (s: string) => /^[a-zA-Z]:/.test(s);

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
export function checkTasks(raw: unknown, at: { repo: string; cwd: string }): { tasks: AgentTask[] } | { refused: string } {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length < 3 || list.length > 8) return { refused: countWords(list.length) };
  for (const t of list) {
    const extra = t && typeof t === 'object' ? Object.keys(t).find((k) => !['name', 'prompt', 'files'].includes(k)) : undefined;
    if (extra !== undefined) return { refused: unknownFieldWords(extra) };
  }
  const sub = under(at.repo, at.cwd);
  const tasks: AgentTask[] = [];
  for (const t of list as Array<{ name?: unknown; prompt?: unknown; files?: unknown }>) {
    if (typeof t?.name !== 'string' || !t.name.trim() || typeof t.prompt !== 'string' || !t.prompt.trim()) return { refused: taskWords };
    if (!Array.isArray(t.files) || !t.files.length || !t.files.every((f) => typeof f === 'string')) return { refused: noFilesWords(t.name) };
    const files: string[] = [];
    for (const e of t.files as string[]) {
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
    tasks.push({ name: t.name, prompt: sub ? `Work in the folder ${sub}.\n${t.prompt}` : t.prompt, files });
  }
  const forms = (f: string) => (wild.test(f) ? [f] : [f, `${f}/**`]);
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
export interface Playbook { id: string; label?: string; purpose?: string; broken?: string; needs?: 'check'; usd?: number; steps?: string; triggers?: string[] }

/** A saved playbook's prompt text, so the agent can follow it in the chat like a skill (W15 benchmark: a playbook that only runs as a separate run was never used for a small job). */
export const STEPS_MAX = 2000;
export const stepsIn = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/).filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, ''));
  const s = lines.join('\n').trim();
  return s ? (s.length > STEPS_MAX ? `${s.slice(0, STEPS_MAX)} (cut)` : s) : undefined;
};

const fits = (p: Playbook, left: number | undefined) => left === undefined || p.usd === undefined || p.usd <= left;
const usable = (p: Playbook, left: number | undefined, hasCheck: boolean) => !p.broken && (p.needs !== 'check' || hasCheck) && fits(p, left);

/** The entry named `name` (templates first), or the words that refuse it. `chatLeft` is undefined when the chat has no cap. */
export function playbookLookup(name: string, o: { templates: Playbook[]; workflows: Playbook[]; chatLeft: number | undefined; hasCheck: boolean }): { entry: Playbook } | { refused: string } {
  const entry = [...o.templates, ...o.workflows].find((p) => p.id === name);
  if (!entry) return { refused: unknownPlaybookWords(name) };
  if (entry.broken) return { refused: entry.broken };
  if (entry.needs === 'check' && !o.hasCheck) return { refused: NEEDS_CHECK_WORDS };
  if (!fits(entry, o.chatLeft)) return { refused: capWords(o.chatLeft!, entry.usd!) };
  return { entry };
}

const LINE_BYTES = 1024;
const LINE_PURPOSE = 60;   // each entry says what it is for, like a skill list (W15 benchmark: ids alone, five at most, and 8 saved decoys hid the one that fit)
const HINT_ROOM = 80;   // bytes kept free for ` (and N more: reins_find_playbook finds them by words).`
const FIND_MATCHES = 5;

/** `Playbooks you can run here: a, b.` for the guidance: the first 5 that work and fit the money left (saved, then templates), then how many more; cut to 1 KB; empty when none. */
export function playbooksLine(templates: Playbook[], workflows: Playbook[], chatLeft: number | undefined, hasCheck = true): string {
  const head = 'Playbooks you can run here: ';
  const ok = [...workflows, ...templates].filter((p) => usable(p, chatLeft, hasCheck));
  let line = '';
  let named = 0;
  for (const p of ok) {
    const what = (p.purpose ?? '').replace(/\.$/, '').slice(0, LINE_PURPOSE);
    const entry = what ? `${p.id} (${what})` : p.id;
    const next = line ? `${line}, ${entry}` : entry;
    if (Buffer.byteLength(head + next) + HINT_ROOM > LINE_BYTES) break;   // a number, not text: `+ HINT_ROOM` on the string kept no room
    line = next;
    named++;
  }
  const more = ok.length - named;
  return !line ? '' : more > 0 ? `${head}${line} (and ${more} more: reins_find_playbook finds them by words).` : `${head}${line}.`;
}

/** The skills the agent can load: read by the agent, with no problem, not hidden by a same-named one. */
export const usableSkills = (all: Skill[]): Skill[] => all.filter((s) => s.read && !s.problem && !s.shadowedBy);
export const unknownSkillWords = (name: string) => `There is no skill "${name}". The skills line names them.`;
/** The answer of reins_skill with no name: one line per skill the agent may use (not a user-only one): name, description, where it is from. */
export const skillListWords = (all: Skill[]): string =>
  usableSkills(all).filter((s) => !s.userOnly).map((s) => `${s.name}: ${s.description} (${s.source})`).join('\n') || 'There are no skills.';

const SKILLS_HEAD = 'Skills (load one with reins_skill before you start, when the task fits it):';
const SKILLS_MAX = 8000;   // keeps one prompt line sane; it is not a limit on how many skills the user has
const SKILLS_HINT_ROOM = 70;   // for `(and N more: reins_skill with no name lists them all).`

/**
 * The skills line of the system prompt: the rule, then one `- name: description` row per skill (user-only ones left out). Past 8,000
 * characters the later rows are names only; if names alone pass it, the line ends with how many more there are. Empty when no skill.
 */
export function skillsLine(all: Skill[]): string {
  const list = usableSkills(all).filter((s) => !s.userOnly);
  if (!list.length) return '';
  const rows = list.map((s) => `- ${s.name}`);
  let len = SKILLS_HEAD.length + rows.reduce((n, r) => n + 1 + r.length, 0);
  if (len > SKILLS_MAX) {
    let keep = rows.length;
    while (keep > 0 && len + SKILLS_HINT_ROOM > SKILLS_MAX) len -= 1 + rows[--keep]!.length;
    const more = rows.length - keep;
    return [SKILLS_HEAD, ...rows.slice(0, keep), `(and ${more} more: reins_skill with no name lists them all).`].join('\n');
  }
  for (let i = 0; i < list.length; i++) {
    const full = `- ${list[i]!.name}: ${list[i]!.description}`;
    if (len + full.length - rows[i]!.length > SKILLS_MAX) break;
    len += full.length - rows[i]!.length;
    rows[i] = full;
  }
  return [SKILLS_HEAD, ...rows].join('\n');
}

/** `Blocks a playbook can use here: phase (A titled turn), fork (...).` for the guidance: each enabled block's kind and its description cut to one line of 60 characters; cut to 1 KB with a count; empty when none. A custom block mod shows up with no code change. */
export function blocksLine(blocks: Array<{ kind: string; description?: string }>): string {
  const head = 'Blocks a playbook can use here: ';
  let line = '';
  let named = 0;
  for (const x of blocks) {
    const what = (x.description ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, LINE_PURPOSE);
    const entry = what ? `${x.kind} (${what})` : x.kind;
    const next = line ? `${line}, ${entry}` : entry;
    if (Buffer.byteLength(head + next) + 20 > LINE_BYTES) break;   // room for ` (and N more).`
    line = next;
    named++;
  }
  const more = blocks.length - named;
  return !line ? '' : more > 0 ? `${head}${line} (and ${more} more).` : `${head}${line}.`;
}

const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The answer of reins_find_playbook: the best 5 usable entries by how many query words they hold (id, label, purpose), ties in list order. Reads no file. */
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
  return { id: p.id, note: `A saved playbook may fit this job: ${p.id}. Follow its steps if they fit, skip them if not.\n\n${p.steps}` };
}

export function findPlaybooks(query: string, o: { templates: Playbook[]; workflows: Playbook[]; chatLeft: number | undefined; hasCheck: boolean }): string {
  const q = [...new Set(wordsOf(query))];
  const hits = [...o.workflows, ...o.templates]
    .filter((p) => usable(p, o.chatLeft, o.hasCheck))
    .map((p) => { const w = new Set(wordsOf(`${p.id} ${p.label ?? ''} ${p.purpose ?? ''}`)); return { p, score: q.filter((x) => w.has(x)).length }; })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);   // stable: ties keep list order
  if (!hits.length) return noMatchWords(query);
  const lines = hits.slice(0, FIND_MATCHES).map(({ p }) =>
    `${p.id}: ${(p.purpose ?? p.label ?? p.id).replace(/\.$/, '')}. Needs: ${p.needs === 'check' ? 'a test command' : 'nothing'}. Budget: ${p.usd === undefined ? 'none' : money(p.usd)}.`);
  if (hits.length > FIND_MATCHES) lines.push(moreMatchWords(hits.length - FIND_MATCHES));
  const top = hits[0]!.p;
  if (top.steps) lines.push('', `Steps of ${top.id} (follow them in this chat, or run it as a run with reins_run_playbook):`, top.steps);
  return lines.join('\n');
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
