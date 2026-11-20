// Playbook templates (W5, 7.3) and the check mods' rules. Imports no `session.ts` or `workflow-files.ts`: `session.ts` imports this file.
import fs from 'node:fs';
import path from 'node:path';
import type { ExtractMod } from './extract.js';
import { loadWorkflowText } from './run-cli.js';
import type { LoadedMod, Mods } from './mods/types.js';
import type { CheckRule, TemplateInfo } from './safety-types.js';

const MAX_TEMPLATE = 64 * 1024;
const ERRORS = 'This template has errors: ';

const fields = (m: LoadedMod) => (m.manifest ?? {}) as { label?: string; description?: string; order?: number; file?: string; needs?: 'check'; detect?: CheckRule[] };
const byOrder = (a: { order: number; id: string }, b: { order: number; id: string }) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The template's text, or the words for what is wrong with it. The file must be a plain file inside the mod folder and at most 64 KB. */
function read(m: LoadedMod): { text: string } | { error: string } {
  try {
    const dir = fs.realpathSync(m.dir);
    const file = fs.realpathSync(path.join(dir, String(fields(m).file)));
    if (path.dirname(file) !== dir) return { error: `${ERRORS}the file is a link to somewhere outside the mod folder.` };
    const st = fs.statSync(file);
    if (!st.isFile()) return { error: `${ERRORS}the file is not a plain file.` };
    if (st.size > MAX_TEMPLATE) return { error: `${ERRORS}the file is over 64 KB.` };
    const text = fs.readFileSync(file, 'utf8');
    const first = loadWorkflowText(text, file).diagnostics.find((d) => d.severity === 'error');
    return first ? { error: `${ERRORS}${first.message}` } : { text };
  } catch {
    return { error: `${ERRORS}the file cannot be read.` };
  }
}

const templates = (mods: Mods) =>
  mods.registry.list<LoadedMod>('template').map((m) => ({ m, f: fields(m) })).sort((a, b) => byOrder({ order: a.f.order ?? 0, id: a.m.id }, { order: b.f.order ?? 0, id: b.m.id }));

export function listTemplates(mods: Mods): TemplateInfo[] {
  return templates(mods).map(({ m, f }) => {
    const r = read(m);
    return {
      id: m.id, label: f.label ?? m.id, description: f.description ?? '', order: f.order ?? 0, bundled: m.source === 'bundled',
      ...(f.needs ? { needs: f.needs } : {}), ...('error' in r ? { broken: r.error } : {}),
    };
  });
}

export function templateText(mods: Mods, id: string): { text: string; label: string; bundled: boolean } | { error: string } {
  const t = templates(mods).find((x) => x.m.id === id);
  if (!t) return { error: `There is no template "${id}".` };
  const r = read(t.m);
  return 'error' in r ? r : { text: r.text, label: t.f.label ?? id, bundled: t.m.source === 'bundled' };
}

/**
 * Sets `name`, `task` and `test` in the frontmatter and adds `task` as the first `always:` entry. Lines are edited by text, so the file keeps its shape;
 * every value but a plain name is JSON.stringify'd (one line, whatever the task holds). Text with no frontmatter comes back as it was.
 * ponytail: a key whose value runs over several lines is replaced on its first line only; the templates Reins ships never do that, and a user
 * template that does fails the parse that the caller runs on the result.
 */
