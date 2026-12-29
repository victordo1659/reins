// W58: the server leaves a trace of its own end. `<home>/last-run.json` holds its start, a heartbeat and the reason it
// stopped; the next start reads it for the Resume card. Not Node's fatal report: that one writes environment secrets.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { pathToFileURL } from 'node:url';
import { bootTime } from './lock.js';
import { logLine } from './server-log.js';

const BEAT_MS = 30_000;
const MB = 1_048_576;
/** W67, a mod that throws again and again: one log line, then one per mod in this long. */
const QUIET_MS = 300_000;
/** More mod errors than this in a minute and the server ends after all: nothing here can stop one mod's timers. */
const MANY = 100;
/** Enough stack lines to see who called the mod (Node keeps 10). */
const FRAMES = 40;

/** `rssMb` (this process), `freeMb` and `totalMb` (the computer) are missing in a file written before they were added. */
export interface LastRun { pid: number; start: number; alive: number; heapMb: number; limitMb: number; rssMb?: number; freeMb?: number; totalMb?: number; end?: { at: number; why: string; asked: boolean } }
/** What the next start says about the last end. `about`: no reason was written, so `at` is the last heartbeat. */
export interface Stopped { at: number; words: string; about: boolean }

const fileOf = (dir: string) => path.join(dir, 'last-run.json');

export function startTrace(dir: string, o: { proc?: NodeJS.EventEmitter; now?: () => number; redact?: (s: string) => string } = {}) {
  const { proc = process, now = Date.now, redact = (s: string) => s } = o;
  const memory = () => {
    const used = process.memoryUsage();
    return { heapMb: Math.round(used.heapUsed / MB), limitMb: Math.round(v8.getHeapStatistics().heap_size_limit / MB), rssMb: Math.round(used.rss / MB), freeMb: Math.round(os.freemem() / MB), totalMb: Math.round(os.totalmem() / MB) };
  };
  // Before this run writes over the file: an end with no reason goes into the log, which stays after the card is dismissed.
  const before = readStop(dir);
  if (before?.about) logLine(dir, `last run ended: ${before.words}`);
  const run: LastRun = { pid: process.pid, start: now(), alive: now(), ...memory() };
  let failed = false;   // the end written now is an error
  const save = () => {
    const file = fileOf(dir);
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(run));
      fs.renameSync(`${file}.tmp`, file);   // whole or not at all: a power cut leaves the old one
    } catch { /* a full disk must not stop the server */ }
  };
  /** The first reason wins; an error replaces a stop that was asked for. */
  const finish = (why: string, asked: boolean, error: boolean) => {
    if (run.end && !(error && run.end.asked)) return;
    const words = redact(why).split('\n')[0]!.slice(0, 300);
    failed = error;
    Object.assign(run, memory(), { alive: now(), end: { at: now(), why: words, asked } });
    save();
    logLine(dir, `${error ? 'server error' : 'stop'}: ${words}`);
  };
  const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const inMod = (id: string | undefined) => (id ? ` in the mod "${id}"` : '');
  const onError = (e: unknown, more = '') => finish(`an error${inMod(modOf(dir, e)?.id)}${more}: ${textOf(e)}`, false, true);
  const said = new Map<string, { at: number; more: number }>();
  let minute = { from: 0, errors: 0 };
  // Taking the error is all it does: with a listener there, Node does not end the process.
  const goOn = () => {};
  // Node asks the monitor first and reads the listeners after it, so a listener added here takes this one error. For every
  // other error there is none, and Node does what it always did. A lost promise comes through here too.
  const onUncaught = (e: unknown) => {
    const mod = modOf(dir, e);
    if (!mod?.alone) return onError(e);
    if (now() - minute.from >= 60_000) minute = { from: now(), errors: 0 };
    if (++minute.errors > MANY) return onError(e, `, more than ${MANY} in a minute`);
    proc.once('uncaughtException', goOn);
    const last = said.get(mod.id);
    if (last && now() - last.at < QUIET_MS) { last.more++; return; }
    said.set(mod.id, { at: now(), more: 0 });
    const words = redact(textOf(e)).split('\n')[0]!.slice(0, 300);
    logLine(dir, `mod error: the mod "${mod.id}" threw, Reins goes on: ${words}${last?.more ? ` (${last.more + 1} times since the last line)` : ''}`);
  };
  const onExit = (code: number) => finish(`exit code ${code}`, false, false);
  Error.stackTraceLimit = Math.max(Error.stackTraceLimit, FRAMES);
  proc.on('uncaughtExceptionMonitor', onUncaught);
  proc.on('exit', onExit);
  save();
  logLine(dir, `start: pid ${process.pid}`);
  const beat = setInterval(() => {
    // Still beating after an error: the process lived on (Electron shows its own box), so it did not end.
    if (failed) { delete run.end; failed = false; }
    Object.assign(run, memory(), { alive: now() });
    save();
  }, BEAT_MS);
  beat.unref?.();
  return {
    end: (why: string, asked: boolean) => finish(why, asked, false),
    /** An error the caller saw: as an uncaught one, it replaces a stop that was asked for. */
    error: onError,
    stop() {
      clearInterval(beat);
      proc.off('uncaughtExceptionMonitor', onUncaught);
      proc.off('uncaughtException', goOn);
      proc.off('exit', onExit);
    },
  };
}

