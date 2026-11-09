import { parseWorkflow, printWorkflow, type RunEventRecord, type Step, type Workflow } from '@reins/core';
import type { WorkflowDraft, WorkflowPreview } from './growth-types.js';

const MAX_LINES = 2000;
const MAX_NAME = 40;
const MAX_TASK = 200;

/** Every step in walk order (kids, then else), with its depth and its top-level ancestor. */
function walk(steps: Step[]): Array<{ step: Step; depth: number; top: string }> {
  const out: Array<{ step: Step; depth: number; top: string }> = [];
  const go = (list: Step[], depth: number, top?: string) => {
    for (const step of list) {
      const t = top ?? step.id;
      out.push({ step, depth, top: t });
      go(step.kids ?? [], depth + 1, t);
      go(step.else ?? [], depth + 1, t);
    }
  };
  go(steps, 0);
  return out;
}

function ranIds(events: RunEventRecord[]): Set<string> {
  const ran = new Set<string>();
  for (const e of events) {
    if (e.type !== 'step_started') continue;
    if (typeof e.data?.step === 'string') ran.add(e.data.step);
    if (Array.isArray(e.data?.parents)) for (const p of e.data.parents) if (typeof p === 'string') ran.add(p);
  }
  return ran;
}

function counts(events: RunEventRecord[]): Map<string, { passed: number; failed: number }> {
  const m = new Map<string, { passed: number; failed: number }>();
  for (const e of events) {
    if (e.type !== 'command_result' || typeof e.data?.step !== 'string') continue;
    const c = m.get(e.data.step) ?? { passed: 0, failed: 0 };
    if (e.data.exitCode === 0) c.passed++; else c.failed++;
    m.set(e.data.step, c);
  }
  return m;
}

/** The task as the file keeps it: the text when it reads back the same, else without its leading symbols, else none. */
export function safeTask(workflow: Workflow, task: string): string {
  if (task === '') return '';
  const back = (t: string) => t !== '' && parseWorkflow(printWorkflow({ ...workflow, task: t })).workflow?.task === t;
  if (back(task)) return task;
  const stripped = task.replace(/^[^A-Za-z0-9]+/, '');
  return back(stripped) ? stripped : '';
}

export const draftSlug = (task: string): string => task.toLowerCase().match(/[a-z0-9]+/g)?.join('-').slice(0, MAX_NAME).replace(/-+$/, '') ?? '';

export function defaults(o: { workflow: Workflow; events: RunEventRecord[]; all: boolean }): { name: string; task: string; keep: string[] } {
  const all = walk(o.workflow.steps);
  const ran = ranIds(o.events);
  const keep = o.workflow.steps.map((s) => s.id).filter((id) => o.all || all.some((w) => w.top === id && ran.has(w.step.id)));
  const raw = o.workflow.task ?? all.flatMap((w) => (w.step.prompt ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 1))[0] ?? '';
  const task = safeTask(o.workflow, raw.slice(0, MAX_TASK).trim());
  return { name: draftSlug(task), task, keep };
}

export function lineDiff(a: string, b: string): WorkflowPreview['lines'] {
  const split = (t: string) => { const l = t.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };
  const x = split(a);
  const y = split(b);
  if (x.length > MAX_LINES || y.length > MAX_LINES) return y.map((line) => ({ op: '+' as const, line }));
  // t[i][j]: the common length of x[i..] and y[j..]
  const t = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) t[i]![j] = x[i] === y[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
  }
  const out: WorkflowPreview['lines'] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ op: '=', line: x[i++]! }); j++; }
    else if (i < x.length && (j === y.length || t[i + 1]![j]! >= t[i]![j + 1]!)) out.push({ op: '-', line: x[i++]! });
    else out.push({ op: '+', line: y[j++]! });
  }
  return out;
}

export function draftFromRun(o: {
  workflow: Workflow;
  events: RunEventRecord[];
  body: Pick<WorkflowDraft, 'name' | 'task' | 'keep' | 'text'>;
}): { text: string; steps: WorkflowPreview['steps']; base: string } {
  const { workflow, body } = o;
  const base = printWorkflow(workflow);
  const named = { ...workflow, name: body.name, task: body.task || undefined };
  let text: string;
  let present: (id: string, top: string) => boolean;
  if (body.text !== undefined) {
    const hand = parseWorkflow(body.text).workflow;
    text = hand ? printWorkflow({ ...hand, name: body.name, task: body.task || undefined }) : body.text;
    const ids = new Set(walk(hand?.steps ?? []).map((w) => w.step.id));
    present = (id) => ids.has(id);
  } else {
    text = printWorkflow({ ...named, steps: workflow.steps.filter((s) => body.keep.includes(s.id)) });
    present = (_id, top) => body.keep.includes(top);
  }
  const ran = ranIds(o.events);
  const results = counts(o.events);
  const steps = walk(workflow.steps).map(({ step, depth, top }) => ({
    id: step.id, kind: step.kind, ...(step.title ? { title: step.title } : {}), depth,
    ran: ran.has(step.id), passed: results.get(step.id)?.passed ?? 0, failed: results.get(step.id)?.failed ?? 0,
    kept: present(step.id, top),
  }));
  return { text, steps, base };
}
