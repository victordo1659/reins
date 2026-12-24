import type { CliCommand } from '../cli-command.js';
import { connect, type Host } from '../cli-host.js';
import { folderKey } from '../growth-types.js';
import type { PointChoice, PointRow } from '../safety-types.js';
import type { LogRow } from '../store.js';

/** One job of this folder that changed files and can be put back. `at`: when its restore point was taken, just before the job. */
export interface Job { id: string; sessionId: string; title: string; at: number; ended: number; files: number; undone: boolean }

export const filesOf = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

/**
 * The jobs whose changes are in the files now. A restore puts back the whole folder, so it also takes out the later jobs of every other chat;
 * this walks the jobs and the restores in the order they happened. A second `restored` row of one point is Undo restore, as the app counts them.
 */
function standing(points: PointRow[], choices: PointChoice[]): Set<string> {
  let now = new Set<string>();
  const before = new Map<string, Set<string>>(); // what stood when the job began
  const undo = new Map<string, Set<string>>(); // what stood just before the last restore of the point
  const steps = [...points.map((p) => ({ at: p.at, id: p.id, job: true })), ...choices.map((c) => ({ at: c.at, id: c.id, job: false }))];
  for (const s of steps.sort((a, b) => a.at - b.at)) {
    const was = now;
    if (s.job) {
      before.set(s.id, was);
      now = new Set(was).add(s.id);
    } else {
      now = undo.get(s.id) ?? before.get(s.id) ?? was;
      undo.set(s.id, was);
    }
  }
  return now;
}

/** The jobs of this folder, newest first, from every chat in it. Undone: its changes are not in the files any more, by its own undo or an older job's. */
export async function jobsOf(host: Host, cwd: string): Promise<Job[]> {
  const state = await host.call<{ sessions: Array<{ id: string; cwd: string; title: string }> }>('GET', '/api/state');
  const here = folderKey(cwd);
  const jobs: Job[] = [];
  const points: PointRow[] = [];
  const choices: PointChoice[] = [];
  for (const s of (state.json?.sessions ?? []).filter((x) => folderKey(x.cwd) === here)) {
    const rows = (await host.call<{ rows: LogRow[] }>('GET', `/api/sessions/${s.id}/log`)).json?.rows ?? [];
    // A chat with no title is named by its first message, as the app names it.
    const first = rows.find((r) => r.type === 'message' && (r.data as { role?: unknown } | null)?.role === 'user')?.data as { text?: unknown } | undefined;
    const title = s.title || (typeof first?.text === 'string' ? first.text.replace(/\s+/g, ' ').trim().slice(0, 60) : '') || s.id;
    for (const r of rows) {
      const c = r.type === 'point_choice' ? (r.data as PointChoice | null) : null;
      if (c?.to === 'restored') choices.push(c);
      const p = r.type === 'point' ? (r.data as PointRow | null) : null;
      if (!p?.before) continue;
      points.push(p);
      if (p.files.length > 0) jobs.push({ id: p.id, sessionId: s.id, title, at: p.at, ended: p.ended, files: p.files.length, undone: false });
    }
  }
  const now = standing(points, choices);
  return jobs.map((j) => ({ ...j, undone: !now.has(j.id) })).sort((a, b) => b.ended - a.ended);
}

const two = (n: number) => String(n).padStart(2, '0');
const when = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

export const command: CliCommand = {
  name: 'history',
  usage: ['  reins history   (the jobs in this folder that changed files, newest first)'],
  order: 30,
  async run(c) {
    const host = await connect(c, { start: true });
    if (host === 'none' || host === 'dead') return 1;
    try {
      const jobs = (await jobsOf(host, c.cwd)).slice(0, 20);
      if (jobs.length === 0) c.out('No jobs with changes in this folder yet.');
      for (const j of jobs) c.out(`${j.id}  ${when(j.ended)}  ${filesOf(j.files)}  ${j.title}${j.undone ? '  [undone]' : ''}`);
      await host.release();
      return 0;
    } finally {
      await host.close();
    }
  },
};
