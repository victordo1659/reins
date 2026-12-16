// The `heard` rule check: is there sound at each cue of a rendered file? ffmpeg measures 10 ms windows around the cues; the words come from here.
import { execFile } from 'node:child_process';
import path from 'node:path';

export interface Level { t: number; peak: number; rms: number }
export type Measured = { levels: Level[] } | { fail: 'not-found' | 'unreadable' | 'timeout' };
type Span = [number, number];

export const TIMEOUT_MS = 120_000;

const db = (s: string | undefined) => (s === '-inf' ? -Infinity : s?.trim() ? Number(s) : NaN);

/** ametadata's print: a `frame:` line, then one line per measure. A group without a time and both levels is dropped. */
export function parseLevels(stdout: string): Level[] {
  return stdout.split(/^(?=frame:)/m).flatMap((group) => {
    const get = (re: RegExp) => db(re.exec(group)?.[1]);
    const level = { t: get(/pts_time:(\S+)/), peak: get(/Peak_level=(\S+)/), rms: get(/RMS_level=(\S+)/) };
    return Object.values(level).some(Number.isNaN) ? [] : [level];
  });
}

/** Each cue frame's window in seconds, and those windows merged into the ranges ffmpeg is asked for. */
export function windowsOf(frames: number[], fps: number, within: number): { cues: Span[]; ranges: Span[] } {
  const cues = frames.map((f): Span => [Math.max((f - within) / fps, 0), (f + within + 1) / fps]);
  const ranges: Span[] = [];
  for (const [a, b] of [...cues].sort((x, y) => x[0] - y[0])) {
    const last = ranges[ranges.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else ranges.push([a, b]);
  }
  return { cues, ranges };
}

/** One ffmpeg run over one file, no shell. It gives the reason when it cannot measure, never words. */
export function measureSound(absFile: string, ranges: Span[], o: { bin?: string; timeoutMs?: number } = {}): Promise<Measured> {
  // A flat a+b+c of a few hundred terms is deeper than ffmpeg's expression parser takes, so the sum is nested in halves.
  const sum = (terms: string[]): string => (terms.length === 1 ? terms[0]! : `(${sum(terms.slice(0, terms.length >> 1))}+${sum(terms.slice(terms.length >> 1))})`);
  const select = sum(ranges.map(([a, b]) => `between(t,${a.toFixed(4)},${b.toFixed(4)})`));
  const filter = `aresample=48000,asetnsamples=n=480:p=0,aselect='${select}',astats=metadata=1:reset=1:measure_overall=Peak_level+RMS_level:measure_perchannel=none,ametadata=mode=print:file=-`;
  const args = ['-hide_banner', '-nostats', '-nostdin', '-i', absFile, '-map', '0:a:0', '-af', filter, '-f', 'null', '-'];
  // Windows looks for a bare program name in the working folder first: never a job's folder, where a worker could leave its own ffmpeg.
  const options = { cwd: path.dirname(process.execPath), windowsHide: true, timeout: o.timeoutMs ?? TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 };
  return new Promise((done) => {
    execFile(o.bin ?? 'ffmpeg', args, options, (error, stdout) => {
      if (!error) done({ levels: parseLevels(stdout) });
      else done({ fail: error.code === 'ENOENT' ? 'not-found' : error.killed && typeof error.code !== 'string' ? 'timeout' : 'unreadable' });
    });
  });
}

const dB = (v: number) => (v === -Infinity ? 'silent' : `${Number(v.toFixed(1))} dB`);

/** The verdict in words. A cue passes when the loudest 10 ms peak in its window reaches the floor. */
export function heardVerdict(rel: string, frames: number[], measured: Measured, o: { fps: number; within: number; floor: number; timeoutMs?: number }): { result: string; blocked: boolean } {
  const no = (result: string) => ({ blocked: true, result });
  if ('fail' in measured) {
    const ms = o.timeoutMs ?? TIMEOUT_MS;
    if (measured.fail === 'not-found') return no('Missing evidence: ffmpeg not found.');
    if (measured.fail === 'timeout') return no(`Missing evidence: ffmpeg took over ${ms < 1000 ? `${ms} ms` : `${ms / 1000} s`} on ${rel}.`);
    return no(`Missing evidence: ffmpeg could not read a sound track in ${rel}.`);
  }
  const sorted = [...frames].sort((a, b) => a - b);
  const { cues } = windowsOf(sorted, o.fps, o.within);
  let quietest = Infinity;
  for (const [i, [a, b]] of cues.entries()) {
    const inside = measured.levels.filter((l) => l.t >= a - 1e-6 && l.t < b - 1e-6);
    if (!inside.length) return no(`Failed: frame ${sorted[i]} is past the end of ${rel}.`);
    const peak = inside.reduce((m, l) => Math.max(m, l.peak), -Infinity);
    if (peak < o.floor) return no(`Failed: frame ${sorted[i]} in ${rel} is under the floor (peak ${dB(peak)}, floor ${o.floor} dB).`);
    quietest = Math.min(quietest, peak);
  }
  const shown = sorted.length > 12 ? `${sorted.slice(0, 12).join(', ')}, ...` : sorted.join(', ');
  return { blocked: false, result: `Passed: sound at all ${sorted.length} cue${sorted.length === 1 ? '' : 's'} in ${rel} (frames ${shown}), quietest peak ${dB(quietest)}.` };
}
