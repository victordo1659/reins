// W58: the server leaves a trace of its own end. `<home>/last-run.json` holds its start, a heartbeat and the reason it
// stopped; the next start reads it for the Resume card. Not Node's fatal report: that one writes environment secrets.
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { bootTime } from './lock.js';
import { logLine } from './server-log.js';

const BEAT_MS = 30_000;
const MB = 1_048_576;

export interface LastRun { pid: number; start: number; alive: number; heapMb: number; limitMb: number; end?: { at: number; why: string; asked: boolean } }
/** What the next start says about the last end. `about`: no reason was written, so `at` is the last heartbeat. */
export interface Stopped { at: number; words: string; about: boolean }

const fileOf = (dir: string) => path.join(dir, 'last-run.json');

export function startTrace(dir: string, o: { proc?: NodeJS.EventEmitter; now?: () => number; redact?: (s: string) => string } = {}) {
  const { proc = process, now = Date.now, redact = (s: string) => s } = o;
  const heap = () => ({ heapMb: Math.round(process.memoryUsage().heapUsed / MB), limitMb: Math.round(v8.getHeapStatistics().heap_size_limit / MB) });
  const run: LastRun = { pid: process.pid, start: now(), alive: now(), ...heap() };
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
    Object.assign(run, heap(), { alive: now(), end: { at: now(), why: words, asked } });
    save();
    logLine(dir, `${error ? 'server error' : 'stop'}: ${words}`);
  };
  const onError = (e: unknown) => finish(`an error: ${e instanceof Error ? e.message : String(e)}`, false, true);
  const onExit = (code: number) => finish(`exit code ${code}`, false, false);
  // The monitor only looks: what Node does with the error stays the same.
  proc.on('uncaughtExceptionMonitor', onError);
  proc.on('exit', onExit);
  save();
  logLine(dir, `start: pid ${process.pid}`);
  const beat = setInterval(() => {
    // Still beating after an error: the process lived on (Electron shows its own box), so it did not end.
    if (failed) { delete run.end; failed = false; }
    Object.assign(run, heap(), { alive: now() });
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

/** How the last server ended, when the person did not ask for it. None: it was asked, or there is no file. */
export function readStop(dir: string): Stopped | undefined {
  let run: LastRun;
  try {
    run = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')) as LastRun;
  } catch {
    return undefined;
  }
  if (run.end) return run.end.asked ? undefined : { at: run.end.at, words: run.end.why, about: false };
  if (typeof run.alive !== 'number') return undefined;
  const gb = (mb: number) => (mb / 1024).toFixed(1);
  // Windows Fast Startup can keep the uptime over a shutdown; the boot time then stays old and no reason is given.
  const words = bootTime() > run.alive ? 'the computer was turned off or restarted'
    : run.heapMb >= 0.9 * run.limitMb ? `no reason was written. Memory was nearly full (${gb(run.heapMb)} of ${gb(run.limitMb)} GB)`
      : 'no reason was written';
  return { at: run.alive, words, about: true };
}
