import { slotsNow, type JobSettings, type MachineSample } from './job-limits.js';
import { filesOverlap } from './job-files.js';

export class JobCancelled extends Error {}

export interface Job<T> { id?: string; name: string; weight?: number; group?: string; files?: string[]; ready?: () => boolean; ahead?: boolean; auto?: () => boolean; signal?: AbortSignal; work: () => Promise<T> }
export interface JobView { id: string; name: string; weight: number; group?: string; since: number; why?: string }
export interface JobState { slots: number; running: JobView[]; waiting: JobView[]; limiting?: string; busy?: { cpuPct: number; freeGb: number }; ask?: { id: string; words: string } }
export interface JobQueue { add<T>(j: Job<T>): Promise<T>; answer(id: string, a: 'start' | 'wait'): boolean; state(): JobState; poke(): void; close(): void }

const TICK_MS = 5000;

interface Entry {
  view: JobView;
  files?: string[];
  ready?: () => boolean;
  auto?: () => boolean;
  allowed: boolean;
  taken: number;
  begin(): void;
  cancel(): void;
}

const everyTimer = (ms: number, f: () => void): (() => void) => {
  const t = setInterval(f, ms);
  t.unref();
  return () => clearInterval(t);
};

export function createJobQueue(o: { limits: () => JobSettings; sample: () => MachineSample; every?: (ms: number, f: () => void) => () => void }): JobQueue {
  const waiting: Entry[] = [];
  const running: Entry[] = [];
  let ask: { id: string; words: string } | undefined;
  let waitAll = false;
  let closed = false;
  let pumping = false;
  let again = false;
  let counter = 0;

  function once() {
    if (ask && (!waiting.some((e) => e.view.id === ask!.id) || waiting.find((e) => e.view.id === ask!.id)?.auto?.())) ask = undefined;
    const limits = o.limits();
    const cur = slotsNow(limits, o.sample());
    if (!cur.busy) { ask = undefined; waitAll = false; }
    let used = running.reduce((n, e) => n + e.taken, 0);
    const snapshot = [...waiting];
    for (const e of snapshot) delete e.view.why;
    for (const e of snapshot) {
      if (e.ready && !e.ready()) { e.view.why = 'for the tasks it needs'; continue; }
      const other = e.files ? running.find((r) => r.files && filesOverlap(e.files!, r.files)) : undefined;
      if (other) { e.view.why = `for ${other.view.name} (same files)`; continue; }
      const cap = e.view.group === undefined ? undefined : limits.groups[e.view.group];
      if (cap !== undefined && running.filter((r) => r.view.group === e.view.group).length >= cap) { e.view.why = `${e.view.group} runs ${cap} at a time`; continue; }
      const taken = Math.min(e.view.weight, cur.slots);
      if (used + taken > cur.slots) {
        // The slots are full for this entry and every one after it (the loop stops here).
        for (const r of snapshot.slice(snapshot.indexOf(e))) r.view.why = `for a free slot (${used} of ${cur.slots} in use)`;
        break;
      }
      if (cur.busy && !e.allowed && !e.auto?.()) {
        e.view.why = `machine busy (CPU ${cur.busy.cpuPct} %, ${cur.busy.freeGb.toFixed(1)} GB free)`;
        if (!ask && !waitAll) ask = { id: e.view.id, words: `Machine busy (CPU ${cur.busy.cpuPct} %, ${cur.busy.freeGb.toFixed(1)} GB free). Start ${e.view.name} now?` };
        continue;
      }
      waiting.splice(waiting.indexOf(e), 1);
      e.taken = taken;
      running.push(e);
      used += taken;
      e.begin();
    }
  }

  // Not re-entrant: work may call add, which pumps again, so a flag plus a repeat.
  function pump() {
    if (closed) return;
    if (pumping) { again = true; return; }
    pumping = true;
    try {
      do { again = false; once(); } while (again && !closed);
    } finally { pumping = false; }
  }

  const stopTick = (o.every ?? everyTimer)(TICK_MS, pump);

  return {
    add<T>(j: Job<T>): Promise<T> {
      if (closed || j.signal?.aborted) return Promise.reject(new JobCancelled());
      const id = j.id ?? `job${++counter}`;
      return new Promise<T>((resolve, reject) => {
        const leave = () => j.signal?.removeEventListener('abort', onAbort);
        const entry: Entry = {
          view: { id, name: j.name, weight: j.weight ?? 1, since: Date.now(), ...(j.group === undefined ? {} : { group: j.group }) },
          files: j.files,
          ready: j.ready,
          auto: j.auto,
          allowed: false,
          taken: 0,
          begin: () => {
            leave();
            let p: Promise<T>;
            try { p = j.work(); } catch (e) { p = Promise.reject(e); }
            // Free the slot before the caller hears, so it sees the queue as the end left it.
            const ended = () => { running.splice(running.indexOf(entry), 1); pump(); };
            p.then(
              (v) => { ended(); resolve(v); },
              (e) => { ended(); reject(e); },
            );
          },
          cancel: () => { leave(); reject(new JobCancelled()); },
        };
        function onAbort() {
          const i = waiting.indexOf(entry);
          if (i < 0) return;
          waiting.splice(i, 1);
          entry.cancel();
          pump();
        }
        j.signal?.addEventListener('abort', onAbort);
        if (j.ahead) waiting.unshift(entry);
        else waiting.push(entry);
        pump();
      });
    },

    answer(id, a) {
      if (!ask || ask.id !== id) return false;
      if (a === 'start') {
        const e = waiting.find((w) => w.view.id === id);
        if (e) e.allowed = true;
      } else waitAll = true;
      ask = undefined;
      pump();
      return true;
    },

    state() {
      const cur = slotsNow(o.limits(), o.sample());
      return {
        slots: cur.slots,
        running: running.map((e) => e.view),
        waiting: waiting.map((e) => e.view),
        ...(cur.limiting === undefined ? {} : { limiting: cur.limiting }),
        ...(cur.busy ? { busy: cur.busy } : {}),
        ...(ask ? { ask } : {}),
      };
    },

    poke: pump,

    close() {
      if (closed) return;
      closed = true;
      stopTick();
      ask = undefined;
      for (const e of waiting.splice(0)) e.cancel();
    },
  };
}