export function fillTemplate(text: string, o: { name?: string; task?: string; test?: string }): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const end = lines[0]?.trim() === '---' ? lines.findIndex((l, i) => i > 0 && l.trim() === '---') : -1;
  if (end < 0) return text;
  const head = lines.slice(1, end);
  const set = (key: string, value: string) => {
    const at = head.findIndex((l) => l.startsWith(`${key}:`));
    if (at < 0) head.push(`${key}: ${value}`);
    else head[at] = `${key}: ${value}`;
  };
  if (o.name !== undefined) set('name', /^[A-Za-z0-9._-]+$/.test(o.name) ? o.name : JSON.stringify(o.name));
  if (o.task) {
    set('task', JSON.stringify(o.task));
    const at = head.findIndex((l) => l.startsWith('always:'));
    const entry = `  - ${JSON.stringify(o.task)}`;
    if (at < 0) head.push('always:', entry);
    else if (/^always:\s*(\[\s*\])?\s*$/.test(head[at]!)) head.splice(at, 1, 'always:', entry);
    else head.splice(at + 1, 0, entry);
  }
  if (o.test !== undefined) set('test', JSON.stringify(o.test));
  return [lines[0]!, ...head, ...lines.slice(end)].join(eol);
}

const MAX_PROMPT = 8 * 1024;
type ExtractFields = { order?: number; prompt?: string; hints?: string[]; refuse?: string[]; danger?: string[]; maxItems?: number };

/** The enabled `extract` mod with the highest `order`, its prompt read now from a plain .md file of its folder (8 KB at most); undefined when there is none or the prompt cannot be read. */
export function extractModOf(mods: Mods): ExtractMod | undefined {
  const top = mods.registry.list<LoadedMod>('extract').map((m) => ({ m, f: (m.manifest ?? {}) as ExtractFields })).sort((a, b) => byOrder({ order: a.f.order ?? 0, id: a.m.id }, { order: b.f.order ?? 0, id: b.m.id })).pop();
  if (!top) return undefined;
  try {
    const dir = fs.realpathSync(top.m.dir);
    const file = fs.realpathSync(path.join(dir, String(top.f.prompt)));
    const st = fs.statSync(file);
    if (path.dirname(file) !== dir || !st.isFile() || st.size > MAX_PROMPT) return undefined;
    const { f } = top;
    return { id: top.m.id, generation: 0, prompt: fs.readFileSync(file, 'utf8'), hints: f.hints ?? [], refuse: f.refuse ?? [], danger: f.danger ?? [], maxItems: f.maxItems ?? 5 };
  } catch {
    return undefined;
  }
}

const MAX_GUIDANCE = 8 * 1024;

/** The rules of the enabled `guidance` mod written for `protocol` (highest `order`): every .md file of its folder, in name order, joined with a blank line. Each must be a plain file inside the folder; 8 KB in all. A failure is logged with the mod id and gives undefined. */
export function guidanceOf(mods: Mods, protocol: string): string | undefined {
  const top = mods.registry.list<LoadedMod>('guidance').map((m) => ({ m, f: (m.manifest ?? {}) as { order?: number; protocol?: string } })).filter((x) => x.f.protocol === protocol).sort((a, b) => byOrder({ order: a.f.order ?? 0, id: a.m.id }, { order: b.f.order ?? 0, id: b.m.id })).pop();
  if (!top) return undefined;
  try {
    const dir = fs.realpathSync(top.m.dir);
    let total = 0;
    const parts = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort().map((n) => {
      const file = fs.realpathSync(path.join(dir, n));
      const st = fs.statSync(file);
      if (path.dirname(file) !== dir || !st.isFile()) throw new Error(`${n} is not a plain file inside the folder`);
      total += st.size;
      if (total > MAX_GUIDANCE) throw new Error('the rules are over 8 KB');
      return fs.readFileSync(file, 'utf8');
    });
    return parts.length ? parts.join('\n\n') : undefined;
  } catch (e) {
    console.error(`guidance mod ${top.m.id} not used: ${e instanceof Error ? e.message : 'it cannot be read'}`);
    return undefined;
  }
}

/** The registry's `check` entries, by `order` then id: what `detectCheck` and `pinsFor` take. */
export function checkModsOf(mods: Mods): Array<{ id: string; order: number; rules: CheckRule[] }> {
  return mods.registry.list<LoadedMod>('check').map((m) => ({ id: m.id, order: fields(m).order ?? 0, rules: fields(m).detect ?? [] })).sort(byOrder);
}
