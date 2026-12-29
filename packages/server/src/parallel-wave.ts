// The wave: which task waits on what, the report words, and the merge lane that lands each finished task into the run branch and checks it.
import { filesOverlap } from './job-files.js';
import fs from 'node:fs';
import path from 'node:path';
import { parseAnswer } from './drive.js';
import { capNote, directionWords, fixWords, normFailure, parseDirection, plannerWords, tail } from './parallel-fix.js';
import { autoLand, catchUp, checkIn, git, landTask, last20, refreshTask, tidyRun, undoTask } from './parallel-run.js';
import type { ParallelJob, ParallelJobTask, RunDeps } from './parallel-run.js';
import type { RunSpec } from './parallel.js';
import { under } from './session.js';
import type { ParallelFix, ParallelRow, Store } from './store.js';

export const isWave = (spec: RunSpec): boolean => spec.tasks.some((t) => t.needs !== undefined || t.files !== undefined);
export const settled = (job: ParallelJob, name: string): boolean => job.merged.includes(name) || job.notMerged.some((x) => x.name === name);
/** A need is met at merge, not at check pass; a task that changed nothing is met too. */
export const needMet = (job: ParallelJob, need: string): boolean => job.merged.includes(need) || job.notMerged.some((x) => x.name === need && x.why === 'no changes');

/** What the task still waits on: its unmet needs, then every sharer of its files that has begun and is not settled. Empty once the task has started. */
export function waitsOn(run: ParallelRow, name: string, endOf: (sessionId: string) => string | undefined): string[] {
  const job = run.job;
  const t = job?.tasks.find((x) => x.name === name);
  if (!job || !t || t.basedOn || settled(job, name)) return [];
  const out = (t.needs ?? []).filter((n) => !needMet(job, n));
  for (const s of job.tasks) {
    if (s.name === name || !t.files || !s.files || !filesOverlap(t.files, s.files)) continue;
    const sid = run.tasks.find((x) => x.name === s.name)?.sessionId;
    if ((s.basedOn || (sid !== undefined && endOf(sid) !== undefined)) && !settled(job, s.name)) out.push(s.name);
  }
  return [...new Set(out)];
}

/** The lines for the run's words while it runs. Empty when there is nothing to say. */
export function waveReport(job: ParallelJob, unstarted: string[]): string {
  const out: string[] = [];
  const undone = job.notMerged.filter((x) => x.why === 'check failed, undone').map((x) => x.name);
  for (const x of job.notMerged) {
    if (x.why === 'check failed, undone') out.push(`${x.name}: check failed, undone.${job.failures?.[x.name] ? `\n${last20(job.failures[x.name]!)}` : ''}`);
    else if (x.why.startsWith('conflict in') || x.why.startsWith('merge failed:')) out.push(`${x.name}: ${x.why}.`);
    else if (x.why.startsWith('failed')) out.push(`${x.name}: ${x.why}. Tasks that need it wait; the rest goes on.${job.failures?.[x.name] ? `\n${last20(job.failures[x.name]!)}` : ''}`);
  }
  for (const [task, files] of Object.entries(job.flaky ?? {})) for (const f of files) out.push(`flaky: ${f} (${task})`);
  for (const [file, reason] of Object.entries(job.accepted ?? {})) out.push(`accepted failure: ${file}: ${reason}`);
  for (const a of undone) for (const b of job.tasks) if (b.name !== a && b.basedOn?.includes(a)) out.push(`${b.name} started on ${a}, which was undone. ${b.name} kept running; its own check decides.`);
  for (const a of unstarted) out.push(`${a} did not start. Resume all tries it again.`);
  for (const c of job.tasks) {
    if (settled(job, c.name) || c.basedOn) continue;
    for (const a of c.needs ?? []) if (job.notMerged.some((x) => x.name === a && x.why !== 'no changes') || unstarted.includes(a)) out.push(`${c.name} waits on ${a}, which did not merge. Stop all, then Merge lands the rest.`);
  }
  return out.join('\n');
}

/** The run-side conditions of the auto-land: a fence, a gate, every task settled, one merged, only "no changes" kept out, nothing under check. */
export const canAutoLand = (run: ParallelRow): boolean => {
  const job = run.job;
  return !!job?.runBranch && run.phase === 'running' && run.approve === 'fence' && !!job.gate && !job.checking && job.merged.length > 0
    && job.tasks.every((t) => settled(job, t.name)) && job.notMerged.every((x) => x.why === 'no changes');
};

