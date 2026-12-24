import fs from 'node:fs';
import path from 'node:path';
import { compileProgram, compileTurn, NODES, parseWorkflow, printCond, printWorkflow, type Step } from '@reins/core';
import { loadWorkflowText } from './run-cli.js';
import { KEY_IN_WORKFLOW } from './secrets.js';
import { homeSkillDir } from './skills.js';
import { under } from './session.js';

export type Scope = 'project' | 'user';
type Denied = { status: 400 | 404; error: string };
type Reply = { status: number; body: unknown };

const denied = (status: 400 | 404, error: string): Denied => ({ status, error });
const real = (p: string) => {
  try { return fs.realpathSync(p); } catch { return undefined; }
};
const there = (p: string) => {
  try { fs.lstatSync(p); return true; } catch { return false; }
};
const reply = (d: Denied): Reply => ({ status: d.status, body: { error: d.error } });

const SKILL_WRITE_WORDS = 'This playbook is in a skill folder Reins does not write; edit the file itself.';

/** `skills`: the playbook paths of the skill folders (`playbook.reins.md`), which the page lists too. One of them is read as it is; a write needs a home skill that is a real folder. */
export function resolveWorkflowPath(
  cwd: string, dir: string, p: string, o: { forWrite: boolean; missingOk?: boolean; create?: boolean; skills?: string[] },
): { abs: string; scope: Scope } | Denied {
  if (p.includes('\0')) return denied(400, 'The path has a NUL byte.');
  const abs = path.resolve(cwd, p);
  const name = path.basename(abs);
  if (o.skills?.some((s) => path.relative(s, abs) === '')) {
    if (o.create) return denied(400, SKILL_WRITE_WORDS);
    const r = real(abs);
    if (!r) return denied(404, 'No such playbook.');
    if (o.forWrite) {
      const home = homeSkillDir(dir, path.basename(path.dirname(abs)));
      if (!home || r !== path.join(home, 'playbook.reins.md')) return denied(400, SKILL_WRITE_WORDS);
    }
    return { abs, scope: path.relative(cwd, abs).startsWith('..') ? 'user' : 'project' };
  }
  if (!name.endsWith('.reins.md') || name.includes(':')) return denied(400, 'The file name must end in .reins.md and have no colon.');
  const roots: Record<Scope, string> = { project: path.join(cwd, '.reins', 'workflows'), user: path.join(dir, 'workflows') };
  const scope = (['project', 'user'] as const).find((s) => path.relative(roots[s], path.dirname(abs)) === '');
  if (!scope) return denied(400, 'The playbook must be directly in <session folder>/.reins/workflows or ~/.reins/workflows.');
  const folder = roots[scope];
  const realCwd = real(cwd);
  const outside = () => denied(400, 'The .reins folder must stay inside the session folder.');

  if (scope === 'project') {
    const dot = path.join(cwd, '.reins');
    if (there(dot)) {
      const r = real(dot);
      if (!r || !realCwd || !under(r, realCwd)) return outside();
    }
  }
  if (o.forWrite) {
    try { fs.mkdirSync(folder, { recursive: true }); } catch { return denied(400, 'Cannot create the playbooks folder.'); }
  }
  const realFolder = real(folder);
  if (!realFolder) return o.missingOk ? { abs, scope } : o.forWrite ? denied(400, 'Cannot create the playbooks folder.') : denied(404, 'No such playbook.');
  if (scope === 'project' && (!realCwd || !under(realFolder, realCwd))) return outside();

  if (there(abs)) {
    if (real(abs) !== path.join(realFolder, name)) return denied(400, 'The file is a link that leaves the playbooks folder, or does not resolve.');
  } else if (!o.forWrite && !o.missingOk) {
    return denied(404, 'No such playbook.');
  }
  return { abs, scope };
}

export function readWorkflow(cwd: string, dir: string, p: string, skills?: string[]): Reply {
  const r = resolveWorkflowPath(cwd, dir, p, { forWrite: false, skills });
  if ('error' in r) return reply(r);
  let text: string;
  try { text = fs.readFileSync(r.abs, 'utf8'); } catch { return reply(denied(400, 'Cannot read the file.')); }
  return { status: 200, body: { path: r.abs, text, diagnostics: loadWorkflowText(text, r.abs).diagnostics } };
}

const lf = (s: string) => s.replace(/\r\n/g, '\n');

