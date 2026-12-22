// W48 T4: park and resume. Park stops new work, writes where each chat is, and pauses what runs at a safe point; Resume picks one item up on a click.
// Pure of the server: server.ts fills `ParkHost`. Nothing here calls a model.
import type { LogRow } from '../../store.js';
import { PARK_STOP_TEXT, cutKey, mergeCuts, parallelRound, readPark, rekeyParallel, writePark, type Cut, type Park } from '../../park/cuts.js';
import { noteOf, openCalls } from '../../park/note.js';
import { readStop, type Stopped } from '../../last-run.js';

export const PARKED_WORDS = 'Reins is parked. Resume an item or press Unpark.';

/** `asks`: the kinds of the questions open in the chat now. */
export interface ParkChat { id: string; title: string; cwd: string; status: string; asks: string[] }
export interface ParkAck { ok: boolean; error?: string; status?: number }
export interface Missed { job: string; name: string; at: number; done: 'ran once now' | 'skipped' }
/** One item as `GET /api/park` gives it: the cut, its chat's title, and how it was cut. */
export type ParkItem = Cut & { title: string; how: Park['how']; at: number };
/** `stopped` (W58): how the last server ended, when nobody asked it to; until Dismiss all or a new park. */
export interface ParkState { parked: boolean; how?: Park['how']; at?: number; items: ParkItem[]; missed: Missed[]; stopped?: Stopped }

export interface ParkHost {
  dir: string;
  now(): number;
  sessions(): ParkChat[];
  rows(id: string): LogRow[];
  /** Appends a row in the chat and sends it to the stream. */
  row(id: string, type: string, data: Record<string, unknown>): void;
  /** Park's stop card (`PARK_STOP_TEXT`): a run pauses at its next step, a plain turn stops. */
  stopCard(id: string): void;
  stopBackground(why: string): void;
  /** The scheduled job run this chat is, if any. */
  scheduled(id: string): boolean;
  /** The parallel run this chat is a task of, while that run is open. */
  parallelOf(id: string): string | undefined;
  /** The task chats of a parallel run. */
  parallelChats(parallelId: string): string[];
  scheduler: { stop(): void; start(): void };
  message(id: string, text: string): ParkAck;
  resumeRun(id: string, runId: string): ParkAck;
  resumeParallel(parallelId: string): ParkAck;
  /** Auto-approve off in this chat until `autoBack` (review B5). */
  autoOff(id: string): void;
  autoBack(id: string): void;
  missed(since: number): Missed[];
  redact(s: string): string;
  /** The stream's `park` event. */
  changed(): void;
  /** This chat's item was resumed or dismissed: what waited for it (a wake) may go now (final review B1). */
  settled(id: string): void;
  /** How long a wait polls between looks (tests make it short). */
  pollMs?: number;
}

const data = (r: LogRow) => (r.data ?? {}) as Record<string, any>;
const ENDED = new Set(['run_finished', 'run_stopped']);
const BUSY = new Set(['running', 'waiting']);
/** The questions a server close detaches a run on (session.ts `shutdown`): a run waiting only on these is already at a safe point, and a stop card would answer it with stop. */
const DETACHES = new Set(['gate', 'budget', 'resume', 'switch', 'usd']);
const atSafePoint = (chat: ParkChat) => chat.status === 'waiting' && chat.asks.length > 0 && chat.asks.every((k) => DETACHES.has(k));

/** The run this chat has open now (started, not ended, not left detached by an older start), if any. */
function openRun(rows: LogRow[]): string | undefined {
  const ids = [...new Set(rows.filter((r) => r.type === 'run_started').map((r) => r.runId!))];
  return ids.filter((rid) => {
    const own = rows.filter((r) => r.runId === rid);
    return !own.some((r) => ENDED.has(r.type)) && own.at(-1)?.type !== 'run_detached';
  }).at(-1);
}

