import fs from 'node:fs';
import path from 'node:path';
import type { SchedulerHost } from '../../scheduler-host.js';
import { clip } from '../discord/render.js';
import type { JobBook } from './api.js';
import { deliver } from './deliver.js';
import { addRun, day, decide, live, setTickProblem, waiting, type Job, type Run } from './jobs.js';
import { heldBack, scriptProblem, setPaused, useTime } from './scripts.js';

const CLOSED = 'Reins closed during the run';
const SCRIPT_MINUTES = 10; // a script's time limit when its job gives none
const SAID = 300; // how much of a script's output its row keeps
const ASLEEP = 60_000; // the short watch looks every second: a gap this long means the PC slept

/** The daily sweep's part: files under <home>/cron/output/<job>/ older than `days` go. */
export function pruneOutput(dir: string, now: number, days = 14): void {
  const out = path.join(dir, 'cron', 'output');
  for (const job of fs.existsSync(out) ? fs.readdirSync(out) : []) {
    const d = path.join(out, job);
    try { for (const f of fs.readdirSync(d)) if (now - fs.statSync(path.join(d, f)).mtimeMs > days * 24 * 60 * 60 * 1000) fs.rmSync(path.join(d, f), { force: true }); } catch { /* not a folder, or in use */ }
  }
}