/** The note a task logs when it gets its slot and its folder is made ready (a fix try is saved and merged, a first start takes the run branch). */
export const doingWords = (job: ParallelJob, name: string): string => {
  const fix = !!job.tasks.find((t) => t.name === name)?.basedOn;
  const what = fix ? 'Getting the folder ready for the fix: your work saved, the last checked run branch merged in' : 'Getting the folder ready: the latest run branch';
  return `${what}${job.install ? ', then the install if the code changed' : ''}.`;
};

export interface Wave {
  kick(runId: string, retry?: boolean): void;
  forTask(run: ParallelRow, name: string, signal: AbortSignal): { files?: string[]; ready?: () => boolean; before?: () => Promise<void> };
}

export interface FixDeps {
  /** `null` is no limit. */
  limits(): { fixTries: number | null; redirects: number | null };
  /** `jobs.stall`: the same failure this many times in a row ends the task. 0 or none: never. Default 3. */
  stall?(): number;
  /** `parallel.fixRounds`: fix rounds one copy gets when `jobs.fixTries` is not set. 0 or none: no cap. Default 3. */
  rounds?(): number;
  /** A copy the loop gave up on (cap or stall): the run's owner chat is told. */
  gaveUp?(run: ParallelRow, task: string, note: string): void;
  auto(run: ParallelRow, sessionId: string): boolean;
  capWords(sessionId: string): string | undefined;
  redact(text: string): string;
  /** Refusal words, or undefined when sent. */
  send(sessionId: string, text: string): string | undefined;
  plan(run: ParallelRow, t: ParallelJobTask, text: string, planner: string | undefined): { sessionId: string } | { error: string };
  reply(sessionId: string): string;
  /** Idle, closed or gone; a detached run does not count. */
  over(sessionId: string): boolean;
  ask(sessionId: string, q: { prompt: string; detail: string; title: string }): Promise<string | null>;
}

const live = (job: ParallelJob, name: string) => !!job.fix?.[name]?.state;
// ponytail: a flagged task that lands after a failed task can still bring its code, as S2.
/** A task built on a task the loop still owns lands after it. */
const heldBack = (job: ParallelJob, t: ParallelJobTask) => !!t.basedOn?.some((a) => a !== t.name && live(job, a));

