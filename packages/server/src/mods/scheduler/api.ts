// The routes under /api/cron (W32 S2b): list, create, update, remove, run now, pause, resume, with the save checks.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { isNetworkForm } from '../../loop/paths.js';
import { projectFolderWords, rootFolderWords } from '../../session.js';
import type { SchedulerHost } from '../../scheduler-host.js';
import { checkJob, live, problemOf, type Job } from './jobs.js';
import { scanPrompt } from './scan.js';
import { nextAfter, parseSchedule } from './schedule.js';
import { allowScript, dropAllowed, saveAllowed, scriptProblem, scriptWords, setPaused } from './scripts.js';

/** The jobs file as the scheduler reads and writes it. Each call reads the file as it is now. */
export interface JobBook { read(): Job[]; write(jobs: Job[]): void }
/** `by: 'agent'` is set only by the agent's tool, never read from `body`. */
export interface CronReq { method: string; /** The path after /api/cron/, '' for the list. */ sub: string; body: Record<string, unknown>; by?: 'agent'; /** The agent's chat; set only by its tool, like `by`. */ from?: string }
export interface CronReply { status: number; body: unknown }
export type CronHandler = (req: CronReq) => Promise<CronReply> | CronReply;
/** What the server may add to the host for the checks that need its model lists and key store. Without them the check is skipped. */
export interface CronChecks {
  /** The saved-key test of the redactor. */
  has?(s: string): boolean;
  /** Words when the provider, model or effort is unknown (as `strict` in `create`), or when `needPrice` and the model has no price. */
  checkModel?(job: { provider?: string; model?: string; effort?: string }, needPrice: boolean): string | undefined;
}

const NETWORK_WORDS = 'Reins does not open network folders typed here. Use Open a project folder.';
const bad = (error: string, status = 400): CronReply => ({ status, body: { error } });
const MODEL_KEYS = ['provider', 'model', 'effort', 'autoApprove'] as const; // the user's alone: an agent never sees, sets or clears them

