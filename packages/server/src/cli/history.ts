import type { CliCommand } from '../cli-command.js';
import { connect, type Host } from '../cli-host.js';
import { folderKey } from '../growth-types.js';
import type { PointChoice, PointRow } from '../safety-types.js';
import type { LogRow } from '../store.js';

/** One job of this folder that changed files and can be put back. */
export interface Job { id: string; sessionId: string; title: string; ended: number; files: number; undone: boolean }

export const filesOf = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

/** The jobs of this folder, newest first, from every chat in it. Undone: the newest choice row of that point is `restored`. */
export async function jobsOf(host: Host, cwd: string): Promise<Job[]> {
  const state = await host.call<{ sessions: Array<{ id: string; cwd: string; title: string }> }>('GET', '/api/state');
  const here = folderKey(cwd);
  const jobs: Job[] = [];
  for (const s of (state.json?.sessions ?? []).filter((x) => folderKey(x.cwd) === here)) {
    const rows = (await host.call<{ rows: LogRow[] }>('GET', `/api/sessions/${s.id}/log`)).json?.rows ?? [];
    // A chat with no title is named by its first message, as the app names it.
    const first = rows.find((r) => r.type === 'message' && (r.data as { role?: unknown } | null)?.role === 'user')?.data as { text?: unknown } | undefined;
    const title = s.title || (typeof first?.text === 'string' ? first.text.replace(/\s+/g, ' ').trim().slice(0, 60) : '') || s.id;
    for (const r of rows) {
      const p = r.type === 'point' ? (r.data as PointRow | null) : null;
      if (!p?.before || p.files.length === 0) continue;
      const last = rows.filter((x) => x.type === 'point_choice' && (x.data as PointChoice | null)?.id === p.id).pop()?.data as PointChoice | undefined;
      jobs.push({ id: p.id, sessionId: s.id, title, ended: p.ended, files: p.files.length, undone: last?.to === 'restored' });
    }
  }
  return jobs.sort((a, b) => b.ended - a.ended);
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
