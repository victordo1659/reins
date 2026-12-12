// Reads the Hermes home for `reins import hermes`: memory entries and cron jobs. Pure functions and three bounded reads; nothing here writes,
// renames or touches a file of Hermes, and nothing reads any file but memories/MEMORY.md, memories/USER.md and cron/jobs.json.
import fs from 'node:fs';
import path from 'node:path';
import { envHome } from './login.js';
import { readBoundedSync } from './loop/fileio.js';
import { parseSchedule } from './mods/scheduler/schedule.js';

const MAX = 1024 * 1024;
const NAME_MAX = 80;

export const SKIP = {
  off: 'off in Hermes',
  noName: 'has no name',
  script: 'runs a script',
  noAgent: 'runs without an agent',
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

/** One Hermes job as a Reins job body, or the reason it is skipped. The rules run in the order of the spec table; the first skip that hits wins. */
export function mapJob(raw: unknown, o: { folder?: string }): { name: string; body: Record<string, unknown> } | { name: string; skip: string } {
  const j: Raw = raw && typeof raw === 'object' ? (raw as Raw) : {};
  const name = fold(str(j.name)).slice(0, NAME_MAX);
  const skip = (why: string) => ({ name, skip: why });
  if (j.enabled === false) return skip(SKIP.off);
  if (!name) return skip(SKIP.noName);
  if (!isEmpty(j.script)) return skip(SKIP.script);
  if (j.no_agent === true) return skip(SKIP.noAgent);
  if (!isEmpty(j.monitor_script) || !isEmpty(j.monitor_url)) return skip(SKIP.monitor);
  const own = [j.model, j.provider, j.base_url].find((x) => !isEmpty(x));
  if (own !== undefined) return skip(skipModel(String(own)));
  if (!isEmpty(j.enabled_toolsets)) return skip(SKIP.toolsets);
  if (!isEmpty(j.context_from) && !isSelf(j.context_from)) return skip(SKIP.context);

  const sch = (j.schedule && typeof j.schedule === 'object' ? j.schedule : {}) as Raw;
  if (sch.kind !== 'interval') return skip(skipKind(String(sch.kind ?? '')));
  const m = sch.minutes;
  if (typeof m !== 'number' || !Number.isInteger(m) || m < 1) return skip(SKIP.minutes);
  const schedule = `every ${m}m`;
  const parsed = parseSchedule(schedule, Date.now());
  if ('error' in parsed) return skip(SKIP.minutes);

  const body: Record<string, unknown> = { name, schedule, paused: true };
  const rep = (j.repeat && typeof j.repeat === 'object' ? j.repeat : {}) as Raw;
  if (!isEmpty(rep.times)) {
    const left = Number(rep.times) - (Number(rep.completed) || 0);
    if (!(left > 0)) return skip(SKIP.finished);
    body.repeat = left;
  }

  const d = j.deliver;
  if (!isEmpty(d)) {
    if (d === 'local') body.deliver = ['delivery-file'];
    else if (d === 'origin') return skip(SKIP.origin);
    else return skip(skipDeliver(String(d).split(':')[0]!));
  }

  const cwd = str(j.workdir).trim() || o.folder;
  if (!cwd) return skip(SKIP.noFolder);
  body.cwd = cwd;

  const skills: string[] = [];
  for (const s of [...(Array.isArray(j.skills) ? j.skills : []), j.skill]) {
    if (typeof s === 'string' && s.trim() && !skills.includes(s.trim())) skills.push(s.trim());
  }
  const text = str(j.prompt).trim();
  if (!text) return skip(SKIP.noPrompt);
  body.prompt = `${skills.map((s) => `Load skill:${s} with reins_load now and follow it.\n\n`).join('')}${text}`;
  return { name, body };
}

/** The same job already in Reins: same name, same prompt. */
export const sameJob = (a: { name: unknown; prompt: unknown }, b: { name: unknown; prompt: unknown }): boolean => a.name === b.name && a.prompt === b.prompt;
