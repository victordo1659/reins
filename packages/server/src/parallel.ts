import fs from 'node:fs';
import path from 'node:path';
import { globWords } from './job-files.js';
import type { JobQueue } from './job-queue.js';
import { doingWords } from './parallel-wave.js';
import type { Wave } from './parallel-wave.js';
import type { SessionDeps } from './session.js';
import { readSetting } from './settings.js';
import type { LogRow, ParallelRow, Store } from './store.js';

/** The rail's own sum (app/src/state.ts): turn_ended costs; a turn without a number, or an unknown cost, makes the total "at least". */
export function spentOf(rows: LogRow[]): { usd: number; unknown: boolean; onlyCrash?: true } {
  let usd = 0;
  let unknown = false;
  let crash = false;   // `onlyCrash`: nothing else is unknown, so a limit can still hold the known money
  const sets = new Set<unknown>();   // helper sets that run: one cut by a crash ends with no cost on its row, and that is not free
  for (const row of rows) {
    const x = (row.data ?? {}) as { cost?: unknown; unknown?: unknown; bg?: unknown; kind?: unknown };
    if (row.type === 'bg_started' && x.kind === 'helpers') sets.add(x.bg);
    if (row.type === 'bg_ended' && sets.delete(x.bg) && typeof x.cost !== 'number') crash = true;
    if (row.type === 'turn_ended') {
      if (typeof x.cost === 'number') usd += x.cost;
      if (x.unknown === true || typeof x.cost !== 'number') unknown = true;
    } else if (row.type === 'bg_ended' || row.type === 'media_spent') {
      // A background helper set's own spend (never a turn_ended row outside a turn).
      if (typeof x.cost === 'number') usd += x.cost;
      if (x.unknown === true) unknown = true;
    } else if (row.type === 'engine_cost' && x.unknown === true) unknown = true;
  }
  return { usd, unknown: unknown || crash, ...(crash && !unknown ? { onlyCrash: true as const } : {}) };
}

// ponytail: scan of the list; index by session id at hundreds of runs.
export function runOfSession(store: Store, sessionId: string): ParallelRow | undefined {
  return store.listParallel().find((r) => r.tasks.some((t) => t.sessionId === sessionId));
}

/** The refusal words when the session's run has spent its cap, else undefined. */
export function capWords(store: Store, sessionId: string): string | undefined {
  const run = runOfSession(store, sessionId);
  if (!run || run.capUsd === undefined) return undefined;
  const spent = run.tasks.reduce((n, t) => n + spentOf(store.readLog(t.sessionId)).usd, 0);
  if (spent < run.capUsd - 1e-9) return undefined;
  return `The parallel run "${run.title}" has spent $${spent.toFixed(2)} of its $${run.capUsd.toFixed(2)} cap, so no new model call starts. Raise the cap in the rail, then Resume.`;
}

/** `queue` is optional: tests that only read the fence build the seam from the store alone. Without it there is no `hold`. `wave` is optional too: a run with no run branch never asks it. */
export function parallelSeam(store: Store, queue?: JobQueue, wave?: Wave): NonNullable<SessionDeps['parallel']> {
  return {
    fenced: (id) => runOfSession(store, id) !== undefined,
    capWords: (id) => capWords(store, id),
    approve: (id) => runOfSession(store, id)?.approve,
    job: (id) => { const j = runOfSession(store, id)?.job; return { ...(j?.gate ? { gate: j.gate } : {}), ...(j?.install ? { install: j.install } : {}) }; },
    ...(queue ? {
      // Only a parallel task takes a slot; a plain session never waits (D13).
      hold: (id: string, work: () => Promise<void>, signal: AbortSignal, slot?: (words?: string) => void) => {
        const run = runOfSession(store, id);
        if (!run) return work();
        const name = run.tasks.find((t) => t.sessionId === id)?.name ?? id;
        const w = wave?.forTask(run, name, signal) ?? {};
        return queue.add({
          name, signal, auto: () => run.approve === 'fence' || readSetting(store, 'autoApprove'),
          ...(w.files ? { files: w.files } : {}), ...(w.ready ? { ready: w.ready } : {}),
          work: async () => { slot?.(w.before ? doingWords(run.job!, name) : undefined); if (w.before) await w.before(); return work(); },
        });
      },
    } : {}),
  };
}

