import { jobNote } from './extract.js';
import type { AutoIdle, AutoLane, GrowthMemory, LedgerRow } from './growth-types.js';
import type { PointChoice, PointRow } from './safety-types.js';
import type { MemoryCore } from './settings.js';
import type { LogRow, Store } from './store.js';

export const SETTLE_MS = 5000;
// What `remember` and `hide` answer for a folder with no open chat (memory.ts NOT_OPEN).
const NOT_OPEN = /folder of an open session/;
const LEDGER_ROWS = 200;

const dataOf = <T>(r: LogRow): T | undefined => (typeof r.data === 'object' && r.data !== null ? (r.data as T) : undefined);
const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

const isIdle = (r: LogRow): boolean => r.type === 'status' && dataOf<{ status?: unknown }>(r)?.status === 'idle';
/** A lane's first sight of a session, read at the idle: the seq of the idle row before the job that just ended (0 for a new chat), so older history is never read.
 *  Log order, not row.ts: a clock that steps back (WSL resyncs it) must not drop the job. */
export function firstSeen(rows: LogRow[]): number {
  const idles = rows.filter(isIdle);
  return idles.length > 1 ? idles[idles.length - 2]!.seq : 0;
}

/** A message the user typed to start a job: role user, not sent by Reins, not from the cards. */
export function isTask(r: LogRow): boolean {
  const m = r.type === 'message' ? dataOf<{ role?: unknown; by?: unknown; fromCards?: unknown }>(r) : undefined;
  return m?.role === 'user' && !m.by && m.fromCards !== true;
}

/** The user message that started the job of this point row, and whether that job was a run (a receipt or a row with a runId lies between them). */
export function jobTask(rows: LogRow[], point: LogRow): { task?: LogRow; fromRun: boolean } {
  const before = rows.filter((r) => r.seq < point.seq);
  const task = before.filter(isTask).pop();
  const fromRun = task !== undefined && before.some((r) => r.seq > task.seq && (r.type === 'receipt' || r.runId !== undefined));
  return { ...(task ? { task } : {}), fromRun };
}
export function createAutoJobs(o: {
  store: Pick<Store, 'readLog' | 'autoSeen' | 'putAutoSeen'>;
  memory: Pick<GrowthMemory, 'on' | 'remember' | 'hide' | 'ledger'>;
  core: () => MemoryCore; red: (s: string) => string; clock?: () => number;
}): AutoLane {
  const clock = o.clock ?? Date.now;
  const from = new Map<string, number>();
  // One pass at a time, in the order the sessions went idle.
  let chain: Promise<void> = Promise.resolve();

  async function pass(i: AutoIdle): Promise<void> {
    // ponytail: reads the whole session log each time (the task and the receipt lie before the watermark); a ranged read if logs get big.
    const rows = o.store.readLog(i.sessionId, 0);
    const last = rows.at(-1)?.seq;
    if (last === undefined) return;
    const seen = o.store.autoSeen(i.sessionId, 'job');
    const fresh = rows.filter((r) => r.seq > (seen ?? from.get(i.sessionId) ?? 0));
    if (fresh.length && o.memory.on() && o.core().on && o.core().storeChats) {
      if (await notes(i, rows, fresh) === 'closed') return;
    }
    if (seen === undefined || last > seen) o.store.putAutoSeen(i.sessionId, 'job', last);
  }

  async function notes(i: AutoIdle, rows: LogRow[], fresh: LogRow[]): Promise<'closed' | undefined> {
    for (const row of fresh) {
      const p = row.type === 'point' ? dataOf<PointRow>(row) : undefined;
      if (!p?.before || !p.files.length) continue;
      const { task: taskRow, fromRun } = jobTask(rows, row);
      if (fromRun) continue;
      const note = jobNote({ task: String(dataOf<{ text?: unknown }>(taskRow ?? row)?.text ?? ''), files: p.files, ...(p.check ? { check: p.check } : {}), red: o.red });
      const noted = await o.memory.ledger(i.cwd, LEDGER_ROWS, 'auto');
      if (Array.isArray(noted) && noted.some((l) => l.op === 'write' && l.what === 'job' && l.title === note.title && sameDay(l.at, clock()))) continue;
      const r = await o.memory.remember(i.cwd, { purpose: 'outcome', title: note.title, text: note.text, paths: note.paths, inferred: false, key: `job-${p.id}`, by: { session: i.sessionId } }, { by: 'auto', from: { sessionId: i.sessionId, seq: row.seq }, what: 'job' });
      if ('error' in r) {
        if (NOT_OPEN.test(r.error)) return 'closed';
      } else if ('id' in r && !r.duplicate) {
        i.log('auto_job', { at: clock(), point: p.id, ...(r.seq !== undefined ? { seq: r.seq } : {}) });
      }
    }
    for (const row of fresh) {
      const c = row.type === 'point_choice' ? dataOf<PointChoice>(row) : undefined;
      if (c?.to !== 'restored') continue;
      const pointRow = rows.find((r) => r.type === 'point' && dataOf<PointRow>(r)?.id === c.id);
      if (!pointRow) continue;
      const ledger = await o.memory.ledger(i.cwd, LEDGER_ROWS, 'auto');
      if (!Array.isArray(ledger)) continue;
      const note = ledger.find((l: LedgerRow) => l.op === 'write' && l.what === 'job' && !l.undone && l.from?.sessionId === i.sessionId && l.from.seq === pointRow.seq);
      if (!note) continue;
      const latest = ledger.filter((l) => l.id === note.id).reduce((a, b) => (b.seq > a.seq ? b : a));
      if (latest.op === 'hide') continue;
      const words = await o.memory.hide(i.cwd, note.id, true, { by: 'auto', what: 'job', from: note.from! });
      if (words !== undefined) {
        if (NOT_OPEN.test(words)) return 'closed';
        continue;
      }
      i.log('auto_job', { at: clock(), point: c.id, hid: true });
    }
    return undefined;
  }

  return {
    idle(i) {
      try { if (!from.has(i.sessionId) && o.store.autoSeen(i.sessionId, 'job') === undefined) from.set(i.sessionId, firstSeen(o.store.readLog(i.sessionId, 0))); } catch { /* never breaks a session */ }
      chain = chain.then(() => pass(i)).catch(() => undefined);
    },
    async settle() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([chain, new Promise<void>((done) => { timer = setTimeout(done, SETTLE_MS); })]);
      clearTimeout(timer);
    },
  };
}
