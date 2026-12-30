import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { logLine } from '../../server-log.js';
import { graceOf,nextAfter, parseSchedule, periodOf, wallText } from './schedule.js';

export type RunStatus = 'running' | 'done' | 'failed' | 'stopped' | 'needs-you' | 'skipped' | 'missed';
export interface Run { at: number; endedAt?: number; sessionId?: string; status: RunStatus; costUsd?: number; why?: string; count?: number; delivered?: string[]; caughtUp?: boolean; /** A script run has no chat: a piece of what it printed. */ said?: string }
export interface Job {
  id: string; name: string; schedule: string; prompt?: string; playbook?: string; cwd: string;
  /** A script file to run instead of a chat, with no model. Only a person sets it. `maxMinutes`: its time limit (10 when not set). */
  script?: string; maxMinutes?: number;
  provider?: string; model?: string; effort?: string; role?: string; capUsd?: number; autoApprove?: boolean; deliver: string[];
  catchUp?: boolean; graceMinutes?: number; repeat?: number; paused: boolean; ended?: boolean;
  by: 'user' | 'agent'; nextAt: number; lastFire?: string; runs: Run[];
  /** The chat the agent made the job in: a failed run is said there. */
  from?: string;
}
// What a user or the agent may send; the server adds id, nextAt, runs.
export type JobInput = Omit<Job, 'id' | 'deliver' | 'paused' | 'nextAt' | 'runs' | 'lastFire' | 'ended' | 'from'> & { deliver?: string[]; paused?: boolean };

// W58: what the Schedule page says is wrong, by Reins folder. A broken file stays said until a restart; a tick's words go with a good tick.
// Kept here and not in the API: the server reads the jobs too, and whoever reads first moves the broken file.
const broken = new Map<string, string>();
const tickBad = new Map<string, string>();
export const problemOf = (dir: string): string | undefined => [broken.get(dir), tickBad.get(dir)].filter(Boolean).join(' ') || undefined;
export function setTickProblem(dir: string, words: string | undefined): void {
  if (words === undefined) { tickBad.delete(dir); return; }
  if (tickBad.get(dir) === words) return;
  tickBad.set(dir, words);
  logLine(dir, words);
}

const file = (dir: string): string => join(dir, 'cron', 'jobs.json');

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** What the runner reads from a job without looking: one that lacks it would stop every job after it. */
const usable = (j: unknown): boolean => isObject(j) && typeof j.id === 'string' && typeof j.schedule === 'string' && typeof j.cwd === 'string' && Array.isArray(j.runs) && j.runs.every(isObject);

// A file with bad content is put aside and said so; never a silent empty list. A read that fails throws and leaves the file where it is.
export function readJobs(dir: string, now = Date.now()): { jobs: Job[] } {
  const f = file(dir);
  if (!existsSync(f)) return { jobs: [] };
  const text = readFileSync(f, 'utf8');
  let all: unknown;
  let why: string | undefined;
  try { all = JSON.parse(text); } catch { why = 'it is not valid JSON'; }   // not the parser's words: they can quote the file
  if (!why && !Array.isArray(all)) why = 'it is not a list';
  const aside = `${f}.bad-${now}`;
  const say = (words: string) => { broken.set(dir, words); logLine(dir, words); };
  if (why) {
    renameSync(f, aside);
    say(`The jobs file could not be read (${why}). It was moved to ${aside}.`);
    return { jobs: [] };
  }
  const jobs = (all as unknown[]).filter(usable) as Job[];
  const bad = (all as unknown[]).length - jobs.length;
  if (bad) {
    copyFileSync(f, aside);
    writeJobs(dir, jobs);
    say(`${bad} job${bad === 1 ? '' : 's'} in the jobs file could not be read. The whole file was kept as ${aside}, and the other jobs go on.`);
  }
  return { jobs };
}

