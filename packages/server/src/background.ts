// W33 D3: the background registry. One per server. An item is a command that was detached from a shell call (or a set of helpers); it has an id `b1`, `b2`, ...
// A shell item keeps a rolling redacted buffer, writes its redacted output (up to LOG_MAX) to `<outDir>/bg-<id>.log` (the chat's spill folder, so Read and Grep open it),
// and ends on its own exit, a stop, `bg.maxMinutes`, or the server closing. It logs `bg_started` and `bg_ended` rows; `onEnd` runs once per item.
import fs from 'node:fs';
import path from 'node:path';
import { stopHeld } from './proc.js';
import type { BgChat } from './mods/types.js';

/** Characters of output kept in memory per item: only the last 2,000 are ever read (the last line, the wake). The log file keeps more (LOG_MAX). */
export const BUFFER = 4_000;
/** A command that never stops printing must not fill the disk: its log stops growing here. The command goes on. */
export const LOG_MAX = 100 * 1024 * 1024;
/** After the command exits, how long its pipes get to drain before the item ends anyway (a grandchild may hold them open). */
const DRAIN_MS = 200;
/** After a stop, how long a helpers set gets to close its helpers and say what they cost. Then it ends with its cost not known. */
export const STOP_WAIT_MS = 10_000;
/** The longest wait one timer takes: Node fires a longer one at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface BgItem {
  id: string;
  sessionId: string;
  kind: 'shell' | 'helpers';
  name: string;
  command?: string;
  cwd: string;
  startedAt: number;
  endedAt?: number;
  exit?: number;
  why?: string;
  cost?: number;
  unknown?: boolean;
  /** W49 T9: a helpers set in which a helper failed (why says which and why). W53: also a command that could not run or ran over its limit. */
  failed?: boolean;
  lastLine: string;
  log: string;
  stoppedBy?: 'agent' | 'person' | 'close';
  /** W58: some output could not be written to `log`; the chat was told once. */
  lost?: boolean;
}

/** What a shell item is handed at `start` (`held`): the held child, and the per-stream decoders and redactors the shell had already begun with. */
export interface HeldShell {
  child: import('node:events').EventEmitter & { stdout?: NodeJS.ReadableStream | null; stderr?: NodeJS.ReadableStream | null; pid?: number };
  link: { destroy(): unknown };
  /** How long the holder gets to end the command (`spawnHeld`). */
  graceMs?: number;
  pipes: Array<{ dec: { write(b: Buffer): string; end(): string }; red: { push(t: string): string; end(): string } }>;
  /** Output already seen, redacted: goes first into the log and the buffer. */
  initial: string;
  /** The env a kill helper gets (worked out when it runs). */
  env?: () => NodeJS.ProcessEnv | undefined;
}
/** A helpers item has no process: `stop` ends its work; its owner calls `end`. */
export interface HeldHelpers { stop?: () => void }

export interface BackgroundOptions {
  now?: () => number;
  /** Writes a row in the chat. */
  log(sessionId: string, type: string, data: Record<string, unknown>): void;
  onEnd?(item: BgItem): void;
  /** The `bg.maxMinutes` setting now; 0 or none: no limit. */
  maxMinutes?: () => number;
  /** The size in bytes at which a log stops growing (tests make it small). */
  logMax?: number;
}

interface Live {
  item: BgItem;
  buf: string;
  held?: HeldShell | HeldHelpers;
  timers: Array<ReturnType<typeof setTimeout>>;
  kill?: () => void;
  /** Why the time limit ended a helpers set: its owner's later `end` brings the cost, not the reason. */
  over?: { why: string; failed: true };
  finish(by: { exit?: number; why?: string; cost?: number; unknown?: boolean; failed?: boolean; stoppedBy?: BgItem['stoppedBy'] }): void;
}

const lastLineOf = (buf: string) => (buf.slice(-2000).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) ?? '').slice(0, 200);