export const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

/** The words for a bad model or effort, or undefined. Both body checkers call it. */
function modelWords(name: string, model: unknown, effort: unknown): string | undefined {
  if (model !== undefined && (typeof model !== 'string' || !model)) return `task ${name}: model must be a string.`;
  if (typeof model === 'string' && (model.length > 400 || [...model].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))) return `task ${name}: model must be a short name with no control characters.`;
  if (effort !== undefined && (typeof effort !== 'string' || !effort)) return `task ${name}: effort must be a string.`;
  return undefined;
}

export type ParallelBody = { title: string; repo: string; capUsd?: number; approve?: 'fence'; tasks: Array<{ name: string; dir: string; model?: string; effort?: string; role?: string; why?: string }> };

export function checkBody(b: unknown): { value: ParallelBody } | { error: string } {
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  if (typeof o.title !== 'string' || !o.title.trim()) return { error: 'title must be a non-empty string.' };
  if (typeof o.repo !== 'string' || !path.isAbsolute(o.repo)) return { error: 'repo must be an absolute path.' };
  if (o.capUsd !== undefined && (typeof o.capUsd !== 'number' || !Number.isFinite(o.capUsd) || o.capUsd <= 0)) return { error: 'capUsd must be a number above 0.' };
  if (o.approve !== undefined && o.approve !== 'fence') return { error: 'approve must be "fence".' };
  if (!Array.isArray(o.tasks) || o.tasks.length === 0) return { error: 'tasks must be a non-empty array.' };
  const repo = norm(o.repo);
  const names = new Set<string>();
  const dirs = new Set<string>();
  const tasks: ParallelBody['tasks'] = [];
  for (const t of o.tasks as unknown[]) {
    const { name, dir, model, effort } = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) return { error: 'each task needs a non-empty name.' };
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return { error: `task ${name}: dir must be an absolute path.` };
    if (names.has(name)) return { error: `task name ${name} is used twice.` };
    const d = norm(dir);
    if (dirs.has(d)) return { error: `task ${name}: dir is used by another task.` };
    if (d === repo || repo.startsWith(d + path.sep)) return { error: `task ${name}: dir must not be the repo or contain it.` };
    const bad = modelWords(name, model, effort);
    if (bad) return { error: bad };
    names.add(name);
    dirs.add(d);
    tasks.push({ name, dir, ...(model !== undefined ? { model: model as string } : {}), ...(effort !== undefined ? { effort: effort as string } : {}) });
  }
  return { value: { title: o.title, repo: o.repo, ...(o.capUsd !== undefined ? { capUsd: o.capUsd } : {}), ...(o.approve !== undefined ? { approve: 'fence' as const } : {}), tasks } };
}

export interface RunSpec { title: string; capUsd?: number; approve?: 'fence'; install?: string; gate?: string; gateRetry?: string; gateWeight?: number; reports?: string; plannerModel?: string; plannerEffort?: string; runner?: string; expectFail?: Array<{ file?: string; test?: string; reason: string }>; copy: string[]; tasks: Array<{ name: string; slug: string; playbook: string; prompt?: string; model?: string; effort?: string; role?: string; why?: string; needs?: string[]; files?: string[] }> }

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const inside = (p: unknown) => typeof p === 'string' && !!p && !/[\0:]/.test(p) && !path.isAbsolute(p) && !path.win32.isAbsolute(p) && !p.split(/[\\/]/).some((s) => /^[. ]+$/.test(s));
const text = (v: unknown) => typeof v === 'string' && !!v.trim();