/**
 * The user mod whose code the stack goes through (only a user mod's code runs from `<home>/mod-cache/<hash>/`), so the
 * person knows which one to turn off. `alone`: every line of the stack is mod code or Node's own, and the stack is whole.
 * Only then may the server go on: no code of Reins was in the middle of anything that the throw cut off. A line of
 * Reins (or of anything else) under the mod's means it called the mod and never got to finish; one above it means the mod
 * was inside Reins' code, which may have changed only half of what it meant to. Both end the server.
 */
function modOf(dir: string, e: unknown): { id: string; alone: boolean } | undefined {
  try {
    const { stack, message } = e as Error;
    // The message may hold anything, a path too: only the lines after it say where the error was thrown.
    const at = message ? stack!.indexOf(message) : -1;
    const frames = stack!.slice(at < 0 ? 0 : at + message.length).split('\n').filter((l) => /^\s+at /.test(l));
    const flat = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);
    const roots = [dir, fs.realpathSync(dir)].flatMap((d) => {
      const cache = path.join(d, 'mod-cache');
      return [flat(pathToFileURL(cache).href + '/'), flat(cache + path.sep)];
    });
    let hash: string | undefined;
    let alone = frames.length < Error.stackTraceLimit;   // a cut-off stack hides who called
    for (const frame of frames) {
      const line = flat(frame);
      const root = roots.find((r) => line.includes(r));
      if (root) hash ??= /^([\w-]+)[\\/]/.exec(line.slice(line.indexOf(root) + root.length))?.[1];
      else if (!/^\s+at (async )?node:|\((node:[^()]*|<anonymous>|native|index \d+)\)\s*$/.test(line)) alone = false;
    }
    return hash ? { id: (JSON.parse(fs.readFileSync(path.join(dir, 'mod-cache', hash, 'mod.json'), 'utf8')) as { id: string }).id, alone } : undefined;
  } catch { return undefined; }
}

/** How the last server ended, when the person did not ask for it. None: it was asked, or there is no file. */
export function readStop(dir: string): Stopped | undefined {
  let run: LastRun;
  try {
    run = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')) as LastRun;
  } catch {
    return undefined;
  }
  // The file may hold anything (hand edited, half restored): it must never stop a start.
  if (!run || typeof run !== 'object') return undefined;
  const { end } = run;
  if (end) return end.asked || !Number.isFinite(end.at) || typeof end.why !== 'string' ? undefined : { at: end.at, words: end.why, about: false };
  if (!Number.isFinite(run.alive)) return undefined;
  // Windows Fast Startup can keep the uptime over a shutdown; the boot time then stays old and no reason is given.
  const words = bootTime() > run.alive ? 'the computer was turned off or restarted' : noReason(run);
  return { at: run.alive, words, about: true };
}

/** No reason was written: say what the last heartbeat saw, so a lack of memory can be told from the rest. */
function noReason({ alive, heapMb, limitMb, rssMb, freeMb, totalMb }: LastRun): string {
  const gb = (mb: number) => (mb / 1024).toFixed(1);
  const full = heapMb >= 0.9 * limitMb;
  const words = full ? `no reason was written. Memory was nearly full (${gb(heapMb)} of ${gb(limitMb)} GB)` : 'no reason was written';
  if (!Number.isFinite(rssMb) || !Number.isFinite(freeMb) || !Number.isFinite(totalMb)) return words;
  // Under 1 GB, or under a twentieth of all of it, counts as low.
  const low = full || freeMb! < Math.max(1024, totalMb! / 20);
  const at = new Date(alive).toLocaleTimeString([], { hourCycle: 'h23' });
  return `${words}. At the last heartbeat (${at}) Reins used ${rssMb} MB and the computer had ${gb(freeMb!)} of ${gb(totalMb!)} GB free, which ${low ? 'points' : 'does not point'} to low memory`;
}
