import { createHash } from 'node:crypto';
import path from 'node:path';
import { runCommand } from './commands.js';
import { readBoundedSync } from './loop/fileio.js';
import { confine } from './loop/paths.js';
import type { CheckPin, CheckResult, CheckRule, FoundCheck } from './safety-types.js';

type CheckMod = { id: string; order: number; rules: CheckRule[] };

const MAX_FILE = 1024 * 1024;
const TAIL_LINES = 40;
const TAIL_CHARS = 8000;

/** The text of a file inside the folder, or undefined: refused path, a link out, not a regular file, over 1 MB, unreadable. */
function readInside(cwd: string, file: string): string | undefined {
  // The check reads project files only; this home is a place nothing lives, so confine's home rule never fires.
  const c = confine(file, { cwd, home: path.join(path.dirname(path.resolve(cwd)), '.reins-no-home') });
  if (!c.ok || !c.inside) return undefined;
  try {
    const got = readBoundedSync(c.abs, MAX_FILE);
    if (got === 'notfile' || got === 'stopped' || got.over) return undefined;
    return got.buf.toString('utf8');
  } catch {
    return undefined;
  }
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** The string at a dot path of a JSON text; undefined when it is not valid JSON or the path is not a non-empty string. */
function jsonString(text: string, dot: string): string | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text.replace(/^\uFEFF/, '')); // a BOM is how some Windows editors and agents write package.json
  } catch {
    return undefined;
  }
  for (const k of dot.split('.')) {
    if (typeof v !== 'object' || v === null || !Object.hasOwn(v, k)) return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return typeof v === 'string' && v !== '' ? v : undefined;
}

const inOrder = (mods: CheckMod[]) => [...mods].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

export function detectCheck(cwd: string, mods: CheckMod[]): FoundCheck | undefined {
  for (const m of inOrder(mods)) {
    for (const r of m.rules) {
      const text = readInside(cwd, r.file);
      if (text === undefined) continue;
      let pin: CheckPin;
      if (r.json !== undefined) {
        const value = jsonString(text, r.json);
        if (value === undefined || (r.not !== undefined && value.includes(r.not))) continue;
        // ponytail: the pin guards WHICH command npm runs, not what the test code or the pretest and posttest hooks do; pin those too if that matters.
        pin = { file: r.file, json: r.json, value };
      } else {
        if (r.has !== undefined && !text.includes(r.has)) continue;
        pin = { file: r.file, value: sha(text) };
      }
      return { command: r.command, from: m.id, why: r.why, pin };
    }
  }
  return undefined;
}

/** The pins for a confirmed command: the found rule's pin when `command` is what it found, else one pin per rule file that exists. */
export function pinsFor(cwd: string, mods: CheckMod[], command: string): CheckPin[] {
  const found = detectCheck(cwd, mods);
  if (found && found.command === command) return [found.pin];
  const pins: CheckPin[] = [];
  for (const m of inOrder(mods)) {
    for (const r of m.rules) {
      if (pins.some((p) => p.file === r.file)) continue;
      const text = readInside(cwd, r.file);
      if (text !== undefined) pins.push({ file: r.file, value: sha(text) });
    }
  }
  return pins;
}

/** Words naming the first pin whose value differs now (or whose file is gone); undefined when all hold. */
export function movedPins(cwd: string, pins: CheckPin[]): string | undefined {
  for (const p of pins) {
    const text = readInside(cwd, p.file);
    if (text === undefined) return `${p.file} is gone or can no longer be read.`;
    if (p.json !== undefined) {
      const now = jsonString(text, p.json);
      if (now !== p.value) return `${p.file} ${p.json} changed${now === undefined ? ' and is no longer set' : ` to ${JSON.stringify(now)}`}.`;
    } else if (sha(text) !== p.value) {
      return `${p.file} changed.`;
    }
  }
  return undefined;
}

export async function runCheck(command: string, o: { cwd: string; env: () => NodeJS.ProcessEnv; timeoutMs: number; signal: AbortSignal; redact: (s: string) => string; clock?: () => number }): Promise<CheckResult> {
  const clock = o.clock ?? Date.now;
  const stopped = (ms: number): CheckResult => ({ command, exitCode: 1, passed: false, ms, tail: '', skipped: 'Stopped.' });
  if (o.signal.aborted) return stopped(0);
  const t0 = clock();
  const r = await runCommand(command, { cwd: o.cwd, env: o.env, timeoutMs: o.timeoutMs, signal: o.signal });
  const ms = clock() - t0;
  if (o.signal.aborted) return stopped(ms);
  const tail = o.redact(r.stdout.replace(/\r?\n$/, '').split(/\r?\n/).slice(-TAIL_LINES).join('\n')).slice(-TAIL_CHARS);
  return { command, exitCode: r.exitCode, passed: r.exitCode === 0, ms, tail };
}
