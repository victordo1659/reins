// W44 T3: the join behind GET /api/running. Pure: the server passes in what it already holds, and only the fields the page needs come out.
import type { BgItem } from './background.js';
import type { JobState } from './job-queue.js';
import { spentOf } from './parallel.js';
import { ENDED } from './recover.js';
import type { LogRow } from './store.js';

export interface ChatIn { id: string; title: string; cwd: string; status: string }
export interface RunningInput {
  /** The chats that run or wait, with their log (read only for these). */
  chats: Array<ChatIn & { rows: LogRow[] }>;
  parallel: Array<{ id: string; title: string; phase?: string; tasks: Array<{ name: string; sessionId: string }> }>;
  queue: JobState;
  /** The live items, then the ended ones (already capped). */
  background: BgItem[];
  holds: Array<{ name: string; sessionId: string; title: string; words: string; since: number }>;
  /** The scheduler's jobs (`GET /api/cron`). */
  scheduled: Array<{ id: string; name: string; runs: Array<{ at: number; status: string; sessionId?: string }> }>;
}

const user = (r: LogRow) => r.type === 'message' && (r.data as { role?: unknown } | null)?.role === 'user';

/** `since`: the newest open playbook run's start, else the newest user message. The cost is the chat's own sum. */
export function chatRow(c: ChatIn, rows: LogRow[]) {
  const ended = new Set(rows.filter((r) => ENDED.has(r.type)).map((r) => r.runId));
  const open = rows.filter((r) => r.type === 'run_started' && !ended.has(r.runId)).at(-1);
  const since = open?.ts ?? rows.filter(user).at(-1)?.ts;
  return { id: c.id, title: c.title, cwd: c.cwd, status: c.status, ...(since !== undefined ? { since } : {}), cost: spentOf(rows), playbook: open !== undefined };
}

export function rollUp(i: RunningInput, now: number) {
  const chats = i.chats.map((c) => {
    const run = i.parallel.find((r) => r.tasks.some((t) => t.sessionId === c.id));
    const job = i.scheduled.find((j) => j.runs.some((r) => r.status === 'running' && r.sessionId === c.id));
    return {
      ...chatRow(c, c.rows),
      ...(run ? { task: { run: run.id, name: run.tasks.find((t) => t.sessionId === c.id)!.name } } : {}),
      ...(job ? { job: { id: job.id, name: job.name } } : {}),
    };
  });
  return {
    now,
    chats,
    parallel: i.parallel.map((r) => ({ id: r.id, title: r.title, ...(r.phase ? { phase: r.phase } : {}), tasks: r.tasks.map((t) => ({ name: t.name, sessionId: t.sessionId })) })),
    queue: i.queue,
    background: i.background.map((b) => ({
      id: b.id, sessionId: b.sessionId, kind: b.kind, name: b.name, ...(b.command !== undefined ? { command: b.command } : {}),
      state: b.endedAt === undefined ? 'running' : 'ended', startedAt: b.startedAt, ...(b.endedAt !== undefined ? { endedAt: b.endedAt } : {}),
      ...(b.exit !== undefined ? { exit: b.exit } : {}), ...(b.why ? { why: b.why } : {}), ...(b.cost !== undefined ? { cost: b.cost } : {}), ...(b.unknown ? { unknown: true } : {}), lastLine: b.lastLine,
      ...(b.failed || (b.exit !== undefined && b.exit !== 0 && !b.stoppedBy) ? { failed: true } : {}),
    })),
    holds: i.holds.map((h) => ({ name: h.name, sessionId: h.sessionId, title: h.title, words: h.words, since: h.since })),
    scheduled: i.scheduled.flatMap((j) => j.runs.filter((r) => r.status === 'running').map((r) => ({ id: j.id, name: j.name, ...(r.sessionId ? { sessionId: r.sessionId } : {}), at: r.at }))),
  };
}