export function writeJobs(dir: string, jobs: Job[]): void {
  const f = file(dir);
  mkdirSync(join(dir, 'cron'), { recursive: true });
  const tmp = `${f}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(jobs, null, 2));
  renameSync(tmp, f); // one writer per home, and the rename leaves no half file
}

const KEYS = new Set(['name', 'schedule', 'prompt', 'playbook', 'script', 'maxMinutes', 'cwd', 'provider', 'model', 'effort', 'role', 'capUsd', 'autoApprove', 'deliver', 'catchUp', 'graceMinutes', 'repeat', 'paused', 'by']);
const DELIVER = /^[\w.-]+(:[^\r\n]{1,200})?$/;

// The shape rules that need no server. The schedule text and the folder are the caller's to check.
export function checkJob(raw: Record<string, unknown>, o: { has(s: string): boolean; capMax: number }): { job: JobInput } | { error: string } {
  const no = (why: string) => ({ error: `Not saved: ${why}` });
  for (const k of Object.keys(raw)) {
    if (k === 'approve') return no('a job has no approve field. Use autoApprove.');
    if (!KEYS.has(k)) return no(`\`${k}\` is not a job field.`);
  }
  const text = (k: string): string | undefined => (typeof raw[k] === 'string' ? (raw[k] as string) : undefined);
  const { name, schedule, prompt, playbook, script, cwd } = { name: text('name'), schedule: text('schedule'), prompt: text('prompt'), playbook: text('playbook'), script: text('script'), cwd: text('cwd') };
  const by = raw.by === 'agent' ? 'agent' : 'user';
  if (by === 'agent') for (const k of ['script', 'maxMinutes']) if (raw[k] !== undefined) return no(`a job made by the agent cannot set ${k}.`);
  if (!name || name.length > 80 || /[\r\n]/.test(name)) return no('the name is 1 to 80 characters on one line.');
  if (!schedule?.trim()) return no('the job needs a schedule.');
  if ([prompt, playbook, script].filter((x) => x?.trim()).length !== 1) return no('give a prompt, a playbook or a script, one of them.');
  if (script) for (const k of ['provider', 'model', 'effort', 'role', 'capUsd', 'autoApprove']) if (raw[k] !== undefined) return no(`a script uses no model, so it cannot have ${k}.`);
  if (raw.maxMinutes !== undefined && !script) return no('maxMinutes is for a script.');
  if (raw.maxMinutes !== undefined && !(Number.isInteger(raw.maxMinutes) && (raw.maxMinutes as number) >= 1 && (raw.maxMinutes as number) <= 1440)) return no('the time limit of a script is a whole number of minutes, 1 to 1440.');
  if (!cwd || !isAbsolute(cwd)) return no('the folder must be a full path.');
  if (by === 'agent') for (const k of ['model', 'effort', 'provider']) if (raw[k] !== undefined) return no(`a job made by the agent cannot set ${k}.`);
  if (by === 'agent' && raw.autoApprove !== undefined) return no('a job made by the agent cannot set autoApprove.');
  // A role is a kind of work, not a model: an agent may name one (the map stays the user's). An unknown id falls through to the default at run time.
  if (raw.role !== undefined && !(typeof raw.role === 'string' && /^[a-z0-9-]{1,30}$/.test(raw.role))) return no('role is a role id: lowercase letters, digits and dashes.');
  let capUsd: number | undefined;
  if (raw.capUsd !== undefined) {
    if (typeof raw.capUsd !== 'number' || !(raw.capUsd > 0) || !Number.isFinite(raw.capUsd)) return no('the most to spend must be a number over 0, like 0.50 or 1000.');
    capUsd = by === 'agent' && o.capMax > 0 ? Math.min(raw.capUsd, o.capMax) : raw.capUsd;
  }
  let deliver: string[] | undefined;
  if (raw.deliver !== undefined) {
    if (!Array.isArray(raw.deliver) || !raw.deliver.every((d) => typeof d === 'string' && DELIVER.test(d))) return no('each delivery is `<id>` or `<id>:<target>` on one line.');
    deliver = raw.deliver as string[];
  }
  for (const [k, v] of [['name', name], ['prompt', prompt], ['playbook', playbook], ['script', script], ['folder', cwd], ...(deliver ?? []).map((d) => ['delivery', d])]) {
    if (v && o.has(v)) return no(`the ${k} holds a saved key.`);
  }
  for (const k of ['catchUp', 'paused', 'autoApprove'] as const) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') return no(`${k} is true or false.`);
  if (raw.graceMinutes !== undefined && !(typeof raw.graceMinutes === 'number' && raw.graceMinutes >= 0)) return no('graceMinutes is a number, 0 or more.');
  if (raw.repeat !== undefined && !(Number.isInteger(raw.repeat) && (raw.repeat as number) >= 1)) return no('repeat is a whole number, 1 or more.');
  const str = (k: string): string | undefined => (typeof raw[k] === 'string' && raw[k] ? (raw[k] as string) : undefined);
  const job = { name, schedule: schedule.trim(), prompt: prompt?.trim() ? prompt : undefined, playbook: playbook?.trim() ? playbook.trim() : undefined, script: script?.trim() ? script.trim() : undefined, maxMinutes: raw.maxMinutes as number | undefined, cwd, provider: str('provider'), model: str('model'), effort: str('effort'), role: str('role'), capUsd, autoApprove: raw.autoApprove as boolean | undefined, deliver, catchUp: raw.catchUp as boolean | undefined, graceMinutes: raw.graceMinutes as number | undefined, repeat: raw.repeat as number | undefined, paused: raw.paused as boolean | undefined, by } as JobInput;
  return { job: Object.fromEntries(Object.entries(job).filter(([, v]) => v !== undefined)) as unknown as JobInput };
}

