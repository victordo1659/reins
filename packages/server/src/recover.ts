import type { LogRow, Store } from './store.js';
import type { BgItem } from './background.js';

export const ENDED = new Set(['run_finished', 'run_stopped']);
const data = (r: LogRow) => (r.data ?? {}) as Record<string, any>;

// These rows empty the session's in-memory card queue (plan 15d 3b.7 lines 1558-1562).
const emptiesQueue = (r: LogRow) =>
  r.type === 'cards_unsent' || r.type === 'run_started'
  || (r.type === 'message' && data(r).fromCards === true)
  || (r.type === 'note' && r.runId !== undefined)
  || (r.type === 'engine' && r.runId === undefined && data(r).type === 'card_delivered');

/** The restart rules (plan 15d 3b.7 lines 1554-1564): what a crash or a stop left half-done, said in the log once. */
export function recover(store: Store, past?: BgItem[]): number {
  let last = 0;   // the highest background number seen: the registry goes on from it
  const found: BgItem[] = [];   // every paired bg_started/bg_ended, for `past`
  for (const s of store.listSessions()) {
    const rows = store.readLog(s.id);
    const add = (type: string, payload: unknown, runId?: string): LogRow => store.appendLog(s.id, { type, data: payload, ...(runId ? { runId } : {}) });
    const lastIndex = (pred: (r: LogRow) => boolean) => {
      for (let i = rows.length - 1; i >= 0; i--) if (pred(rows[i]!)) return i;
      return -1;
    };

    const settled = new Set(rows.filter((r) => r.type === 'answer' || r.type === 'question_closed').map((r) => data(r).questionId));
    for (const r of rows) {
      if (r.type === 'question' && !settled.has(data(r).id)) add('question_closed', { questionId: data(r).id, why: 'the server restarted' }, r.runId);
    }

    for (const rid of new Set(rows.filter((r) => r.type === 'run_started').map((r) => r.runId!))) {
      const mine = rows.filter((r) => r.runId === rid);
      if (mine.some((r) => ENDED.has(r.type)) || mine.at(-1)!.type === 'run_detached') continue;
      add('run_detached', {}, rid);
    }

    // W33 D3: a background item does not outlive the server; an open one is ended, so no chip stays stuck.
    // Ids may repeat across old restarts, so started and ended rows are paired in log order.
    const open = new Map<unknown, LogRow>();
    const pair = (start: LogRow, end: { ts: number; d: Record<string, any> }) => {
      const s = data(start);
      const { exit, why, cost, unknown } = end.d;
      found.push({
        id: String(s.bg), sessionId: start.sessionId, kind: s.kind === 'helpers' ? 'helpers' : 'shell', name: String(s.name ?? ''),
        ...(s.command !== undefined ? { command: String(s.command) } : {}), cwd: String(s.cwd ?? ''), startedAt: start.ts, endedAt: end.ts,
        ...(typeof exit === 'number' ? { exit } : {}), ...(why ? { why: String(why) } : {}), ...(typeof cost === 'number' ? { cost } : {}), ...(unknown ? { unknown: true } : {}),
        lastLine: '', log: String(s.log ?? ''),
      });
    };
    for (const r of rows) {
      if (r.type === 'bg_started') { open.set(data(r).bg, r); last = Math.max(last, Number(/^b(\d+)$/.exec(String(data(r).bg))?.[1] ?? 0)); }
      else if (r.type === 'bg_ended') {
        const st = open.get(data(r).bg);
        if (st) pair(st, { ts: r.ts, d: data(r) });
        open.delete(data(r).bg);
      }
    }
    for (const [bg, st] of open) {
      const d = { bg, why: 'Reins stopped' };
      pair(st, { ts: add('bg_ended', d).ts, d });
    }

    const m = lastIndex((r) => r.type === 'message' && !data(r).tags?.length);
    // W52 F1 B1: a mid-turn review (or a learn pass) logs its own turn_ended inside the running turn; that row is not the turn's end
    if (m >= 0 && !rows.slice(m + 1).some((r) => (r.type === 'turn_ended' && data(r).by !== 'review' && data(r).by !== 'learn') || r.type === 'turn_failed')) {
      add('turn_failed', { error: 'server restarted' });
    }

    const queued = rows.slice(lastIndex(emptiesQueue) + 1)
      .filter((r) => r.type === 'card_queued' && r.runId === undefined && (data(r).kind === 'steer' || data(r).kind === 'now'))
      .map((r) => data(r));
    const media = queued.flatMap((d) => (Array.isArray(d.media) ? d.media : []));   // a recovered steer keeps its attachments in the row
    if (queued.length) add('cards_unsent', { cards: queued.map((d) => d.card as string), ...(media.length ? { media } : {}) });

    const st = lastIndex((r) => r.type === 'status');
    const status = st >= 0 ? data(rows[st]!).status : 'idle';
    if (status !== 'idle' && status !== 'closed') add('status', { status: 'idle' });
  }

  for (const r of store.listParallel()) {
    if (r.phase === 'setup' || r.phase === 'merging' || r.phase === 'gating') {
      store.patchParallel(r.id, { phase: 'interrupted', job: { words: `The server stopped during ${r.phase}.` } });
    }
  }
  // The newest 50 ended items, oldest first.
  if (past) past.push(...found.sort((a, b) => a.endedAt! - b.endedAt!).slice(-50));
  if (past && past.length > 50) past.splice(0, past.length - 50);
  return last;
}