export function createWave(o: {
  store: Store; deps: (id: string) => RunDeps; endOf(sessionId: string): string | undefined; ended(sessionId: string): boolean;
  unstarted(run: ParallelRow): string[]; claim(key: string): (() => void) | undefined; spawn(id: string, release: () => void, work: () => Promise<void>): void; poke(): void;
  fix?: FixDeps;
}): Wave {
  const rowOf = (id: string) => o.store.listParallel().find((r) => r.id === id);
  const sessionOf = (run: ParallelRow, name: string) => run.tasks.find((t) => t.name === name)?.sessionId;
  const lanePhase = (p: string | undefined) => p === 'running' || p === 'failed' || p === 'interrupted';

  /** The task is failed: its entry replaced, the loop's state cleared. Reads fresh. */
  const failTask = (id: string, name: string, why: string, d: RunDeps) => {
    const j = rowOf(id)!.job!;
    const f = j.fix?.[name];
    d.save({ job: { notMerged: [...j.notMerged.filter((x) => x.name !== name), { name, why }], ...(f ? { fix: { ...j.fix, [name]: { ...f, state: undefined } } } : {}) } });
  };

  /** The loop gives up on the copy: failed, the note saved for the CLI, the owner chat told once (the task leaves the loop, so no second call). */
  const giveUp = (id: string, name: string, why: string, d: RunDeps) => {
    const j = rowOf(id)!.job!;
    const rounds = j.fix?.[name]?.tries ?? 0;
    failTask(id, name, why, d);
    const note = capNote({ run: id, task: name, why, failure: j.failures?.[name] ?? '', rounds });
    d.save({ job: { capped: { ...j.capped, [name]: note } } });
    o.fix?.gaveUp?.(rowOf(id)!, name, note);
  };

  // ponytail: a card lost to a restart or an owner chat is asked again at the next kick or Resume all, not at once.
  const asking = new Set<string>();           // session ids with a card open
  const answers = new Map<string, string>();  // card answers the lane has not taken
  const again = new Set<string>();            // runs an answer could not kick: the lane held the claim

  /** The planner is told the task, its playbook, its diff and the output. Reads fresh after the awaits: Stop all may have come. */
  /** The seen list with this failure added, and whether the last `jobs.stall` of them are all the same. */
  const seenWith = async (f: ParallelFix | undefined, failure: string, t: ParallelJobTask, d: RunDeps) => {
    const n = o.fix!.stall?.() ?? 3;
    // The failure plus the task's code (its branch tree and any file not committed yet): a fixer that changed a file is not a stall, whatever the failure says.
    const code = await git(t.dir, ['rev-parse', `${t.branch}^{tree}`], d).then(async (tree) => `${tree}\n${await git(t.dir, ['status', '--porcelain'], d)}`, () => '');
    const seen = [...(f?.seen ?? []), `${normFailure(failure)}\u0000${code}`].slice(-Math.max(n, 1));
    return { seen, stalled: n > 0 && seen.length >= n && seen.every((x) => x === seen[0]) };
  };

  const startPlanner = async (run: ParallelRow, t: ParallelJobTask, lim: { tries: number | null; redirects: number | null }, d: RunDeps) => {
    const id = run.id, fx = o.fix!, job = run.job!;
    let playbook = t.prompt ?? '';
    try {
      const file = path.join(t.dir, t.playbook);
      if (t.playbook && fs.existsSync(file) && under(fs.realpathSync.native(file), fs.realpathSync.native(t.dir))) playbook = fs.readFileSync(file, 'utf8');
    } catch { /* a missing or unreadable playbook is no playbook */ }
    const diff = await git(t.dir, ['diff', `${job.runBranch!.branch}...${t.branch}`], d, { maxBuffer: 16 * 1024 * 1024 });
    const cur = rowOf(id)?.job;
    if (!cur || cur.halted) return;
    const f = cur.fix?.[t.name];
    const redirect = (f?.redirects ?? 0) + 1;
    const s = await seenWith(f, cur.failures?.[t.name] ?? '', t, d);
    if (s.stalled) { giveUp(id, t.name, 'failed: stalled', d); return; }
    const p = fx.plan(run, t, fx.redact(plannerWords({ task: t.name, playbook: tail(playbook), diff: tail(diff), output: cur.failures?.[t.name] ?? '', redirect, of: lim.redirects })), f?.planner);
    if ('error' in p) { failTask(id, t.name, `failed: ${p.error}`, d); return; }
    d.save({ job: { fix: { ...cur.fix, [t.name]: { tries: f?.tries ?? 0, ...f, redirects: redirect, limit: lim, state: 'planning', planner: p.sessionId, seen: s.seen } } } });
  };

  /** Back to the coder with a direction: fresh tries, the name out of notMerged, one tick. */
  const sendDirection = (run: ParallelRow, t: ParallelJobTask, sid: string, text: string, d: RunDeps) => {
    const job = run.job!, f = job.fix![t.name]!;
    answers.delete(sid);
    d.save({ job: { fix: { ...job.fix, [t.name]: { ...f, tries: 0, state: 'fixing', direction: text } }, notMerged: job.notMerged.filter((x) => x.name !== t.name) } });
    const w = o.fix!.send(sid, o.fix!.redact(directionWords(text)));
    if (w) failTask(run.id, t.name, `failed: ${w}`, d);
  };

  /** The card goes out and the lane goes on; the answer comes back through `answers` and a kick. Saves nothing. */
  const askOwner = (run: ParallelRow, t: ParallelJobTask, sid: string) => {
    const f = run.job!.fix![t.name]!;
    asking.add(sid);
    o.fix!.ask(sid, { prompt: `New direction for ${t.name}: approve, or write your own`, title: `Planner, direction ${f.redirects}${f.limit.redirects === null ? '' : ` of ${f.limit.redirects}`}`, detail: `${f.direction ?? ''}\n\nWhy: ${f.reason ?? ''}` }).then(
      (x) => { asking.delete(sid); if (x === null) return; answers.set(sid, x); kick(run.id, true); },
      () => { asking.delete(sid); },
    );
  };

  /** The next step of the fix loop, derived from the store alone, or nothing. Every write happens in the move, inside the lane. */
  const moveOf = (run: ParallelRow, d: RunDeps): { task: string; go(): Promise<void> } | undefined => {
    const job = run.job!, id = run.id, fx = o.fix!;
    const step = (task: string, go: () => Promise<void>) => ({ task, go });
    for (const t of job.tasks) {
      const sid = sessionOf(run, t.name);
      const f = job.fix?.[t.name];
      const out = job.notMerged.find((x) => x.name === t.name);
      if (f?.state === 'fixing' && settled(job, t.name)) return step(t.name, async () => { d.save({ job: { fix: { ...job.fix, [t.name]: { ...f, state: undefined } } } }); });
      if (!sid) continue;
      if (out?.why === 'run_stopped' && !job.halted && o.ended(sid) && o.endOf(sid) === 'run_finished') return step(t.name, async () => { d.save({ job: { notMerged: job.notMerged.filter((x) => x.name !== t.name) } }); });
      if (f?.state === 'planning') {
        if (!f.planner || !fx.over(f.planner)) continue;
        const r = parseDirection(fx.reply(f.planner));
        if (!r) return step(t.name, async () => { failTask(id, t.name, 'failed: the planner gave no direction', d); });
        return step(t.name, async () => { d.save({ job: { fix: { ...job.fix, [t.name]: { ...f, state: 'asking', direction: r.direction, reason: r.reason } } } }); });
      }
      if (f?.state === 'asking') {
        const x = answers.get(sid);
        const p = x === undefined ? undefined : parseAnswer('gate', x);
        if (p?.t === 'stop') return step(t.name, async () => { answers.delete(sid); failTask(id, t.name, 'failed: stopped by you', d); });
        if (job.halted) continue;
        if (fx.auto(run, sid)) return step(t.name, async () => { sendDirection(run, t, sid, f.direction ?? '', d); });
        if (p?.t === 'approve') return step(t.name, async () => { sendDirection(run, t, sid, f.direction ?? '', d); });
        if (p?.t === 'changes') return step(t.name, async () => { sendDirection(run, t, sid, p.note, d); });
        if (p) answers.delete(sid); // not an answer: ask again
        if (!asking.has(sid)) return step(t.name, async () => { askOwner(run, t, sid); });
        continue;
      }
      if (out?.why !== 'check failed, undone' || f?.state) continue;
      if (job.halted || fx.capWords(sid)) continue;
      // `jobs.fixTries` set: as before. Not set: the cap (`parallel.fixRounds`), and with no redirect limit set either, no planner: the main chat decides.
      const set = fx.limits(), cap = set.fixTries === null ? fx.rounds?.() ?? 0 : 0;
      const lim = f?.limit ?? { tries: set.fixTries ?? (cap > 0 ? cap : null), redirects: set.redirects };
      if (lim.tries === 0 && lim.redirects === 0) continue;
      if (lim.tries === null || (f?.tries ?? 0) < lim.tries) return step(t.name, async () => {
        const tries = (f?.tries ?? 0) + 1;
        const s = await seenWith(f, job.failures?.[t.name] ?? '', t, d);
        if (s.stalled) { giveUp(id, t.name, 'failed: stalled', d); return; }
        d.save({ job: { fix: { ...job.fix, [t.name]: { ...f, tries, redirects: f?.redirects ?? 0, limit: lim, state: 'fixing', seen: s.seen } }, notMerged: job.notMerged.filter((x) => x.name !== t.name) } });
        const w = fx.send(sid, fx.redact(fixWords(tries, lim.tries, job.failures?.[t.name] ?? '')));
        if (w) failTask(id, t.name, `failed: ${w}`, d);
      });
      if (lim.redirects === null ? cap === 0 : (f?.redirects ?? 0) < lim.redirects) return step(t.name, () => startPlanner(run, t, lim, d));
      return step(t.name, async () => { giveUp(id, t.name, cap > 0 ? `failed: stopped after ${lim.tries} fix rounds` : 'failed', d); });
    }
    return undefined;
  };

  /** Words are the report only while running: in `failed` they hold the reason. */
  const saveWords = (id: string, d: RunDeps) => {
    const r = rowOf(id);
    if (r?.job && r.phase === 'running') d.save({ job: { words: waveReport(r.job, o.unstarted(r)) } });
  };

  // ponytail: one check at a time (the next merge waits for it); a second lane needs a second run branch to check in.
  async function drain(id: string): Promise<void> {
    const d = o.deps(id);
    for (;;) {
      const run = rowOf(id);
      const job = run?.job;
      if (!run || !job?.runBranch || !lanePhase(run.phase) || d.signal.aborted) return;
      const move = o.fix && run.phase === 'running' ? moveOf(run, d) : undefined;
      if (move) {
        try { await move.go(); } catch (e) { if (d.signal.aborted) return; failTask(id, move.task, `failed: ${String((e as Error).message).split('\n')[0]}`, d); }
        o.poke(); saveWords(id, d);
        continue;
      }
      const dir = job.runBranch.dir;
      let name: string | undefined;
      try {
        name = job.checking?.task;
        if (name) { // only a kill or a rethrow leaves this: settle what it left
          await tidyRun(job, d);
          const tip = await git(dir, ['rev-parse', 'HEAD'], d, { noSignal: true });
          if (tip === job.checking!.before) { d.save({ job: { merged: job.merged.filter((n) => n !== name), checking: undefined } }); continue; }
          if (!job.merged.includes(name)) d.save({ job: { merged: [...job.merged, name] } });
        } else {
          const next = job.tasks.find((t) => { const sid = sessionOf(run, t.name); return sid !== undefined && o.ended(sid) && !settled(job, t.name) && !heldBack(job, t); });
          if (!next) break;
          name = next.name;
          const r = await landTask(job, next, o.endOf(sessionOf(run, next.name)!), d);
          o.poke();
          if (r === 'stopped') return;
          if (r === 'kept out') { saveWords(id, d); continue; }
        }
        if (!job.gate) { d.save({ job: { checking: undefined } }); saveWords(id, d); o.poke(); continue; }
        const g = await checkIn(job, dir, `merge check ${name}`, d, { ahead: true });
        if (!g) return;
        const fresh = rowOf(id)!.job!;
        if (g.exitCode === 0) {
          d.save({ job: { checking: undefined, tip: await git(dir, ['rev-parse', 'HEAD'], d, { noSignal: true }), ...(g.flaky?.length ? { flaky: { ...fresh.flaky, [name]: g.flaky } } : {}), ...(g.accepted && Object.keys(g.accepted).length ? { accepted: { ...fresh.accepted, ...g.accepted } } : {}) } });
        } else await undoTask(fresh, fresh.tasks.find((t) => t.name === name)!, tail(g.stdout), d);
        saveWords(id, d);
        o.poke();
      } catch (e) {
        if (d.signal.aborted) return;
        const j = rowOf(id)?.job;
        const c = j?.checking;
        let tip: string | undefined;
        if (c) try { tip = await git(dir, ['rev-parse', 'HEAD'], d, { noSignal: true }); } catch { /* a failed read counts as not before */ }
        if (c && tip !== c.before) throw e; // red or unchecked code is on the tip: no merge may go on top of it
        if (j && name) d.save({ job: { merged: j.merged.filter((n) => n !== name), notMerged: [...j.notMerged, { name, why: `merge failed: ${String((e as Error).message).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6).join(' ')}` }], checking: undefined } }); // more than the first line: the files that changed stand below it
        o.poke();
      }
    }
    saveWords(id, d);
    o.poke();
    const run = rowOf(id);
    if (!run?.job || !canAutoLand(run)) return;
    const release = o.claim(run.job.repo);
    if (!release) return;
    try {
      const ends = Object.fromEntries(run.tasks.map((t) => [t.name, o.endOf(t.sessionId)]));
      await autoLand(run.job, ends, d);
    } finally { release(); }
  }

  /** `retry`: only the answer path sets it; a lane that held the claim kicks again after its release. */
  function kick(id: string, retry = false): void {
    const run = rowOf(id);
    if (!run?.job?.runBranch || !lanePhase(run.phase)) return;
    const release = o.claim(run.job.folder);
    if (!release) { if (retry) again.add(id); return; } // the running lane re-reads after each step
    o.spawn(id, () => { release(); if (again.delete(id)) kick(id, true); }, () => drain(id));
  }

  return {
    kick,
    forTask(run, name, signal) {
      const job = run.job;
      const t = job?.tasks.find((x) => x.name === name);
      if (!job?.runBranch || !t || settled(job, name)) return {};
      const files = t.files ? { files: t.files } : {};
      const id = run.id;
      if (t.basedOn) {
        if (job.fix?.[name]?.state !== 'fixing') return files;
        return { ...files, before: () => refreshTask(() => rowOf(id)!.job!, t as ParallelJobTask, AbortSignal.any([signal, o.deps(id).signal]), o.deps(id)) };
      }
      return {
        ...files,
        ready: () => { const row = rowOf(id); return !!row && waitsOn(row, name, o.endOf).length === 0; },
        before: async () => {
          const d = o.deps(id);
          const based = await catchUp(() => rowOf(id)!.job!, t as ParallelJobTask, AbortSignal.any([signal, d.signal]), d);
          const cur = rowOf(id)?.job;
          if (cur) d.save({ job: { tasks: cur.tasks.map((x) => (x.name === name ? { ...x, basedOn: based } : x)) } });
        },
      };
    },
  };
}