/** The background items started and not ended, in log order. */
function openBg(rows: LogRow[]): LogRow[] {
  const open = new Map<unknown, LogRow>();
  for (const r of rows) {
    if (r.type === 'bg_started') open.set(data(r).bg, r);
    else if (r.type === 'bg_ended') open.delete(data(r).bg);
  }
  return [...open.values()];
}

export function createPark(host: ParkHost) {
  /** The missed scheduled jobs shown are those from this time on: the start, then the last Dismiss all (final review non-blocking 7). */
  let missedSince = host.now();
  let parked = false;
  let state: Park | undefined = readPark(host.dir);
  let stopped: Stopped | undefined;
  /** The chats a resumed turn runs in with auto-approve off. */
  const resuming = new Set<string>();
  /** Bumped by Unpark: a wait of an older park gives up. */
  let generation = 0;
  let waits: Promise<void> = Promise.resolve();

  const save = () => { if (state) writePark(host.dir, state); host.changed(); };
  const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
  /** Polls until `done`, or until an Unpark makes this park old. No timer of its own beyond the poll. */
  const until = async (gen: number, done: () => boolean) => { while (gen === generation && !closed && !done()) await sleep(host.pollMs ?? 50); };
  /** Set by `close()`: the server is going, so no wait reads its chats again (the store may be closed). */
  let closed = false;

  /** What this chat has that a park cuts. `turn` stands for the chat's turn, `scheduled` when the chat is a scheduled run. */
  function cutsOf(chat: ParkChat, rows: LogRow[]): Cut[] {
    const out: Cut[] = [];
    const busy = BUSY.has(chat.status);
    const rid = openRun(rows);
    if (busy && rid) out.push({ key: cutKey.run(chat.id, rid, rows), sessionId: chat.id, what: 'run', runId: rid });
    else if (busy) {
      const calls = openCalls(rows).map(host.redact);
      out.push({ key: cutKey.turn(chat.id, rows), sessionId: chat.id, what: host.scheduled(chat.id) ? 'scheduled' : 'turn', ...(calls.length ? { calls } : {}) });
    }
    for (const r of openBg(rows)) {
      const d = data(r);
      out.push({ key: cutKey.bg(chat.id, d.bg, r.seq), sessionId: chat.id, what: 'background', bg: { command: host.redact(String(d.command ?? '')), cwd: String(d.cwd ?? ''), name: host.redact(String(d.name ?? '')) } });
    }
    const pid = host.parallelOf(chat.id);
    return pid && out.length ? [{ key: cutKey.parallel(pid, parallelRound(state?.items ?? [], pid)), sessionId: chat.id, what: 'parallel', parallelId: pid }] : out;
  }

  /** Steps 1 to 6 of the plan. `done` resolves when every busy run has paused and every busy turn has stopped. Twice is fine. */
  function park(o: { auto?: boolean; open?: string[] } = {}): { state: ParkState; done: Promise<void> } {
    if (parked) {
      // A second park (Electron's session-end and then its window close): the auto one stops the turns the manual one still waits on.
      if (o.auto) for (const c of host.sessions()) if (BUSY.has(c.status) && !openRun(host.rows(c.id))) host.stopCard(c.id);
      return { state: view(), done: waits };
    }
    parked = true;
    stopped = undefined;
    const gen = generation;
    const at = host.now();
    host.scheduler.stop();
    const open = new Set(o.open ?? []);
    const add: Cut[] = [];
    const runs: string[] = [];
    const turns: string[] = [];
    for (const chat of host.sessions()) {
      if (chat.status === 'closed') continue;
      const rows = host.rows(chat.id);
      const busy = BUSY.has(chat.status);
      const cuts = cutsOf(chat, rows);
      if (!busy && !cuts.length && !open.has(chat.id)) continue;
      const tagged = cuts.map((c) => ({ ...c, how: 'parked' as const, at }));
      host.row(chat.id, 'park_note', { ...noteOf(rows, chat, host.redact), keys: tagged.map((c) => c.key) });
      add.push(...tagged);
      // A run waiting only on a gate, budget, resume, switch or usd question is at a safe point already: the close detaches it, and a stop card would stop it.
      if (busy && openRun(rows)) { if (!atSafePoint(chat)) runs.push(chat.id); }
      else if (busy) turns.push(chat.id);
    }
    state = { how: 'parked', at, items: mergeCuts(state?.items ?? [], add) };
    save();
    host.stopBackground('Reins parked');
    const statusOf = (id: string) => host.sessions().find((c) => c.id === id)?.status ?? 'idle';
    const idle = (id: string) => !BUSY.has(statusOf(id));
    // A run pauses at its next step (a stop card is a pause, never `run.stop()`), which is a `run_paused` row after the park, or the chat ends.
    const runWaits = runs.map(async (id) => {
      const from = host.rows(id).at(-1)?.seq ?? 0;
      host.stopCard(id);
      await until(gen, () => idle(id) || host.rows(id).some((r) => r.seq > from && r.type === 'run_paused'));
    });
    // A plain turn: an auto park stops it at once; a manual park lets the tool call in flight finish first. A call waiting on its question has not started, so it is not waited on.
    const turnWaits = turns.map(async (id) => {
      if (!o.auto) await until(gen, () => statusOf(id) !== 'running' || openCalls(host.rows(id)).length === 0);
      if (gen !== generation || closed || idle(id)) return;
      host.stopCard(id);
      await until(gen, () => idle(id));
    });
    waits = Promise.all([...runWaits, ...turnWaits]).then(() => undefined);
    return { state: view(), done: waits };
  }

  function unpark(): ParkState {
    if (parked) {
      parked = false;
      generation++;
      host.scheduler.start();
      host.changed();
    }
    return view();
  }

  /** The words a resumed turn starts with. */
  function resumeText(c: Cut): string {
    const how = c.how ?? state?.how ?? 'parked';
    const at = new Date(c.at ?? state?.at ?? host.now()).toLocaleString();
    const rows = host.rows(c.sessionId);
    const n = data(rows.filter((r) => r.type === 'park_note').at(-1) ?? ({ data: {} } as LogRow));
    const where = [n.doing, n.done, n.next, n.running].filter((s) => typeof s === 'string' && s).join(' ') || 'no note was written';
    const calls = c.calls?.length ? c.calls.join('; ') : 'none';
    const bg = c.bg ? ` The background command "${c.bg.command}" in ${c.bg.cwd} was stopped. Start it again only if it is still needed.` : '';
    return host.redact(`[Reins resume] Reins was ${how === 'sudden' ? 'stopped suddenly' : 'parked'} at ${at}. Where we were: ${where}. These calls were cut and may or may not have run: ${calls}.${bg} Check what they did before you run them again, then go on.`);
  }

  /** A turn the resume starts runs with auto-approve off until it ends. */
  const turnResume = (c: Cut): ParkAck => {
    if (BUSY.has(host.sessions().find((x) => x.id === c.sessionId)?.status ?? 'idle')) return { ok: false, status: 409, error: 'The chat is still busy. Wait until it stops.' };
    host.autoOff(c.sessionId);
    const a = host.message(c.sessionId, resumeText(c));
    if (a.ok) resuming.add(c.sessionId);
    else host.autoBack(c.sessionId);
    return a;
  };
  // A command that held a key comes back from the log with `[key NAME]` (or the held marker) in place of it: it cannot run again.
  const bgResume = (c: Cut): ParkAck => (/\[key [^\]]+\]|\[hidden: /.test(c.bg?.command ?? '')
    ? { ok: false, status: 409, error: 'This command held a saved key, so Reins cannot start it again. Start it yourself in the chat.' }
    : turnResume(c));
  /**
   * A run cut by a sudden stop may repeat its cut step, so it runs with auto-approve off in each of `chats` until that
   * chat is idle (final review non-blocking 6). A plain park paused it at a step, so it resumes as it was.
   */
  const guarded = (c: Cut, chats: string[], go: () => ParkAck): ParkAck => {
    if ((c.how ?? state?.how) !== 'sudden') return go();
    for (const id of chats) host.autoOff(id);
    const a = go();
    for (const id of chats) { if (a.ok) resuming.add(id); else host.autoBack(id); }
    return a;
  };
  /** Resume per kind (review non-blocking 8): one entry per `Cut['what']`. */
  const RESUME: Record<Cut['what'], (c: Cut) => ParkAck> = {
    turn: turnResume,
    scheduled: turnResume,
    background: bgResume,
    run: (c) => guarded(c, [c.sessionId], () => host.resumeRun(c.sessionId, c.runId!)),
    parallel: (c) => guarded(c, host.parallelChats(c.parallelId!), () => host.resumeParallel(c.parallelId!)),
  };

  /** Parked again after a Resume that failed (final review non-blocking 5): what unpark let go is held again. */
  function repark(): void {
    parked = true;
    host.scheduler.stop();
    host.changed();
  }

  /** Resume or Dismiss one item. Resume clears parked first (review B3), so the work it starts is let through; a failed Resume parks again. */
  function act(key: string, what: 'resume' | 'dismiss'): ParkAck & { state?: ParkState } {
    const item = state?.items.find((c) => c.key === key);
    if (!item) return { ok: false, status: 404, error: 'There is no such item.' };
    if (item.state) return { ok: false, status: 409, error: `This item was already ${item.state}.` };
    if (what === 'resume') {
      const was = parked;
      unpark();
      const a = RESUME[item.what](item);
      if (!a.ok) { if (was) repark(); return a; }
    }
    item.state = what === 'resume' ? 'resumed' : 'dismissed';
    save();
    host.settled(item.sessionId);
    return { ok: true, state: view() };
  }

  function dismissAll(): ParkState {
    const ids = new Set((state?.items ?? []).filter((c) => !c.state).map((c) => c.sessionId));
    for (const c of state?.items ?? []) c.state ??= 'dismissed';
    missedSince = host.now() + 1;
    stopped = undefined;
    if (state) save(); else host.changed();
    for (const id of ids) host.settled(id);
    return view();
  }

  /** At start, after `recover`: the stale lock says how, and the cuts recover found join the last park's (one per key). Never parked (review B4). */
  function boot(sudden: boolean, found: Cut[]): void {
    // W58: read before this server writes its own trace. After a sudden stop, its time is the time of the cut.
    stopped = readStop(host.dir);
    const at = (sudden && stopped?.at) || host.now();
    const how: Park['how'] = sudden ? 'sudden' : state?.how ?? 'parked';
    const add = rekeyParallel(state?.items ?? [], found).map((c) => ({ ...c, ...(c.what === 'turn' && host.scheduled(c.sessionId) ? { what: 'scheduled' as const } : {}), how, at }));
    if (!state && !add.length) return;
    state = { how, at: sudden || !state ? at : state.at, items: mergeCuts(state?.items ?? [], add) };
    writePark(host.dir, state);   // before the chats open: a crash in that gap must not lose them (review non-blocking 10)
  }

  /** The chat's work ended: a resumed turn gets its auto-approve back. */
  function idle(id: string): void {
    if (resuming.delete(id)) host.autoBack(id);
  }

  function view(): ParkState {
    const titles = new Map(host.sessions().map((c) => [c.id, c.title]));
    const items = (state?.items ?? []).filter((c) => !c.state).map((c) => ({ ...c, title: titles.get(c.sessionId) ?? '', how: c.how ?? state!.how, at: c.at ?? state!.at }));
    return { parked, ...(state ? { how: state.how, at: state.at } : {}), items, missed: host.missed(missedSince), ...(stopped ? { stopped } : {}) };
  }

  return {
    park, unpark, act, dismissAll, boot, idle, view,
    /** The server closes: every wait of a park ends now (park.json and the notes are already written). */
    close: () => { closed = true; },
    parked: () => parked,
    /** A scheduled run's chat that is an open item: the scheduler ends it as stopped, not failed. */
    cut: (id: string) => (state?.items ?? []).some((c) => !c.state && c.sessionId === id),
    stopText: PARK_STOP_TEXT,
  };
}
export type ParkApi = ReturnType<typeof createPark>;
