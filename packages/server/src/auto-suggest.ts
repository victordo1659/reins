import type { ChatDrafts } from './drafts.js';
import { SETTLE_MS, isTask, jobTask } from './auto-jobs.js';
import type { AutoIdle, AutoLane } from './growth-types.js';
import type { PointChoice, PointRow } from './safety-types.js';
import type { Store } from './store.js';

/** W7: after a plain chat job that changed files and passed its check, ask drafts for one suggestion. Never throws, never makes a model call. */
export function createAutoSuggest(o: { store: Pick<Store, 'readLog'>; drafts: Pick<ChatDrafts, 'fromChat'> }): AutoLane {
  // One pass at a time, in the order the sessions went idle.
  let chain: Promise<void> = Promise.resolve();

  async function pass(i: AutoIdle): Promise<void> {
    if (i.fenced) return;
    // ponytail: reads the whole session log each time (the task lies before the point); a ranged read if logs get big.
    const rows = o.store.readLog(i.sessionId, 0);
    const row = rows.filter((r) => r.type === 'point').pop();
    if (!row) return;
    // The point must be this job's: only the idle row that ended it may follow it. Log order, not row.ts, so a clock that steps back cannot drop it.
    if (rows.filter((r) => r.seq > row.seq && r.type === 'status' && (r.data as { status?: unknown }).status === 'idle').length > 1) return;
    const p = row.data as PointRow;
    // The point must belong to the job that just ended: no new task after it, and it was not restored.
    if (rows.some((r) => r.seq > row.seq && (isTask(r) || (r.type === 'point_choice' && (r.data as PointChoice).to === 'restored' && (r.data as PointChoice).id === p.id)))) return;
    if (!p.before || !p.files.length || p.shared || p.check?.passed !== true || p.check.skipped !== undefined) return;
    const { task, fromRun } = jobTask(rows, row);
    if (!task || fromRun) return;
    await o.drafts.fromChat({ cwd: i.cwd, sessionId: i.sessionId, upTo: row.seq, by: 'auto', log: i.log });
  }

  return {
    idle(i) {
      chain = chain.then(() => pass(i)).catch(() => undefined);
    },
    async settle() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([chain, new Promise<void>((done) => { timer = setTimeout(done, SETTLE_MS); })]);
      clearTimeout(timer);
    },
  };
}