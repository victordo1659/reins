// W58: the server leaves a trace of its own end. `<home>/last-run.json` holds its start, a heartbeat and the reason it
// stopped; the next start reads it for the Resume card. Not Node's fatal report: that one writes environment secrets.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { bootTime } from './lock.js';
import { logLine } from './server-log.js';

const BEAT_MS = 30_000;
const MB = 1_048_576;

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
  const onError = (e: unknown) => finish(`an error${inMod(dir, e)}: ${e instanceof Error ? e.message : String(e)}`, false, true);
  const onExit = (code: number) => finish(`exit code ${code}`, false, false);
  // The monitor only looks: what Node does with the error stays the same.
  proc.on('uncaughtExceptionMonitor', onError);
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
      proc.off('uncaughtExceptionMonitor', onError);
      proc.off('exit', onExit);
    },
  };
}

/** ` in the mod "x"` when the stack goes through a user mod's code (`<home>/mod-cache/<hash>/`), so the person knows which one to turn off. */
function inMod(dir: string, e: unknown): string {
  try {
    const hash = /[\\/]mod-cache[\\/]([\w-]+)[\\/]/.exec(String((e as Error).stack))?.[1];
    return hash ? ` in the mod "${(JSON.parse(fs.readFileSync(path.join(dir, 'mod-cache', hash, 'mod.json'), 'utf8')) as { id: string }).id}"` : '';
  } catch { return ''; }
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
