// The wave: which task waits on what, the report words, and the merge lane that lands each finished task into the run branch and checks it.
import { filesOverlap } from './job-files.js';
import { tail } from './parallel-fix.js';
import { autoLand, catchUp, checkIn, git, landTask, last20, refreshTask, tidyRun, undoTask } from './parallel-run.js';
import type { ParallelJob, ParallelJobTask, RunDeps } from './parallel-run.js';
import type { RunSpec } from './parallel.js';
import type { ParallelRow, Store } from './store.js';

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

export interface Wave {
  kick(runId: string): void;
  forTask(run: ParallelRow, name: string, signal: AbortSignal): { files?: string[]; ready?: () => boolean; before?: () => Promise<void> };
}

export function createWave(o: {
  store: Store; deps: (id: string) => RunDeps; endOf(sessionId: string): string | undefined; ended(sessionId: string): boolean;
  unstarted(run: ParallelRow): string[]; claim(key: string): (() => void) | undefined; spawn(id: string, release: () => void, work: () => Promise<void>): void; poke(): void;
}): Wave {
  const rowOf = (id: string) => o.store.listParallel().find((r) => r.id === id);
  const sessionOf = (run: ParallelRow, name: string) => run.tasks.find((t) => t.name === name)?.sessionId;
  const lanePhase = (p: string | undefined) => p === 'running' || p === 'failed' || p === 'interrupted';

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
          const next = job.tasks.find((t) => { const sid = sessionOf(run, t.name); return sid !== undefined && o.ended(sid) && !settled(job, t.name); });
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
          d.save({ job: { checking: undefined, ...(g.flaky?.length ? { flaky: { ...fresh.flaky, [name]: g.flaky } } : {}), ...(g.accepted && Object.keys(g.accepted).length ? { accepted: { ...fresh.accepted, ...g.accepted } } : {}) } });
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
        if (j && name) d.save({ job: { merged: j.merged.filter((n) => n !== name), notMerged: [...j.notMerged, { name, why: `merge failed: ${String((e as Error).message).split('\n')[0]}` }], checking: undefined } });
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

  return {
    kick(id) {
      const run = rowOf(id);
      if (!run?.job?.runBranch || !lanePhase(run.phase)) return;
      const release = o.claim(run.job.folder);
      if (!release) return; // the running lane re-reads after each step
      o.spawn(id, release, () => drain(id));
    },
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