/**
 * `hasKey`: true when the text holds a known key (the redactor's `has`); such text is refused, not written.
 * `was`: the text the editor opened. A file that holds something else by now is not written over (409); without `was` it is.
 */
export function writeWorkflow(cwd: string, dir: string, p: string, text: string, create: boolean, hasKey?: (text: string) => boolean, skills?: string[], was?: string): Reply {
  const r = resolveWorkflowPath(cwd, dir, p, { forWrite: true, create, skills });
  if ('error' in r) return reply(r);
  if (hasKey?.(text)) return reply(denied(400, KEY_IN_WORKFLOW));
  if (was !== undefined && there(r.abs)) {
    let now: string;
    try { now = lf(fs.readFileSync(r.abs, 'utf8')); } catch { return reply(denied(400, 'Cannot read the file.')); }
    if (now !== lf(was) && now !== lf(text)) return { status: 409, body: { error: 'This file changed on disk since you opened it.' } };
  }
  // ponytail: a link swapped in between the check and this write is followed; local attackers only. O_NOFOLLOW if it matters.
  try {
    fs.writeFileSync(r.abs, text, create ? { flag: 'wx' } : {});
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EEXIST' ? { status: 409, body: { error: 'A playbook with that name already exists.' } } : reply(denied(400, 'Cannot write the file.'));
  }
  return { status: 200, body: { diagnostics: loadWorkflowText(text, r.abs).diagnostics } };
}

/** Removes a playbook file, for good. Same path checks as a read; a skill's playbook is the skill's, so it stays (409). */
export function deleteWorkflow(cwd: string, dir: string, p: string, skills?: string[]): Reply {
  const abs = path.resolve(cwd, p);
  if (skills?.some((s) => path.relative(s, abs) === '')) return { status: 409, body: { error: 'This playbook belongs to a skill. Remove the skill instead.' } };
  const r = resolveWorkflowPath(cwd, dir, p, { forWrite: false, skills });
  if ('error' in r) return reply(r);
  try { fs.unlinkSync(r.abs); } catch { return reply(denied(404, 'No such playbook.')); }
  return { status: 200, body: { ok: true } };
}

export function previewWorkflow(cwd: string, dir: string, p: string, text: string, stepId?: string, skills?: string[]): Reply {
  const r = resolveWorkflowPath(cwd, dir, p, { forWrite: false, missingOk: true, skills });
  if ('error' in r) return reply(r);
  const loaded = loadWorkflowText(text, r.abs);
  const flat: Array<{ step: Step; depth: number }> = [];
  const walk = (steps: Step[], depth: number) => {
    for (const step of steps) {
      flat.push({ step, depth });
      walk(step.kids ?? [], depth + 1);
      walk(step.else ?? [], depth + 1);
    }
  };
  const raw = parseWorkflow(text).workflow;
  walk(raw?.steps ?? [], 0);
  const steps = flat.map(({ step, depth }) => ({ id: step.id, kind: step.kind, ...(step.title ? { title: step.title } : {}), ...(step.cond ? { cond: printCond(step.cond) } : {}), depth }));

  let reformats: boolean | undefined;
  if (raw) {
    const norm = (s: string) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).filter(Boolean).join('\n');
    try { reformats = norm(printWorkflow(raw)) !== norm(text); } catch { reformats = true; }
  }

  let turn: string | undefined;
  const w = loaded.workflow;
  if (w && stepId !== undefined) {
    // a TURN, or a NODE whose kind runs a turn of the step's own (a subagent's goes through its own session)
    const instr = compileProgram(w, loaded.resolveBlock).find((i) => (i.op === 'TURN' || (i.op === 'NODE' && NODES.get(i.kind)?.sendsTurn)) && i.step === stepId);
    const step = instr?.op === 'TURN' || instr?.op === 'NODE' ? instr.src ?? flat.find((f) => f.step.id === stepId)?.step : undefined;
    if (instr && step) turn = compileTurn(step, { workflowName: w.name, stepIndex: instr.top ?? 0, totalSteps: w.steps.length, always: w.always });
  }
  return { status: 200, body: { diagnostics: loaded.diagnostics, steps, ...(w?.name !== undefined ? { name: w.name } : {}), ...(turn !== undefined ? { turn } : {}), ...(raw ? { workflow: raw } : {}), ...(reformats !== undefined ? { reformats } : {}) } };
}
