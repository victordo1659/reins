// Reads the Hermes home for `reins import hermes`: memory entries and cron jobs. Pure functions and three bounded reads (a job's script is only looked for); nothing here writes,
// renames or touches a file of Hermes, and nothing reads any file but memories/MEMORY.md, memories/USER.md and cron/jobs.json.
import fs from 'node:fs';
import path from 'node:path';
import { envHome } from './login.js';
import { readBoundedSync } from './loop/fileio.js';
import { isScript } from './job-script.js';
import { parseSchedule } from './mods/scheduler/schedule.js';

const MAX = 1024 * 1024;
const NAME_MAX = 80;

export const SKIP = {
  off: 'off in Hermes',
  noName: 'has no name',
  script: 'runs a script before its prompt; Reins jobs cannot',
  noAgent: 'runs without an agent and names no script',
  noScript: 'its script file is not in the scripts folder of Hermes',
  scriptKind: 'its script is not a .sh, .py, .js, .mjs, .cjs or .ps1 file',
  python: 'its script needs a Python of its own',
  cron: 'its cron line is not one Reins can read',
  zone: 'its times are in another time zone than this computer',
  notLinked: 'sends to a Discord channel that is not linked in Reins; link it with /project first',
  monitor: 'is a monitor',
  toolsets: 'limits its tools; Reins jobs cannot',
  context: 'takes context from another job',
  minutes: 'schedule is not a whole number of minutes, 1 or more',
  finished: 'finished in Hermes',
  origin: 'replies to the chat it came from; Reins cannot',
  noFolder: 'no folder; give --folder <path>',
  noPrompt: 'has no prompt',
} as const;
export const skipModel = (x: string) => `uses its own model ${x}; Reins jobs use Reins models`;
export const skipKind = (x: string) => `schedule kind ${x} is not mapped yet`;
export const skipDeliver = (x: string) => `Reins has no delivery to ${x}`;

const NO_HOME = 'No Hermes folder found; give --from <dir>.';

/** The Hermes folder: `from`, then HERMES_HOME, then the parent of the first `~/` path that exists (the paths of the skills-hermes mod). */
export function hermesHome(o: { from?: string; env: NodeJS.ProcessEnv; paths: string[] }): { dir: string } | { error: string } {
  const there = (dir: string) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
  if (o.from) return there(o.from) ? { dir: o.from } : { error: NO_HOME };
  const set = o.env.HERMES_HOME?.trim();
  if (set) return there(set) ? { dir: set } : { error: NO_HOME };
  const home = envHome(o.env);
  if (home) {
    for (const p of o.paths) {
      if (!p.startsWith('~/')) continue;
      const dir = path.dirname(path.join(home, p.slice(2)));
      try { if (fs.statSync(dir).isDirectory()) return { dir }; } catch { /* not there */ }
    }
  }
  return { error: NO_HOME };
}

const fold = (s: string) => s.replace(/\s+/g, ' ').trim();

type Text = { text: string } | { note: string } | undefined;

/** The file as text, bounded; undefined when it is missing. */
function readText(file: string, label: string): Text {
  try {
    const got = readBoundedSync(file, MAX);
    if (typeof got === 'string') return { note: `${label} is not a plain file` };
    if (got.over) return { note: `${label} is over 1 MB` };
    return { text: got.buf.toString('utf8') };
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : { note: `${label} could not be read` };
  }
}

/** Entries of `memories/USER.md` and `memories/MEMORY.md`, split on a line that holds only `§`. */
export function readHermesMemory(dir: string): { user: string[]; memory: string[]; notes: string[] } {
  const notes: string[] = [];
  const one = (name: string): string[] => {
    const got = readText(path.join(dir, 'memories', name), name);
    if (!got) return [];
    if ('note' in got) { notes.push(got.note); return []; }
    return got.text.split(/^[ \t]*§[ \t]*\r?$/m).map(fold).filter(Boolean);
  };
  return { user: one('USER.md'), memory: one('MEMORY.md'), notes };
}

/** The jobs of `cron/jobs.json`, a list or `{ jobs: [] }`. A file that does not parse is left as it is. Never `readJobs`: that renames. */
export function readHermesJobs(dir: string): { jobs: unknown[] } | { error: string } {
  const got = readText(path.join(dir, 'cron', 'jobs.json'), 'jobs.json');
  if (!got) return { jobs: [] };
  if ('note' in got) return { error: `${got.note}; left as it is.` };
  try {
    const v = JSON.parse(got.text.replace(/^\uFEFF/, '')) as unknown;
    const list = Array.isArray(v) ? v : (v as { jobs?: unknown } | null)?.jobs;
    if (Array.isArray(list)) return { jobs: list };
  } catch { /* falls through */ }
  return { error: 'jobs.json is not a list of jobs; left as it is.' };
}

type Raw = Record<string, unknown>;
const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
const isSelf = (v: unknown) => v === 'self' || (Array.isArray(v) && v.length === 1 && v[0] === 'self');
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Whether the clocks of `zone` show this computer's time all year (two names can be one zone). An unknown name is another zone. */
function sameZone(zone: string, now = Date.now()): boolean {
  try {
    const other = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' });
    const here = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short' });
    return Array.from({ length: 12 }, (_, m) => now + m * 30 * 24 * 60 * 60 * 1000).every((t) => other.format(t) === here.format(t));
  } catch { return false; }
}

