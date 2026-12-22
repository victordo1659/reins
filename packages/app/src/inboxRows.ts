// W53 T4: the Inbox's "Finished" list. A pure function from the background items that ended and the scheduler's runs; the page only draws it.
import type { RunningBody } from './runningRows.js';
import { clock, money, span } from './runningRows.js';
import type { CronJob } from './SchedulePage.js';

/** `job`: the scheduled job to run again. `log`: the background item whose log opens. `why`: the reason, when `words` does not say it. */
export interface Done { key: string; title: string; at: number; failed: boolean; words: string; why?: string; meta: string[]; chat?: string; job?: string; log?: string }

const day = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** `jobs` is missing when the scheduler is off. A run that goes or waits for you is not finished. */
export function inboxRows(background: RunningBody['background'], jobs: CronJob[] | undefined, now: number): Done[] {
  const when = (t: number) => (day(t) === day(now) ? clock(t) : `${day(t)} ${clock(t)}`);
  const rows: Done[] = [];
  for (const i of background) {
    if (i.state !== 'ended') continue;
    const at = i.endedAt ?? i.startedAt;
    const words = i.failed ? 'failed' : i.why ?? (i.exit === undefined ? 'ended' : `ended, exit ${i.exit}`);
    const why = i.failed ? i.why ?? `exit ${i.exit ?? '?'}` : undefined;
    rows.push({ key: `end:${i.id}:${i.startedAt}`, title: i.name, at, failed: i.failed === true, words, ...(why ? { why } : {}), meta: [when(at), span(at - i.startedAt), ...(i.cost === undefined ? [] : [money(i.cost)])], chat: i.sessionId, log: i.id });
  }
  for (const j of jobs ?? []) {
    for (const r of j.runs) {
      if (r.status === 'running' || r.status === 'needs-you') continue;
      const at = r.endedAt ?? r.at;
      rows.push({
        key: `job:${j.id}:${r.at}`, title: j.name, at, failed: r.status === 'failed', words: r.status === 'missed' ? `missed x${r.count ?? 1}` : r.status,
        ...(r.why ? { why: r.why } : {}), meta: [when(at), ...(at > r.at ? [span(at - r.at)] : []), ...(r.costUsd === undefined ? [] : [money(r.costUsd)])],
        ...(r.sessionId && !r.gone ? { chat: r.sessionId } : {}), job: j.id,
      });
    }
  }
  return rows.sort((a, b) => b.at - a.at);
}