function folderWords(cwd: string, dir: string): string | undefined {
  const root = rootFolderWords(cwd);
  if (root) return root;
  if (isNetworkForm(cwd)) return NETWORK_WORDS;
  if (cwd.includes('\0') || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return 'Not saved: the folder is not there.';
  return projectFolderWords(cwd, dir);
}

/** The first time a schedule fires, from now. */
function firstAt(text: string, now: number): { at: number } | { error: string } {
  const s = parseSchedule(text, now);
  if ('error' in s) return s;
  if ('once' in s) return { at: s.once };
  if ('every' in s) return { at: now + s.every };
  const at = nextAfter(s, now);
  return at === undefined ? { error: 'That schedule never runs.' } : { at };
}

/** `runNow(id)`: fires a job now, outside its schedule; the chat id (a script has none), or the words why not. `stopScript(id)`: ends the job's script, if one goes. */
export function cronApi(host: SchedulerHost, book: JobBook, runNow: (id: string) => Promise<{ sessionId?: string } | { error: string }>, stopScript: (id: string) => void = () => undefined): CronHandler {
  const { has = () => false, checkModel } = host as SchedulerHost & CronChecks;
  const num = (k: string): number => (typeof host.setting(k) === 'number' ? (host.setting(k) as number) : 0);

  /** Create (no `old`) or update: the merged fields through every save check. */
  function save(req: CronReq, old?: Job): CronReply {
    const by = req.by ?? 'user';
    if (by === 'agent' && old && old.by !== 'agent') return bad('Not saved: the agent can change only jobs it made.');
    if (by === 'agent' && old?.autoApprove === true) return bad('Not saved: that job approves everything. Only a person can change it.');
    if (by === 'agent' && old?.script !== undefined) return bad('Not saved: that job runs a script. Only a person can change it.');
    // An update starts from what the job has; a new prompt drops the playbook or the script, and the other way round. An agent never sees or sets the model fields.
    const base: Record<string, unknown> = old ? Object.fromEntries(Object.entries(old).filter(([k, v]) => ['name', 'schedule', 'prompt', 'playbook', 'script', 'maxMinutes', 'role', 'cwd', 'capUsd', 'deliver', 'catchUp', 'graceMinutes', 'repeat', 'paused', ...(by === 'agent' ? [] : MODEL_KEYS)].includes(k) && v !== undefined)) : {};
    if (base.repeat === 0) base.repeat = 1;   // used up: an edit gives it one more run, not a refusal and not a run for ever
    const drops = { prompt: ['playbook', 'script', 'maxMinutes'], playbook: ['prompt', 'script', 'maxMinutes'], script: ['prompt', 'playbook', 'role', 'capUsd', ...MODEL_KEYS] };
    for (const [k, gone] of Object.entries(drops)) if (req.body[k] !== undefined) for (const g of gone) delete base[g];
    const merged: Record<string, unknown> = { ...base, ...req.body, by };
    // A user clears a field by sending it null or empty. An agent's null stays and is refused, so it cannot clear its cap.
    if (by !== 'agent') for (const k of ['capUsd', 'maxMinutes', ...MODEL_KEYS]) if (merged[k] === null || merged[k] === '') delete merged[k];
    const checked = checkJob(merged, { has, capMax: num('cron.capUsd') });
    if ('error' in checked) return bad(checked.error);
    const job = checked.job;
    const now = host.now();
    const when = old && job.schedule === old.schedule ? { at: old.nextAt } : firstAt(job.schedule, now);
    if ('error' in when) return bad(`Not saved: ${when.error}`);
    const folder = folderWords(job.cwd, host.dir);
    if (folder) return bad(folder);
    const noScript = job.script === undefined ? undefined : scriptWords(job.script);
    if (noScript) return bad(`Not saved: ${noScript}`);
    if (by === 'agent' && (job.prompt || job.playbook)) {
      const hit = scanPrompt(job.prompt ?? job.playbook!);
      if (hit) return bad(hit);
    }
    const kept = old && by === 'agent' ? Object.fromEntries(MODEL_KEYS.flatMap((k) => (old[k] === undefined ? [] : [[k, old[k]]]))) : {};
    const withModel = { ...job, ...kept };
    const words = job.script !== undefined ? undefined : checkModel?.(withModel, !!(withModel.capUsd ?? (num('cron.capUsd') || undefined)));
    if (words) return bad(`Not saved: ${words}`);
    const next: Job = { ...withModel, deliver: job.deliver ?? old?.deliver ?? ((host.setting('cron.deliver') as string[] | undefined) ?? []), paused: job.paused ?? old?.paused ?? false, by: old?.by ?? by, id: old?.id ?? randomBytes(6).toString('hex'), nextAt: when.at, runs: old?.runs ?? [], ...((old ? old.from : req.from) ? { from: old ? old.from : req.from } : {}), ...(old?.lastFire ? { lastFire: old.lastFire } : {}), ...(old?.ended && job.schedule === old.schedule ? { ended: true } : {}) };
    const all = book.read().filter((j) => j.id !== next.id);
    // Only a person's save gets here for a script job; an agent's never touches what was allowed.
    const notKept = by === 'agent' ? undefined : saveAllowed(host.dir, old, next, req.body, [...all.map((j) => j.id), next.id]);
    if (notKept) return bad(`Not saved: ${notKept}`);
    if (next.paused) stopScript(next.id);
    book.write([...all, next].sort((a, b) => a.nextAt - b.nextAt));
    return { status: 200, body: { job: next } };
  }

  return async (req) => {
    const [id, act, ...more] = req.sub.split('/').filter(Boolean);
    const jobs = book.read();
    const old = jobs.find((j) => j.id === id);
    if (!id) {
      // `gone`: the run's chat was deleted (the page then says so instead of offering Open or Watch).
      const seen = (r: Job['runs'][number]) => (r.sessionId && !(host.hasChat ? host.hasChat(r.sessionId) : host.chatState(r.sessionId)) ? { ...r, gone: true } : r);
      const problem = problemOf(host.dir);
      // `changed`: a script job that waits for a person to allow it, so the page shows Allow.
      const changed = (j: Job) => (j.script !== undefined && scriptProblem(host.dir, j)?.changed ? { changed: true } : {});
      if (req.method === 'GET') return { status: 200, body: { jobs: jobs.map((j) => { const runs = j.runs.map(seen); return { ...j, runs, last: runs.at(-1), ...changed(j) }; }), tray: host.setting('desktop.tray') !== false, autoApprove: host.setting('autoApprove') === true, ...(problem ? { problem: host.redact?.(problem) ?? problem } : {}) } };
      return req.method === 'POST' ? save(req) : bad('Not found.', 404);
    }
    if (more.length) return bad('Not found.', 404);
    if (!old) return bad('There is no such job.', 404);
    if (!act) {
      if (req.method === 'PUT') return save(req, old);
      if (req.method === 'DELETE') {
        // Or the same row put back in jobs.json would run again.
        const notDropped = dropAllowed(host.dir, id);
        if (notDropped && old.script !== undefined) return bad(`Not removed: ${notDropped}`);
        book.write(jobs.filter((j) => j.id !== id));
        stopScript(id);
        // Nothing watches a run without its job (time limit, result, its own approve-all rule), so it ends here. A run that deletes its own job goes on, without that rule.
        for (const r of old.runs) if (live(r) && r.sessionId) {
          if (r.sessionId !== req.from) host.stop(r.sessionId);
          host.release?.(r.sessionId);
        }
        return { status: 200, body: { ok: true } };
      }
      return bad('Not found.', 404);
    }
    if (req.method !== 'POST') return bad('Not found.', 404);
    // A job that approves everything starts only when a person says so (Run now or Resume), never the agent.
    if (req.by === 'agent' && old.autoApprove === true && (act === 'run' || act === 'resume')) return bad('Not done: that job approves everything. A person must start it.');
    if (req.by === 'agent' && old.script !== undefined && act !== 'pause') return bad('Not done: that job runs a script. A person must start it.');
    if (act === 'run') {
      const made = await runNow(id);
      return 'error' in made ? bad(made.error) : { status: 200, body: { ok: true, ...(made.sessionId ? { sessionId: made.sessionId } : {}) } };
    }
    // `allow`: a person has looked at a script that changed, and it may run as it is now.
    const allow = act === 'allow' && old.script !== undefined;
    if (act === 'pause' || act === 'resume' || allow) {
      if (act === 'resume' && old.ended) return bad('This job has ended. Make a new one.');
      const refused = (no: string) => bad(`Not done: ${no[0]!.toLowerCase()}${no.slice(1)}`);
      const no = allow ? scriptWords(old.script!) : act === 'resume' && old.script !== undefined ? scriptProblem(host.dir, old)?.why : undefined;
      if (no) return refused(no);
      // A resumed repeat starts from now, so the time it sat paused is not counted as missed. Allow does the same for a one-time job whose time passed.
      // A job that has ended stays so: Allow is for its Run now.
      const s = act !== 'pause' && !old.ended ? parseSchedule(old.schedule, host.now(), true) : undefined;
      const at = !s || 'error' in s ? undefined : !('once' in s) ? firstAt(old.schedule, host.now()) : allow && old.nextAt < host.now() ? { at: host.now() } : undefined;
      const job: Job = { ...old, paused: act === 'pause', ...(at && 'at' in at ? { nextAt: at.at } : {}) };
      const notKept = job.script === undefined ? undefined : allow ? allowScript(host.dir, job, jobs.map((j) => j.id)) : setPaused(host.dir, job.id, job.paused, at && 'at' in at ? at.at : undefined);
      if (notKept) return refused(notKept);
      book.write(jobs.map((j) => (j.id === id ? job : j)));
      if (act === 'pause') stopScript(id);
      return { status: 200, body: { job } };
    }
    return bad('Not found.', 404);
  };
}