export interface Decision {
  fire: boolean;
  row?: { status: 'missed'; count: number };
  nextAt: number;
  ended: boolean;
  repeat?: number; // what is left, when the job has a repeat count
  lastFire?: string; // the slot just fired, as wall-clock text
  caughtUp?: boolean; // it fired past its grace: a missed slot run once now
}

const MAX_COUNTED = 1000;

/** A one-time job held back by the day limit: its due time stays, with a skipped row for it. It is late by Reins' choice, so it is never `missed`. */
export const waiting = (job: Job): boolean => {
  const last = job.runs.at(-1);
  return !job.ended && last?.status === 'skipped' && last.at >= job.nextAt;
};

// What one tick does with one job (spec D3): grace, catch-up, at most one run, a missed row.
export function decide(job: Job, now: number): Decision {
  const keep = { fire: false, nextAt: job.nextAt, ended: false };
  if (job.paused || job.ended || job.nextAt > now) return keep;
  const s = parseSchedule(job.schedule, now, true);
  if ('error' in s) return keep;
  const one = 'once' in s;
  const late = now - job.nextAt;
  const inGrace = late <= graceOf(job, now);
  const fire = inGrace || waiting(job) || (job.catchUp ?? true);
  const slot = wallText(job.nextAt);
  // A catch-up (a whole period late) must not be followed seconds later by the old rhythm: every-jobs count from the fire, cron lines skip a slot within half a period.
  const catchUp = fire && !one && late >= periodOf(s, now);
  let next = one ? undefined : 'every' in s ? (catchUp ? now + s.every : job.nextAt + Math.ceil((late + 1) / s.every) * s.every) : nextAfter(s, now, fire ? slot : job.lastFire);
  if (catchUp && next !== undefined && 'cron' in s && next - now < periodOf(s, now) / 2) next = nextAfter(s, next);
  const out: Decision = { fire, nextAt: next ?? job.nextAt, ended: next === undefined };
  if (fire) {
    out.lastFire = slot;
    if (!inGrace) out.caughtUp = true;
    if (job.repeat !== undefined) {
      out.repeat = job.repeat - 1;
      if (out.repeat <= 0) out.ended = true;
    }
    return out;
  }
  let count = 1;
  if ('every' in s) count = Math.min(Math.floor(late / s.every) + 1, MAX_COUNTED);
  else if ('cron' in s) for (let c = nextAfter(s, job.nextAt, job.lastFire); c !== undefined && c <= now && count < MAX_COUNTED; c = nextAfter(s, c, job.lastFire)) count++;
  out.row = { status: 'missed', count };
  return out;
}

export const live = (r: Run | undefined): r is Run => r?.status === 'running' || r?.status === 'needs-you';
export const day = (t: number) => new Date(t).toDateString();
// The last 20 runs stay, and with them every run still going (or a second one would start beside it) and what was paid today (cron.dayUsd adds it up).
export const addRun = (job: Job, row: Run): Job => {
  const last = job.runs.at(-1);
  // slots skipped one after the other for one reason are one row: a long run would push itself out of the list
  const same = row.status === 'skipped' && last?.status === 'skipped' && last.why === row.why;
  const all = same ? [...job.runs.slice(0, -1), { ...row, count: (last.count ?? 1) + 1 }] : [...job.runs, row];
  return { ...job, runs: all.filter((r, i) => i >= all.length - 20 || (!!r.costUsd && day(r.at) === day(row.at)) || live(r)) };
};
