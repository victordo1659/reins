// The `job-rules` block: one opt-in preview gate and one protected action for a staged job. A playbook that has no `## job-rules` step never meets it.
//
//   ## job-rules
//   id: render
//   rules: rules/scene.md, rules/timing.md    exact rule files, read at each look
//   inputs: stage/cue.json, stage/ref.png     what the action consumes
//   preview: stage/preview.mp4                what the owner is shown
//   check: node tools/check.mjs               optional; exit 0 is the evidence, a worker's reply is not
//   action: node tools/render.mjs             the protected start
//
// ASK looks at the files, runs the check, pins their digests as one revision text, and asks a person about exactly that text (a `bound` gate: `--yes`
// and auto-approve do not answer it). RUN looks again right before it starts: it spends the approval (saved before the action begins), compares the
// revision, and starts the action only when they are the same. A change, a missing file or a lost approval sends the run back to ASK with a new question.
// Not covered: an unrestricted shell or another tool that starts the same command, and files that change while the action runs.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NodeType, OpType, VmCtx } from '@reins/core';
import type { ModApi } from '../types.js';
import { ruleReview } from './review.js';

interface Job { step: string; rules: string[]; inputs: string[]; preview: string; check?: string; action: string }

declare module '@reins/core' {
  interface NodeKinds { 'job-rules': true }
  interface ModInstrs { JOBRULES_ASK: Job; JOBRULES_RUN: Job }
  interface ModEvents { jobrules_pinned: unknown; jobrules_refused: unknown; jobrules_started: unknown; jobrules_finished: unknown }
}

/** A pause's `bound` is cut at 1000 characters by core (BOUND_TEXT_MAX); a longer revision could not be told apart, so it is refused. */
const BOUND_MAX = 1000;
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const list = (s: string | undefined) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** The files of the job as one line of text, or what is wrong with them. The line is the identity the owner approves. */
function pin(job: Job, cwd: string): { text: string; read: (file: string) => string; abs: (rel: string) => string; preview: { file: string; sha: string } } | { problem: string } {
  if (!cwd) return { problem: 'this run has no project folder' };
  const root = fs.realpathSync(cwd);
  const missing: string[] = [];
  const data = new Map<string, string>();
  const reals = new Map<string, string>();
  const digest = (rel: string): string | undefined => {
    if (!/^[\x21-\x7e]+$/.test(rel) || rel.includes('=')) { missing.push(`${rel} (use plain paths without spaces or =)`); return undefined; }
    const abs = path.resolve(cwd, rel);
    try {
      const real = fs.realpathSync(abs);
      const out = path.relative(root, real);
      if (!out || out.startsWith('..') || path.isAbsolute(out)) { missing.push(`${rel} (outside the job folder)`); return undefined; }
      if (!fs.statSync(real).isFile()) { missing.push(`${rel} (not a file)`); return undefined; }
      const bytes = fs.readFileSync(real);
      reals.set(rel, real);
      if ((job.rules.includes(rel) && rel.endsWith('.json')) || job.inputs.includes(rel)) {
        if (bytes.length <= 256 * 1024) data.set(rel, bytes.toString('utf8'));
      }
      return sha(bytes);
    } catch {
      missing.push(rel);
      return undefined;
    }
  };
  const rules = job.rules.map((p) => [p, digest(p)]);
  const inputs = job.inputs.map((p) => [p, digest(p)] as const);
  const preview = digest(job.preview);
  if (missing.length) return { problem: `missing input: ${missing.join(', ')}` };
  const identity = sha(JSON.stringify([root, job.step, job.check, job.action, job.preview, rules, inputs, preview]));
  const text = [`job=${job.step}`, `rules=${sha(JSON.stringify(rules)).slice(0, 12)}`, ...inputs.map(([p, h]) => `${p}=${h!.slice(0, 8)}`), `preview=${preview!.slice(0, 12)}`, `action=${sha(job.action).slice(0, 8)}`, `revision=${identity}`].join(' ');
  if (text.length > BOUND_MAX) return { problem: `the revision text is ${text.length} characters, over ${BOUND_MAX}: list fewer or shorter paths` };
  return { text, read: (file) => data.get(file) ?? '', abs: (rel) => reals.get(rel)!, preview: { file: job.preview, sha: preview! } };
}

/** The names whose value is not the same in both revision texts. */
function differing(a: string, b: string): string[] {
  const parts = (t: string) => new Map(t.split(' ').map((x) => [x.slice(0, x.lastIndexOf('=')), x] as const));
  const [x, y] = [parts(a), parts(b)];
  return [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k));
}