/** What one tick does (spec D3): watch the runs that go, then fire what is due. One tick at a time. */
export function createRunner(host: SchedulerHost, book: JobBook) {
  const clock = new Map<string, { at: number; waited: number }>(); // per chat, for cron.maxMinutes: time waiting on the user is not counted
  let beat: number | undefined; // the short watch's last look (a tick alone is too far apart to tell sleep by)
  let busy: Promise<void> | undefined;
  const scripts = new Map<string, AbortController>(); // the scripts that go, by job

  const limit = (key: string): number => { const v = host.setting(key); return typeof v === 'number' && v > 0 ? v : 0; }; // 0 = none
  // Changes one job as the file has it now: the page or a tool may have written since this tick began.
  const patch = (id: string, fn: (j: Job) => Job): Job | undefined => {
    const all = book.read();
    const i = all.findIndex((j) => j.id === id);
    if (i < 0) return undefined;
    const out = fn(all[i]!);
    all[i] = out;
    book.write(all);
    return out;
  };
  const patchRun = (id: string, at: number, change: Partial<Run>) => patch(id, (j) => ({ ...j, runs: j.runs.map((r) => (r.at === at ? { ...r, ...change } : r)) }));
  // What a run with no chat still has to write: nothing else looks at such a run again, so a write that failed (jobs.json was locked) is tried at each look.
  const owed = new Map<string, () => void>();
  const keyOf = (job: Job, row: Run) => `${job.id}:${row.at}`;
  const write = (key: string, fn: () => void): void => { try { fn(); owed.delete(key); } catch (e) { owed.set(key, fn); failed(e); } };
  const settle = (): void => { for (const [key, fn] of [...owed]) write(key, fn); };
  // A delivery costs only itself. It throws only when jobs.json cannot be read or written: a script's is tried again then, and `delivered` on the row keeps it to one send.
  const send = (job: Job, run: Run, text?: string): void => {
    void deliver(job, run, host, { mods: host.mods, redact: host.redact }, text).catch(() => { if (job.script !== undefined) owed.set(`${keyOf(job, run)}:send`, () => send({ ...job, from: undefined }, run, text)); }); // the chat that made it was told the first time
  };
  const end = (job: Job, run: Run, change: Partial<Run>, text?: string, move: Partial<Job> = {}) => {
    const row = { ...run, ...change, endedAt: host.now() };
    const save = () => {
      const j = patch(job.id, (x) => ({ ...x, ...move, runs: x.runs.map((r) => (r.at === run.at ? { ...r, ...change, endedAt: row.endedAt } : r)) }));
      if (run.sessionId) host.release?.(run.sessionId); // the job's own approval rule holds for its run only
      // A script's output goes where it was allowed to go at the start, not where jobs.json says by now.
      if (j) send(job.script === undefined ? j : { ...j, deliver: job.deliver }, row, text);
    };
    if (run.sessionId) return save(); // the watch looks at a chat again
    const key = keyOf(job, run);
    if (!owed.has(key)) write(key, save); // else its real end is kept already
  };
  // A row for a run that never got a chat (a skip, a miss, a failure before the start).
  const book1 = (job: Job, move: Partial<Job>, row: Run) => {
    const j = patch(job.id, (x) => addRun({ ...x, ...move }, row));
    if (j) send(j, row);
  };

  function watch(): void {
    settle();
    const now = host.now();
    const maxMs = limit('cron.maxMinutes') * 60_000;
    if (beat !== undefined && now - beat > ASLEEP) { // time asleep is not run time
      for (const t of clock.values()) { t.waited += now - t.at; t.at = now; }
      beat = now;
    }
    for (const job of book.read()) for (const run of job.runs) {
      const sid = run.sessionId;
      if (!live(run) || !sid) continue; // no chat id yet: the start is still going
      const st = host.chatState(sid);
      if (!st) { end(job, run, { status: 'failed', why: 'The chat is gone.' }); continue; }
      const t = clock.get(sid) ?? { at: run.at, waited: 0 };
      if (st.status === 'waiting') t.waited += now - t.at;
      t.at = now;
      clock.set(sid, t);
      if (st.status === 'idle') {
        if (st.cut) { end(job, run, { status: 'stopped', why: 'Reins stopped before it ended.', costUsd: st.costUsd }); clock.delete(sid); continue; }
        end(job, run, st.failed ? { status: 'failed', why: 'The model stopped with an error.', costUsd: st.costUsd } : { status: 'done', costUsd: st.costUsd });
        clock.delete(sid);
        continue;
      }
      if (st.status === 'waiting' && st.question && (st.question.kind === 'usd' || st.question.kind === 'budget')) {
        host.stop(sid);
        end(job, run, { status: 'stopped', why: `hit its limit (${st.question.line})`, costUsd: st.costUsd });
        continue;
      }
      if (maxMs > 0 && now - run.at - t.waited > maxMs) {
        host.stop(sid);
        end(job, run, { status: 'stopped', why: `ran over ${limit('cron.maxMinutes')} minutes`, costUsd: st.costUsd });
        continue;
      }
      if (st.status === 'waiting' && run.status !== 'needs-you') {
        const j = patchRun(job.id, run.at, { status: 'needs-you', why: st.question?.line });
        if (j) send(j, { ...run, status: 'needs-you', why: st.question?.line });
      } else if (st.status === 'running' && run.status === 'needs-you') patchRun(job.id, run.at, { status: 'running', why: undefined });
    }
  }

  // The run row goes to the file before the chat starts: a crash during a fire never fires it twice.
  async function launch(job: Job, move: Partial<Job>, caughtUp?: boolean, scheduled?: boolean): Promise<{ sessionId?: string } | { error: string }> {
    const now = host.now();
    if (!fs.statSync(job.cwd, { throwIfNoEntry: false })?.isDirectory()) {
      const why = 'The folder is gone.';
      book1(job, move, { at: now, endedAt: now, status: 'failed', why });
      return { error: why };
    }
    const no: ReturnType<typeof scriptProblem> = job.script === undefined ? undefined : host.runScript ? scriptProblem(host.dir, job) : { why: 'This Reins cannot run scripts.' };
    // A changed script waits for a person. The run it did not get is still to come, so it uses no repeat and does not end the job.
    const unused: Partial<Job> = { paused: true, repeat: job.repeat, ended: job.ended };
    if (no) {
      if (no.changed) setPaused(host.dir, job.id, true);
      // A file that could not be read uses no repeat and ends only a job that has no next time.
      const held: Partial<Job> = no.unread ? { ...move, repeat: job.repeat, ...(move.ended && move.nextAt !== job.nextAt ? { ended: false } : {}) } : { ...move, ...(no.changed ? unused : {}) };
      book1(job, held, { at: now, endedAt: now, status: 'failed', why: no.why });
      return { error: no.why };
    }
    if (scheduled && job.script !== undefined) useTime(host.dir, job.id, move.ended ? null : move.nextAt!, 1);
    const row: Run = { at: now, status: 'running', ...(caughtUp ? { caughtUp: true } : {}) };
    const saved = patch(job.id, (x) => addRun({ ...x, ...move }, row));
    if (!saved) return { error: 'No such job.' };
    if (saved.script !== undefined) {
      // Checked again just before the start: the file or the job may have changed since.
      // ponytail: the program opens the file by its path, so a write in the moment between this and that open is run. Running a private copy would close it, and break a script that looks for its own folder.
      const late = scriptProblem(host.dir, saved);
      if (late) {
        end(saved, row, { status: 'failed', why: late.why }, undefined, late.changed ? unused : {});
        if (late.changed) {
          setPaused(host.dir, job.id, true);
          if (scheduled) useTime(host.dir, job.id, job.nextAt, -1);
        }
        return { error: late.why };
      }
      startScript(saved, row);
      return {};
    }
    let made: { sessionId: string } | { error: string };
    try { made = await host.startChat(saved as unknown as Record<string, unknown>); } catch (e) { made = { error: e instanceof Error ? e.message : String(e) }; }
    if ('error' in made) { end(saved, row, { status: 'failed', why: made.error }); return made; }
    clock.set(made.sessionId, { at: now, waited: 0 });
    patchRun(job.id, now, { sessionId: made.sessionId });
    return made;
  }

  /** Not waited for: a script that takes long holds no other job. Its row is live like a chat's, and `recover` ends the row of one that a close cut. */
  function startScript(job: Job, row: Run): void {
    const ac = new AbortController();
    scripts.set(job.id, ac);
    const minutes = Math.min(job.maxMinutes ?? SCRIPT_MINUTES, limit('cron.maxMinutes') || Infinity);
    void host.runScript!({ file: job.script!, cwd: job.cwd, ms: minutes * 60_000, signal: ac.signal }).catch((e: unknown) => ({ ok: false, text: '', why: e instanceof Error ? e.message : String(e) })).then((r) => {
      if (scripts.get(job.id) === ac) scripts.delete(job.id);
      if (ac.signal.reason === CLOSED) return;
      const text = r.text.trim();
      const said = text ? { said: r.ok ? clip(text, SAID) : text.slice(-SAID).replace(/^[\udc00-\udfff]/, '') } : {};
      // The person paused it, so nobody has to be told.
      if (ac.signal.aborted) { const endedAt = host.now(); return write(keyOf(job, row), () => void patchRun(job.id, row.at, { status: 'stopped', why: 'The job was paused.', endedAt, ...said })); }
      end(job, row, { status: r.ok ? 'done' : 'failed', ...(r.why ? { why: r.why } : {}), ...said }, r.text);
    }).catch(failed);
  }

  async function fire(): Promise<void> {
    for (const id of book.read().map((j) => j.id)) {
      const job = book.read().find((j) => j.id === id);
      if (!job) continue;
      const now = host.now();
      const d = decide(job, now);
      if (!d.fire && !d.row) continue;
      // jobs.json says this script is due; what a person allowed has the last word.
      const back = job.script === undefined ? undefined : heldBack(host.dir, id, now);
      if (back) { patch(id, (j) => ({ ...j, ...back })); continue; }
      const move: Partial<Job> = { nextAt: d.nextAt, ...(d.ended ? { ended: true } : {}), ...(d.lastFire !== undefined ? { lastFire: d.lastFire } : {}), ...(d.repeat !== undefined ? { repeat: d.repeat } : {}) };
      if (d.row) {
        if (job.script !== undefined) useTime(host.dir, id, d.ended ? null : d.nextAt, 0);
        book1(job, move, { at: now, endedAt: now, status: 'missed', count: d.row.count });
        continue;
      }
      // A skipped time is not a run: it uses no repeat. With no next time (a one-time job) `nextAt` stays where it was.
      const last = d.nextAt === job.nextAt;
      const skip = (why: string, m: Partial<Job> = { nextAt: d.nextAt, lastFire: d.lastFire, ...(last ? { ended: true } : {}) }) => book1(job, m, { at: now, endedAt: now, status: 'skipped', why });
      if (job.runs.some(live)) { skip('the last run is still going'); continue; }
      const dayMax = job.script === undefined ? limit('cron.dayUsd') : 0; // a script costs nothing
      if (dayMax > 0) {
        const spent = book.read().flatMap((j) => j.runs).filter((r) => day(r.at) === day(now)).reduce((n, r) => n + (r.costUsd ?? 0), 0);
        if (spent >= dayMax - 1e-9) {
          const why = `today's $${dayMax} for scheduled runs is used`;
          // A one-time job has no other time: it stays due, said once, and runs when the limit allows.
          if (!last) skip(why); else if (!waiting(job)) skip(`${why}, so it runs when the limit allows`, {});
          continue;
        }
      }
      const most = limit('cron.maxRunning');
      if (most > 0 && book.read().flatMap((j) => j.runs).filter(live).length >= most) continue; // waits for the next tick, still inside its grace
      await launch(job, move, d.caughtUp, true);
    }
  }

  const failed = (e: unknown) => {
    const words = `Jobs are not running: ${e instanceof Error ? e.message : String(e)}`;
    setTickProblem(host.dir, host.redact?.(words) ?? words);
  };
  const tick = (): Promise<void> => (busy ??= (async () => { watch(); await fire(); })().then(() => setTickProblem(host.dir, undefined), failed).finally(() => { busy = undefined; }));

  /** A timer or the server's start calls these bare: a throw there would end the server. */
  const said = (fn: () => void) => (): void => { try { fn(); } catch (e) { failed(e); } };

  return {
    tick,
    /** The short timer's look: it also keeps the beat that shows a PC's sleep. */
    watch: said(() => { watch(); beat = host.now(); }),
    /** At start: a run still going whose chat is idle or gone was cut by a close. */
    recover: said(() => {
      settle();
      for (const job of book.read()) for (const run of job.runs) {
        if (!live(run)) continue;
        const st = run.sessionId ? host.chatState(run.sessionId) : undefined;
        // A run park cut is an item to resume, not a failure (W48).
        if (!st || st.status === 'idle') end(job, run, st?.cut ? { status: 'stopped', why: 'Reins stopped before it ended.', costUsd: st.costUsd } : { status: 'failed', why: CLOSED, costUsd: st?.costUsd });
      }
    }),
    /** Ends the job's script, if one goes: the job was paused or removed. */
    stopScript(id: string): void { scripts.get(id)?.abort(); },
    /** The scheduler stops: so does every script. */
    stop(): void { for (const ac of scripts.values()) ac.abort(CLOSED); },
    /** Fires one job now, outside its schedule (its next time stays). The chat id (a script has none), or the words why not. */
    async runNow(id: string): Promise<{ sessionId?: string } | { error: string }> {
      const job = book.read().find((j) => j.id === id);
      if (!job) return { error: 'No such job.' };
      if (job.runs.some(live)) return { error: 'The last run is still going.' };
      return launch(job, waiting(job) ? { ended: true } : {}); // this is the run it waited for
    },
  };
}