/** What Hermes calls a Discord place, `discord:<channel>[:<thread>]` or the job's `origin`, as a Reins delivery. Undefined: it is not a place in Discord. */
function discordPlace(j: Raw): string[] | undefined {
  const o = (j.origin && typeof j.origin === 'object' ? j.origin : {}) as Raw;
  const ids = j.deliver === 'origin' ? (o.platform === 'discord' ? [str(o.chat_id), str(o.thread_id)] : []) : /^discord:/.test(str(j.deliver)) ? str(j.deliver).split(':').slice(1) : [];
  const all = ids.filter((x) => /^\d{17,20}$/.test(x));
  return all.length ? all : undefined;
}

/** One Hermes job as a Reins job body, or the reason it is skipped. `home`: the Hermes folder. `linked`: whether Reins has that Discord channel or thread. `notes`: what the Reins job does not do as Hermes did. The rules run in the order of the spec table; the first skip that hits wins. */
export function mapJob(raw: unknown, o: { folder?: string; home?: string; linked?: (id: string) => boolean }): { name: string; body: Record<string, unknown>; notes?: string[] } | { name: string; skip: string } {
  const j: Raw = raw && typeof raw === 'object' ? (raw as Raw) : {};
  const name = fold(str(j.name)).slice(0, NAME_MAX);
  const skip = (why: string) => ({ name, skip: why });
  if (j.enabled === false) return skip(SKIP.off);
  if (!name) return skip(SKIP.noName);
  let script: string | undefined;
  if (!isEmpty(j.script) && j.no_agent !== true) return skip(SKIP.script);
  if (j.no_agent === true) {
    if (isEmpty(j.script)) return skip(SKIP.noAgent);
    // Hermes runs only what is in its own scripts folder.
    const root = path.join(o.home ?? '', 'scripts');
    script = path.resolve(root, str(j.script));
    const rel = path.relative(root, script);
    if (!o.home || rel.startsWith('..') || path.isAbsolute(rel) || !fs.statSync(script, { throwIfNoEntry: false })?.isFile()) return skip(SKIP.noScript);
    if (!isScript(script)) return skip(SKIP.scriptKind);
    if (!isEmpty(j.interpreter)) return skip(SKIP.python);
  }
  if (!isEmpty(j.monitor_script) || !isEmpty(j.monitor_url)) return skip(SKIP.monitor);
  const own = [j.model, j.provider, j.base_url].find((x) => !isEmpty(x));
  if (own !== undefined) return skip(skipModel(String(own)));
  if (!script && !isEmpty(j.enabled_toolsets)) return skip(SKIP.toolsets);
  if (!script && !isEmpty(j.context_from) && !isSelf(j.context_from)) return skip(SKIP.context);

  const sch = (j.schedule && typeof j.schedule === 'object' ? j.schedule : {}) as Raw;
  if (sch.kind !== 'interval' && sch.kind !== 'cron') return skip(skipKind(String(sch.kind ?? '')));
  const isCron = sch.kind === 'cron';
  const m = sch.minutes;
  if (!isCron && (typeof m !== 'number' || !Number.isInteger(m) || m < 1)) return skip(SKIP.minutes);
  const schedule = isCron ? fold(str(sch.expr)) : `every ${String(m)}m`;
  const parsed = parseSchedule(schedule, Date.now());
  if ('error' in parsed || (isCron && !('cron' in parsed))) return skip(isCron ? SKIP.cron : SKIP.minutes);
  if (isCron && !isEmpty(j.timezone) && !sameZone(str(j.timezone))) return skip(SKIP.zone);

  const body: Record<string, unknown> = { name, schedule, paused: true };
  const rep = (j.repeat && typeof j.repeat === 'object' ? j.repeat : {}) as Raw;
  if (!isEmpty(rep.times)) {
    const left = Number(rep.times) - (Number(rep.completed) || 0);
    if (!(left > 0)) return skip(SKIP.finished);
    body.repeat = left;
  }

  if (j.catch_up === false) body.catchUp = false;

  const notes: string[] = [];
  const d = j.deliver;
  if (!isEmpty(d)) {
    const place = discordPlace(j);
    if (place) {
      if (!place.some((id) => o.linked?.(id))) return skip(SKIP.notLinked);
      body.deliver = [`discord:${place.at(-1)}`, 'delivery-file'];
    } else if (d === 'local') body.deliver = ['delivery-file'];
    else if (d === 'origin') return skip(SKIP.origin);
    else return skip(skipDeliver(String(d).split(':')[0]!));
  }

  if (!isEmpty(j.failure_deliver) && j.failure_deliver !== d) notes.push('failures go where its results go');

  const cwd = str(j.workdir).trim() || (script ? path.dirname(script) : o.folder);
  if (!cwd) return skip(SKIP.noFolder);
  body.cwd = cwd;
  const made = () => ({ name, body, ...(notes.length ? { notes } : {}) });
  if (script) {
    body.script = script;
    notes.push('it gets no keys of Hermes in its environment');
    return made();
  }

  const skills: string[] = [];
  for (const s of [...(Array.isArray(j.skills) ? j.skills : []), j.skill]) {
    if (typeof s === 'string' && s.trim() && !skills.includes(s.trim())) skills.push(s.trim());
  }
  const text = str(j.prompt).trim();
  if (!text) return skip(SKIP.noPrompt);
  body.prompt = `${skills.map((s) => `Load skill:${s} with reins_load now and follow it.\n\n`).join('')}${text}`;
  return made();
}

type Known = { name: unknown; prompt?: unknown; script?: unknown };
/** The same job already in Reins: same name, same prompt or script. */
export const sameJob = (a: Known, b: Known): boolean => a.name === b.name && a.prompt === b.prompt && a.script === b.script;
