// W48 T4: park and resume. Park stops new work, writes where each chat is, and pauses what runs at a safe point; Resume picks one item up on a click.
// Pure of the server: server.ts fills `ParkHost`. Nothing here calls a model.
import type { LogRow } from '../../store.js';
import { PARK_STOP_TEXT, cutKey, mergeCuts, parallelRound, readPark, rekeyParallel, turnKey, writePark, type Cut, type Park } from '../../park/cuts.js';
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
  /** `only`: the background work of this chat. */
  stopBackground(why: string, only?: string): void;
  /** Tells the agent of this chat something after its next tool round. */
  tell(id: string, text: string): void;
  /** W66: tells the agent of a running turn, after its tool round, that Reins is parking. */
  askWrapUp(id: string): void;
  /** Takes that back. False: the agent was told already, or its turn is over. */
  dropWrapUp(id: string): boolean;
  /** The scheduled job run this chat is, if any. */
  scheduled(id: string): boolean;
  /** The parallel run this chat is a task of, while that run is open. */
  parallelOf(id: string): string | undefined;
  scheduler: { stop(): void; start(): void };
  message(id: string, text: string): ParkAck;
  resumeRun(id: string, runId: string): ParkAck;
  resumeParallel(parallelId: string): ParkAck;
  missed(since: number): Missed[];
  redact(s: string): string;
  /** The stream's `park` event. */
  changed(): void;
  /** This chat's item was resumed or dismissed: what waited for it (a wake) may go now (final review B1). */
  settled(id: string): void;
  /** How long a wait polls between looks (tests make it short). */
  pollMs?: number;
  /** How long a manual park lets an agent wrap up before its turn is stopped (tests make it short). */
  wrapMs?: number;
}
const WRAP_MS = 60_000;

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
  /** The park came from Reins closing, not from the person. */
  let auto = false;
  let state: Park | undefined = readPark(host.dir);
  let stopped: Stopped | undefined;
  /** Bumped by Unpark: a wait of an older park gives up. */
  let generation = 0;
  /** The items of the turns a manual park lets wrap up now, not stopped yet. */
  const wrapping = new Set<string>();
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
      out.push({ key: turnKey(state?.items ?? [], cutKey.turn(chat.id, rows)), sessionId: chat.id, what: host.scheduled(chat.id) ? 'scheduled' : 'turn', ...(calls.length ? { calls } : {}) });
    }
    for (const r of openBg(rows)) {
      const d = data(r);
      out.push({ key: cutKey.bg(chat.id, d.bg, r.seq), sessionId: chat.id, what: 'background', bg: { command: host.redact(String(d.command ?? '')), cwd: String(d.cwd ?? ''), name: host.redact(String(d.name ?? '')) } });
    }
    const pid = host.parallelOf(chat.id);
    return pid && out.length ? [{ key: cutKey.parallel(pid, parallelRound(state?.items ?? [], pid)), sessionId: chat.id, what: 'parallel', parallelId: pid }] : out;
  }

  /** Steps 1 to 6 of the plan. `done` resolves when every busy run has paused and every busy turn has stopped. Twice is fine. */
  /** `only` (W67): park this one chat. Reins itself is not parked: the scheduler and every other chat go on. */
  function park(o: { auto?: boolean; open?: string[]; only?: string } = {}): { state: ParkState; done: Promise<void> } {
    if (o.only === undefined) auto = o.auto === true || (parked && auto);
    if (parked) {
      // A second park (Electron's session-end and then its window close): the auto one stops the turns the manual one still waits on.
      if (o.auto) for (const c of host.sessions()) if (BUSY.has(c.status) && !openRun(host.rows(c.id))) host.stopCard(c.id);
      return { state: view(), done: waits };
    }
    if (o.only === undefined) {
      parked = true;
      stopped = undefined;
      host.scheduler.stop();
    }
    const gen = generation;
    const at = host.now();
    const open = new Set(o.open ?? []);
    const add: Cut[] = [];
    const runs: string[] = [];
    const turns: Array<{ id: string; key?: string | undefined }> = [];
    for (const chat of host.sessions()) {
      if (chat.status === 'closed' || (o.only !== undefined && chat.id !== o.only)) continue;
      const rows = host.rows(chat.id);
      const busy = BUSY.has(chat.status);
      const cuts = cutsOf(chat, rows);
      if (!busy && !cuts.length && !open.has(chat.id)) continue;
      const tagged = cuts.map((c) => ({ ...c, how: 'parked' as const, at }));
      host.row(chat.id, 'park_note', { ...noteOf(rows, chat, host.redact), keys: tagged.map((c) => c.key) });
      add.push(...tagged);
      // A run waiting only on a gate, budget, resume, switch or usd question is at a safe point already: the close detaches it, and a stop card would stop it.
      if (busy && openRun(rows)) { if (!atSafePoint(chat)) runs.push(chat.id); }
      else if (busy) turns.push({ id: chat.id, key: cuts.find((c) => c.what === 'turn' || c.what === 'scheduled')?.key });
    }
    state = { how: 'parked', at, items: mergeCuts(state?.items ?? [], add) };
    save();
    host.stopBackground('Reins parked', o.only);
    const statusOf = (id: string) => host.sessions().find((c) => c.id === id)?.status ?? 'idle';
    const idle = (id: string) => !BUSY.has(statusOf(id));
    // A run pauses at its next step (a stop card is a pause, never `run.stop()`), which is a `run_paused` row after the park, or the chat ends.
    const runWaits = runs.map(async (id) => {
      const from = host.rows(id).at(-1)?.seq ?? 0;
      host.stopCard(id);
      await until(gen, () => idle(id) || host.rows(id).some((r) => r.seq > from && r.type === 'run_paused'));
    });
    // A plain turn: an auto park stops it at once; a manual park tells the agent, which ends the turn itself, and stops it only after `wrapMs`.
    // A call waiting on its question has not started, so it is not waited on.
    const turnWaits = turns.map(async ({ id, key }) => {
      const from = host.rows(id).at(-1)?.seq ?? 0;
      if (!o.auto) {
        host.askWrapUp(id);
        if (key) wrapping.add(key);
        const end = Date.now() + (host.wrapMs ?? WRAP_MS);
        await until(gen, () => statusOf(id) !== 'running' || Date.now() > end || (!!key && !wrapping.has(key)));
      }
      if (gen !== generation || closed) return;
      if (!o.auto && key && !wrapping.delete(key)) return;   // the person wrote in it meanwhile (`wentOn`)
      if (idle(id)) {
        // Wrapped up only when the agent ended the turn itself: a failed or a stopped one was cut.
        const end = host.rows(id).filter((r) => r.seq > from && (r.type === 'turn_failed' || (r.type === 'turn_ended' && !data(r).by))).at(-1);
        const item = state?.items.find((c) => !c.state && c.key === key);
        if (item && end?.type === 'turn_ended' && !data(end).stopped) { item.wrapped = true; delete item.calls; save(); }
        return;
      }
      host.stopCard(id);
      await until(gen, () => idle(id));
    });
    waits = Promise.all([...runWaits, ...turnWaits]).then(() => undefined);
    return { state: view(), done: waits };
  }

  /** W66: the person told the agent to stop here and go on later. Only this chat gets an item; Reins itself is not parked. */
  function parkChat(id: string): void {
    const chat = host.sessions().find((c) => c.id === id);
    if (!chat) return;
    const rows = host.rows(id);
    const at = host.now();
    const item: Cut = { key: turnKey(state?.items ?? [], cutKey.turn(id, rows)), sessionId: id, what: 'turn', wrapped: true, how: 'parked', at };
    host.row(id, 'park_note', { ...noteOf(rows, chat, host.redact), keys: [item.key] });
    state = { how: 'parked', at, items: mergeCuts(state?.items ?? [], [item]) };
    save();
  }

  /** W66, W67: the person wrote in a parked chat: it goes on, so its items are done (an open one would hold the chat's wakes). A paused run is resumed. */
  function wentOn(id: string): void {
    const mine = (state?.items ?? []).filter((c) => !c.state && c.sessionId === id);
    if (!mine.length) return;
    const busy = host.sessions().find((c) => c.id === id)?.status;
    for (const c of mine) {
      if (c.what === 'parallel') continue;   // its Resume is of the whole parallel run
      if (c.what === 'run') { if (busy === 'waiting') act(c.key, 'resume'); continue; }
      if (wrapping.delete(c.key)) host.dropWrapUp(id);
      if (c.bg) host.tell(id, `[Reins] The background command "${c.bg.command}" in ${c.bg.cwd} was stopped when this chat was parked. Start it again only if it is still needed.`);
      c.state = 'resumed';
    }
    save();
    host.settled(id);
  }

  /** W67: the person answered a question of this chat's run in the chat itself, so the run goes on (or ended) without Resume. */
  function answered(id: string): void {
    const mine = (state?.items ?? []).filter((c) => !c.state && c.what === 'run' && c.sessionId === id);
    for (const c of mine) c.state = 'resumed';
    if (mine.length) save();
  }

  function release(): void {
    parked = false;
    generation++;
    host.scheduler.start();
    host.changed();
  }
  /** W66: the turns a park still waited on go on. An agent not told yet loses its item, for nothing was cut; one that was told ends its turn, so its item stays. */
  function letGo(): void {
    const free: string[] = [];
    for (const c of state?.items ?? []) {
      if (c.state || !wrapping.has(c.key)) continue;
      if (host.dropWrapUp(c.sessionId)) { c.state = 'resumed'; free.push(c.sessionId); } else { c.wrapped = true; delete c.calls; }
    }
    if (wrapping.size) save();
    wrapping.clear();
    for (const id of free) host.settled(id);
  }
  function unpark(): ParkState {
    if (parked) { release(); letGo(); }
    return view();
  }
  /** W67: the person sends something to this chat. That is a wish to go on, so a park by hand ends; the other chats keep their items. An auto park (Reins closes) stays. */
  function wrote(id: string): void {
    if (parked && !auto) unpark();
    // An idle chat goes on when its message row is written (`wentOn` from the server): before that, a waiting wake would start the turn first.
    if (!parked && BUSY.has(host.sessions().find((c) => c.id === id)?.status ?? 'idle')) wentOn(id);
  }

  /** The words a resumed turn starts with. */
  function resumeText(c: Cut): string {
    const how = c.how ?? state?.how ?? 'parked';
    const at = new Date(c.at ?? state?.at ?? host.now()).toLocaleString();
    if (c.wrapped) return `[Reins resume] This chat was parked at ${at}. You wrapped up then: your last message says where you were and what is next. Background work was stopped; start it again only if it is still needed. Go on from there.`;
    const rows = host.rows(c.sessionId);
    const n = data(rows.filter((r) => r.type === 'park_note').at(-1) ?? ({ data: {} } as LogRow));
    const where = [n.doing, n.done, n.next, n.running].filter((s) => typeof s === 'string' && s).join(' ') || 'no note was written';
    const calls = c.calls?.length ? c.calls.join('; ') : 'none';
    const bg = c.bg ? ` The background command "${c.bg.command}" in ${c.bg.cwd} was stopped. Start it again only if it is still needed.` : '';
    return host.redact(`[Reins resume] Reins was ${how === 'sudden' ? 'stopped suddenly' : 'parked'} at ${at}. Where we were: ${where}. These calls were cut and may or may not have run: ${calls}.${bg} Check what they did before you run them again, then go on.`);
  }

  /** Auto-approve stays as the owner set it (W66, his rule: no prompt stops it). The resume text tells the model to check what the cut calls did first. */
  const turnResume = (c: Cut): ParkAck => {
    if (BUSY.has(host.sessions().find((x) => x.id === c.sessionId)?.status ?? 'idle')) return { ok: false, status: 409, error: 'The chat is still busy. Wait until it stops.' };
    return host.message(c.sessionId, resumeText(c));
  };
  // A command that held a key comes back from the log with `[key NAME]` (or the held marker) in place of it: it cannot run again.
  const bgResume = (c: Cut): ParkAck => (/\[key [^\]]+\]|\[hidden: /.test(c.bg?.command ?? '')
    ? { ok: false, status: 409, error: 'This command held a saved key, so Reins cannot start it again. Start it yourself in the chat.' }
    : turnResume(c));
  /** Resume per kind (review non-blocking 8): one entry per `Cut['what']`. */
  const RESUME: Record<Cut['what'], (c: Cut) => ParkAck> = {
    turn: turnResume,
    scheduled: turnResume,
    background: bgResume,
    run: (c) => host.resumeRun(c.sessionId, c.runId!),
    parallel: (c) => host.resumeParallel(c.parallelId!),
  };

  /** Parked again after a Resume that failed (final review non-blocking 5): what unpark let go is held again. */
  function repark(gen: number): void {
    parked = true;
    generation = gen;   // the waits of this park never saw the gap: they go on
    host.scheduler.stop();
    host.changed();
  }

  /** Resume or Dismiss one item. Resume clears parked first (review B3), so the work it starts is let through; a failed Resume parks again. */
  function act(key: string, what: 'resume' | 'dismiss'): ParkAck & { state?: ParkState } {
    const item = state?.items.find((c) => c.key === key);
    if (!item) return { ok: false, status: 404, error: 'There is no such item.' };
    if (item.state) return { ok: false, status: 409, error: `This item was already ${item.state}.` };
    const was = parked;
    if (what === 'resume') {
      const gen = generation;
      if (was) release();
      const a = RESUME[item.what](item);
      if (!a.ok) { if (was) repark(gen); return a; }
    }
    item.state = what === 'resume' ? 'resumed' : 'dismissed';
    save();
    if (what === 'resume' && was) letGo();   // not parked: a chat that wraps up now was parked alone, and stays so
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
    const add = rekeyParallel(state?.items ?? [], found).map((c) => ({ ...c, ...(c.what === 'turn' ? { key: turnKey(state?.items ?? [], c.key) } : {}), ...(c.what === 'turn' && host.scheduled(c.sessionId) ? { what: 'scheduled' as const } : {}), how, at }));
    if (!state && !add.length) return;
    state = { how, at: sudden || !state ? at : state.at, items: mergeCuts(state?.items ?? [], add) };
    writePark(host.dir, state);   // before the chats open: a crash in that gap must not lose them (review non-blocking 10)
  }

  function view(): ParkState {
    const titles = new Map(host.sessions().map((c) => [c.id, c.title]));
    const items = (state?.items ?? []).filter((c) => !c.state).map((c) => ({ ...c, ...(wrapping.has(c.key) ? { wrapped: true as const } : {}), title: titles.get(c.sessionId) ?? '', how: c.how ?? state!.how, at: c.at ?? state!.at }));
    return { parked, ...(state ? { how: state.how, at: state.at } : {}), items, missed: host.missed(missedSince), ...(stopped ? { stopped } : {}) };
  }

  return {
    park, parkChat, wrote, wentOn, answered, unpark, act, dismissAll, boot, view,
    /** The server closes: every wait of a park ends now (park.json and the notes are already written). */
    close: () => { closed = true; },
    parked: () => parked,
    /** This chat has an open item: it starts nothing by itself until Resume, Dismiss or a message of the person. The scheduler ends such a run as stopped, not failed. */
    cut: (id: string) => (state?.items ?? []).some((c) => !c.state && c.sessionId === id),
    stopText: PARK_STOP_TEXT,
  };
}
export type ParkApi = ReturnType<typeof createPark>;