/** Holds the run with the words, until Resume. The pause comes first: the event that follows saves a run that already says it waits. */
const halt = (vm: VmCtx, step: string, text: string, review?: string, preview?: { file: string; sha: string }) => vm.pause({ type: 'stop', stepId: step, text, ...(review ? { review } : {}), ...(preview ? { preview } : {}) });
const refuse = (vm: VmCtx, step: string, why: string, review?: string, preview?: { file: string; sha: string }) => {
  halt(vm, step, why, review, preview);
  vm.log('jobrules_refused', { step, why });
};

const ASK: OpType<{ op: 'JOBRULES_ASK' } & Job> = {
  async exec(i, vm) {
    const blocked = (why: string) => refuse(vm, i.step, why, `Action blocked\n${why}`);
    const before = pin(i, vm.cwd);
    if ('problem' in before) return blocked(before.problem);
    let review;
    try { review = await ruleReview(i.rules, i.inputs, i.preview, before); } catch (e) { return blocked((e as Error).message); }
    if (!vm.running()) return;   // a sound check takes time; a Stop meanwhile ends it here
    if (review.blocked) return refuse(vm, i.step, 'Required rule check did not pass.', review.text, before.preview);
    if (i.check) {
      const r = await vm.command(i.check);
      if (!vm.running()) return;
      if (r.exitCode !== 0) return refuse(vm, i.step, `check failed (exit ${r.exitCode}): ${i.check}`, `Action blocked\nWorkflow check exited with ${r.exitCode}.`);
    }
    // What the check ran against must be what is shown: a file that moved meanwhile is not a checked one.
    const now = pin(i, vm.cwd);
    if ('problem' in now) return refuse(vm, i.step, now.problem);
    if (now.text !== before.text) return refuse(vm, i.step, `inputs changed while the check ran: ${differing(before.text, now.text).join(', ')}`);
    vm.pause({ type: 'gate', stepId: i.step, bound: now.text, review: review.text, preview: now.preview });
    vm.log('jobrules_pinned', { step: i.step, bound: now.text });
  },
  commands: (i) => (i.check ? [i.check] : []),
};

const RUN: OpType<{ op: 'JOBRULES_RUN' } & Job> = {
  async exec(i, vm) {
    const now = pin(i, vm.cwd);
    const approved = vm.claim(i.step);   // spent and saved here, before anything starts
    const why = 'problem' in now ? now.problem
      : approved === undefined ? 'no approval for this start (it was used or lost); asking again'
      : approved !== now.text ? `changed since you approved it: ${differing(approved, now.text).join(', ')}; asking again`
      : undefined;
    if (why !== undefined) {
      vm.log('jobrules_refused', { step: i.step, why });
      // Back to the question: it pins what is there now. A missing file stops instead, and Resume looks again.
      if ('problem' in now || vm.program[vm.at - 1]?.op !== 'JOBRULES_ASK') halt(vm, i.step, why);
      else vm.goto(vm.at - 1);
      return;
    }
    vm.log('jobrules_started', { step: i.step, bound: approved });
    const r = await vm.command(i.action);
    if (!vm.running()) return;
    if (r.exitCode !== 0) {
      halt(vm, i.step, `the action failed (exit ${r.exitCode}); its approval is used up, Resume asks again`);
      vm.log('jobrules_finished', { step: i.step, exitCode: r.exitCode });
      return;
    }
    vm.log('jobrules_finished', { step: i.step, exitCode: 0 });
    vm.next();
  },
  next: (_i, at) => [at + 1, at - 1],
  commands: (i) => [i.action],
};

export default function activate(api: Pick<ModApi, 'registerBlock'>): void {
  const jobRules: NodeType = {
    kind: 'job-rules',
    attrs: ['rules', 'inputs', 'preview', 'check', 'action'],
    validate: {
      early(step, ctx) {
        for (const k of ['rules', 'inputs', 'preview', 'action']) {
          if (!step.attrs[k]) ctx.push({ severity: 'error', message: `job-rules step "${step.id}" requires ${k}:`, pos: ctx.pos });
        }
        if (list(step.attrs.preview).length > 1) ctx.push({ severity: 'error', message: `job-rules step "${step.id}": preview: is one file`, pos: ctx.pos });
      },
    },
    compile(step, ctx) {
      const job: Job = {
        step: step.id, rules: list(step.attrs.rules), inputs: list(step.attrs.inputs), preview: step.attrs.preview ?? '',
        ...(step.attrs.check ? { check: step.attrs.check } : {}), action: step.attrs.action ?? '',
      };
      ctx.push({ op: 'JOBRULES_ASK', ...job });
      ctx.push({ op: 'JOBRULES_RUN', ...job });
    },
    ops: { JOBRULES_ASK: ASK, JOBRULES_RUN: RUN },
  };
  api.registerBlock(jobRules);
}