/** A tasks file, judged: the same checks for the preview and the start. Unknown keys are dropped; `slug` is computed, never read. */
export function checkSpec(b: unknown): { value: RunSpec } | { error: string } {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'The tasks file must be a JSON object.' };
  const o = b as Record<string, unknown>;
  if (o.title !== undefined && !text(o.title)) return { error: 'title must be a non-empty string.' };
  if (o.capUsd !== undefined && (typeof o.capUsd !== 'number' || !Number.isFinite(o.capUsd) || o.capUsd <= 0)) return { error: 'capUsd must be a number above 0.' };
  if (o.approve !== undefined && o.approve !== 'fence') return { error: 'approve must be "fence".' };
  for (const k of ['install', 'gate', 'gateRetry'] as const) if (o[k] !== undefined && !text(o[k])) return { error: `${k} must be a non-empty string.` };
  if (o.gateRetry !== undefined && o.gate === undefined) return { error: 'gateRetry needs gate.' };
  if (o.gateWeight !== undefined && (typeof o.gateWeight !== 'number' || !Number.isInteger(o.gateWeight) || o.gateWeight < 1)) return { error: 'gateWeight must be a whole number of 1 or more.' };
  if (o.gateWeight !== undefined && o.gate === undefined) return { error: 'gateWeight needs gate.' };
  if (o.reports !== undefined && !inside(o.reports)) return { error: 'reports must be a path inside the repo.' };
  if (o.copy !== undefined && (!Array.isArray(o.copy) || !o.copy.every(inside))) return { error: 'copy must be a list of paths inside the repo.' };
  const pb = modelWords('planner', o.plannerModel, o.plannerEffort);
  if (pb) return { error: pb };
  if (o.runner !== undefined) {
    if (typeof o.runner !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.runner)) return { error: 'runner must be a mod id.' };
    if (o.gate === undefined) return { error: 'runner needs gate.' };
    // ponytail: only the gate text is read; a chain inside npm test is not seen
    if (/&&|\|\||;|\|/.test(o.gate as string)) return { error: 'runner needs a gate that is one command.' };
  }
  if (o.expectFail !== undefined) {
    const list = o.expectFail;
    if (!Array.isArray(list) || !list.every((e) => e && typeof e === 'object' && !Array.isArray(e))) return { error: 'expectFail must be a list of { file or test, reason }.' };
    if (o.runner === undefined) return { error: 'expectFail needs runner.' };
    for (const [i, e] of (list as Array<Record<string, unknown>>).entries()) {
      const n = i + 1;
      if (text(e.file) === text(e.test) || (e.file !== undefined && !text(e.file)) || (e.test !== undefined && !text(e.test))) return { error: `expectFail entry ${n}: give a file or a test.` };
      if (e.file !== undefined && !inside(e.file)) return { error: `expectFail entry ${n}: file must be a path inside the repo.` };
      if (!text(e.reason)) return { error: `expectFail entry ${n}: reason must say why this failure is accepted.` };
    }
  }
  if (!Array.isArray(o.tasks) || o.tasks.length === 0) return { error: 'tasks must be a non-empty array.' };
  const slugs = new Set<string>();
  const tasks: RunSpec['tasks'] = [];
  for (const t of o.tasks as unknown[]) {
    const { name, playbook, prompt, model, effort, needs, files } = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) return { error: 'each task needs a non-empty name.' };
    const byPrompt = prompt !== undefined;
    if (byPrompt && playbook !== undefined && playbook !== '') return { error: `Task "${name}" has both a playbook and a prompt; give one.` };
    if (byPrompt && (typeof prompt !== 'string' || !prompt.trim() || prompt.includes('\0'))) return { error: `task ${name}: prompt must be a non-empty string.` };
    if (!byPrompt && (playbook === undefined || playbook === '')) return { error: `Task "${name}" has no playbook.` };
    if (!byPrompt && !inside(playbook)) return { error: `task ${name}: playbook must be a path inside the repo.` };
    const s = slug(name);
    if (!s || slugs.has(s)) return { error: `Task name "${name}" is empty or repeats another once lower-cased.` };
    const bad = modelWords(name, model, effort);
    if (bad) return { error: bad };
    if (needs !== undefined && (!Array.isArray(needs) || !needs.every(text))) return { error: `task ${name}: needs must be a list of task names.` };
    if (files !== undefined && (!Array.isArray(files) || !files.every((f) => typeof f === 'string'))) return { error: `task ${name}: files must be a list of paths inside the repo.` };
    for (const f of (files as string[] | undefined) ?? []) {
      const w = globWords(f);
      if (w) return { error: `task ${name}: ${w}` };
    }
    slugs.add(s);
    tasks.push({ name, slug: s, playbook: byPrompt ? '' : playbook as string, ...(byPrompt ? { prompt: prompt as string } : {}), ...(model !== undefined ? { model: model as string } : {}), ...(effort !== undefined ? { effort: effort as string } : {}), ...(needs !== undefined ? { needs: needs as string[] } : {}), ...(files !== undefined ? { files: files as string[] } : {}) });
  }
  const names = new Set(tasks.map((t) => t.name));
  for (const t of tasks) {
    for (const n of t.needs ?? []) {
      if (n === t.name) return { error: `Task "${t.name}" needs itself.` };
      if (!names.has(n)) return { error: `Task "${t.name}" needs "${n}", which is not a task in this file.` };
    }
  }
  const byName = new Map(tasks.map((t) => [t.name, t.needs ?? []]));
  const seen = new Set<string>();
  const loop = (n: string, trail: string[]): string[] | undefined => {
    if (trail.includes(n)) return [...trail.slice(trail.indexOf(n)), n];
    if (seen.has(n)) return undefined;
    seen.add(n);
    for (const m of byName.get(n)!) {
      const hit = loop(m, [...trail, n]);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const t of tasks) {
    const hit = loop(t.name, []);
    if (hit) return { error: `These tasks need each other: ${hit.join(', ')}.` };
  }
  return {
    value: {
      title: (o.title as string | undefined) ?? 'parallel run',
      ...(o.capUsd !== undefined ? { capUsd: o.capUsd as number } : {}),
      ...(o.approve !== undefined ? { approve: 'fence' as const } : {}),
      ...(o.install !== undefined ? { install: o.install as string } : {}),
      ...(o.gate !== undefined ? { gate: o.gate as string } : {}),
      ...(o.gateRetry !== undefined ? { gateRetry: o.gateRetry as string } : {}),
      ...(o.gateWeight !== undefined ? { gateWeight: o.gateWeight as number } : {}),
      ...(o.reports !== undefined ? { reports: o.reports as string } : {}),
      ...(o.plannerModel !== undefined ? { plannerModel: o.plannerModel as string } : {}),
      ...(o.plannerEffort !== undefined ? { plannerEffort: o.plannerEffort as string } : {}),
      ...(o.runner !== undefined ? { runner: o.runner as string } : {}),
      ...(o.expectFail !== undefined ? { expectFail: (o.expectFail as Array<Record<string, unknown>>).map((e) => ({ ...(e.file !== undefined ? { file: e.file as string } : {}), ...(e.test !== undefined ? { test: e.test as string } : {}), reason: e.reason as string })) } : {}),
      copy: (o.copy as string[] | undefined) ?? [],
      tasks,
    },
  };
}

/** The id of the session's open `resume` question (a stopped run, or a failed track, waiting on its owner), if any. */
export function openResume(rows: LogRow[]): string | undefined {
  const settled = new Set(rows.filter((r) => r.type === 'answer' || r.type === 'question_closed').map((r) => (r.data as { questionId?: string }).questionId));
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    const q = r.data as { id?: string; kind?: string };
    if (r.type === 'question' && q.kind === 'resume' && q.id !== undefined && !settled.has(q.id)) return q.id;
  }
  return undefined;
}

export const folderGone = (dir: string): boolean => !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory();

/** `null` clears the cap; a finite number above 0 sets it; anything else is an error string. */
export function usdOf(b: unknown): number | null | string {
  if (b === null) return null;
  return typeof b === 'number' && Number.isFinite(b) && b > 0 ? b : 'usd must be null or a number above 0.';
}