export function createBackground(o: BackgroundOptions) {
  const now = o.now ?? Date.now;
  const items = new Map<string, Live>();
  let n = 0;
  let old: BgItem[] = [];
  const num = (id: string) => Number(/^b(\d+)$/.exec(id)?.[1] ?? 0);

  const start = (sessionId: string, a: Parameters<BgChat['start']>[0]): { id: string; log: string } => {
    const id = `b${++n}`;
    const log = path.join(a.outDir, `bg-${id}.log`);
    const item: BgItem = { id, sessionId, kind: a.kind, name: a.name, ...(a.command !== undefined ? { command: a.command } : {}), cwd: a.cwd, startedAt: now(), lastLine: '', log };
    const live: Live = { item, buf: '', held: a.held as Live['held'], timers: [], finish: () => undefined };
    items.set(id, live);
    let lostWhy: string | undefined;
    let announced = false;   // the note comes after the item's `bg_started` row
    const lostNote = () => o.log(sessionId, 'note', { text: `The output of background ${id} could not be saved: ${lostWhy}` });
    const lose = (e: unknown) => {
      if (item.lost) return;
      item.lost = true;
      lostWhy = e instanceof Error ? e.message : String(e);
      if (announced) lostNote();
    };
    // ponytail: the log is written with appendFileSync; a very chatty command blocks the loop a little. A write stream would not.
    const max = o.logMax ?? LOG_MAX;
    let size = 0;
    let full = false;
    const toLog = (text: string) => {
      if (full) return;
      const bytes = Buffer.byteLength(text);
      // The piece that would pass the limit is left out whole (never half a character), and the log says why it ends.
      full = size + bytes > max;
      size += bytes;
      try { fs.appendFileSync(log, full ? `\n[Reins: this log reached ${Math.round(max / (1024 * 1024))} MB, so no more output is written here. The command goes on.]\n` : text); } catch (e) { lose(e); }   // a full disk must not end the chat
    };
    const write = (text: string) => {
      if (text === '') return;
      toLog(text);
      live.buf = (live.buf + text).slice(-BUFFER);
      item.lastLine = lastLineOf(live.buf) || item.lastLine;
    };
    try {
      fs.mkdirSync(a.outDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(log, '');
    } catch (e) { if (a.kind === 'shell') lose(e); }
    const held = a.held as HeldShell | undefined;
    if (a.kind === 'shell' && held?.child) write(held.initial);
    o.log(sessionId, 'bg_started', { bg: id, kind: a.kind, name: a.name, ...(a.command !== undefined ? { command: a.command } : {}), cwd: a.cwd, log });
    announced = true;
    if (item.lost) lostNote();

    live.finish = (end) => {
      if (item.endedAt !== undefined) return;
      const by = { ...end, ...live.over };
      for (const t of live.timers) clearTimeout(t);
      if (held?.pipes) for (const p of held.pipes) { write(p.red.push(p.dec.end())); write(p.red.end()); }
      item.endedAt = now();
      if (by.exit !== undefined) item.exit = by.exit;
      if (by.why !== undefined) item.why = by.why;
      if (by.cost !== undefined) item.cost = by.cost;
      if (by.unknown) item.unknown = true;
      if (by.failed) item.failed = true;
      if (by.stoppedBy) item.stoppedBy = by.stoppedBy;
      o.log(sessionId, 'bg_ended', { bg: id, ...(item.exit !== undefined ? { exit: item.exit } : {}), secs: Math.round((item.endedAt - item.startedAt) / 1000), ...(item.why ? { why: item.why } : {}), ...(item.cost !== undefined ? { cost: item.cost } : {}), ...(item.unknown ? { unknown: true } : {}), ...(item.failed ? { failed: true } : {}) });
      try { o.onEnd?.({ ...item }); } catch { /* a hook must not stop the others */ }
    };

    if (a.kind === 'shell' && held?.child) {
      const { child, pipes } = held;
      let exited: number | undefined;
      [child.stdout, child.stderr].forEach((s, i) => {
        s?.on('data', (b: Buffer) => { if (item.endedAt === undefined && pipes[i]) write(pipes[i]!.red.push(pipes[i]!.dec.write(b))); });
        s?.on('error', () => {});
      });
      const kill = () => stopHeld(held as unknown as Parameters<typeof stopHeld>[0], held.env);
      child.on('exit', (code: number | null) => {
        exited = code ?? undefined;
        live.timers.push(setTimeout(() => live.finish(exited !== undefined ? { exit: exited } : {}), DRAIN_MS));
      });
      child.on('close', () => live.finish(exited !== undefined ? { exit: exited } : {}));
      child.on('error', (e: Error) => live.finish({ why: `could not run: ${e.message}`, failed: true }));
      // Stopping ends the item at once (the exit code is not wanted); the holder then ends the tree.
      live.kill = () => { const cancel = kill(); child.once('close', cancel); };
    }
    const mins = o.maxMinutes?.() ?? 0;
    if (mins > 0) {
      const over = { why: `ran over ${mins} minutes`, failed: true as const };
      const arm = (ms: number) => {
        live.timers.push(setTimeout(() => {
          if (ms > MAX_TIMER_MS) return arm(ms - MAX_TIMER_MS);
          if (a.kind === 'shell') live.finish(over);
          else if (item.stoppedBy) return; // already stopping
          else live.over = over;
          stopLive(live);
        }, Math.min(ms, MAX_TIMER_MS)));
      };
      arm(mins * 60_000);
    }
    return { id, log };
  };

  const stopLive = (live: Live) => {
    if (live.kill) { live.kill(); return; }
    if (live.item.endedAt === undefined) live.timers.push(setTimeout(() => live.finish({ why: 'stopped', unknown: true }), STOP_WAIT_MS));
    (live.held as HeldHelpers | undefined)?.stop?.();
  };

  const stop = (id: string, by: 'agent' | 'person' | 'close', why?: string, sessionId?: string): boolean => {
    const live = items.get(id);
    if (!live || live.item.endedAt !== undefined || (sessionId !== undefined && live.item.sessionId !== sessionId)) return false;
    // A shell item ends now; a helpers item ends when its owner calls `end` after its work stops.
    if (live.item.kind === 'shell') live.finish({ stoppedBy: by, ...(why ? { why } : {}) });
    else live.item.stoppedBy = by;
    stopLive(live);
    return true;
  };

  /** A helpers item has no output to take a last line from: its owner sets it. */
  const note = (id: string, line: string, sessionId?: string) => {
    const live = items.get(id);
    if (live && live.item.endedAt === undefined && (sessionId === undefined || live.item.sessionId === sessionId)) live.item.lastLine = line.replace(/\s+/g, ' ').trim().slice(0, 200);
  };

  const view = (l: Live): ReturnType<BgChat['list']>[number] => {
    const i = l.item;
    return { id: i.id, kind: i.kind, name: i.name, state: i.endedAt === undefined ? 'running' : 'ended', startedAt: i.startedAt, ...(i.endedAt !== undefined ? { endedAt: i.endedAt } : {}), ...(i.exit !== undefined ? { exit: i.exit } : {}), ...(i.why ? { why: i.why } : {}), lastLine: i.lastLine, log: i.log };
  };

  return {
    forChat(sessionId: string): BgChat {
      return {
        start: (a) => start(sessionId, a),
        list: () => [...items.values()].filter((l) => l.item.sessionId === sessionId).map(view),
        stop: (id, by) => stop(id, by, undefined, sessionId),
        note: (id, line) => note(id, line, sessionId),
      };
    },
    /** Every item, or one chat's. */
    list: (sessionId?: string): BgItem[] => [...items.values()].filter((l) => sessionId === undefined || l.item.sessionId === sessionId).map((l) => ({ ...l.item })).sort((a, b) => num(a.id) - num(b.id)),
    /** Ended items from before the last restart (from `recover`). They are history only: never in `list`, never stoppable, and ids may repeat across restarts. */
    restore(older: BgItem[]) { old = older.map((i) => ({ ...i })); },
    past: (): BgItem[] => old.map((i) => ({ ...i })),
    stop: (id: string, by: 'agent' | 'person' | 'close') => stop(id, by),
    /** `only`: the items of this chat. */
    stopAll(why: string, only?: string) { for (const id of items.keys()) stop(id, 'close', why, only); },
    /** Items running now. */
    count: (sessionId?: string) => [...items.values()].filter((l) => l.item.endedAt === undefined && (sessionId === undefined || l.item.sessionId === sessionId)).length,
    /** Ends an item that has no process of its own (a helpers set). */
    end(id: string, by: { exit?: number; why?: string; cost?: number; unknown?: boolean; failed?: boolean }) { items.get(id)?.finish(by); },
    /** Ids go on from `last` (the highest `bg` number the log already holds), so a restart never reuses an id or its log file. */
    seed(last: number) { n = Math.max(n, last); },
    /** The last `max` characters of an item's output (the wake message). */
    tail(id: string, max: number): string { return items.get(id)?.buf.slice(-max) ?? ''; },
  };
}

export type Background = ReturnType<typeof createBackground>;
