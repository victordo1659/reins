// One `command` media row: a program and a list of args, no shell (spec D1). Each call gets its own temp folder; a hole fills inside one arg and never splits it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stopHeld, type spawnHeld } from '../../proc.js';
import { MAX_BYTES } from './http.js';
import { fillHoles, type MediaRow } from './rows.js';

export interface CommandJob {
  holes: Record<string, string>;
  /** Written as UTF-8 to the file `{textFile}` names. */
  text?: string;
  /** Use the row's `srt` args (timings) instead of `args`. */
  srt?: boolean;
}
export interface CommandEnv {
  spawn: typeof spawnHeld;
  /** The key-free env for the process (`ctx.env()`). */
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  /** The most bytes it may make (a test lowers it). */
  max?: number;
}
const DEFAULT_EXT = { image: 'png', speech: 'mp3', transcribe: 'txt' } as const;

/** Runs the row and returns what it made: the `{out}` file, or its stdout. Throws the words of a failure (the runner redacts them). */
export async function callCommand(row: MediaRow, job: CommandJob, env: CommandEnv): Promise<Buffer> {
  if (env.signal?.aborted) throw new Error('Stopped.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-media-'));
  try {
    const out = path.join(dir, `out.${row.ext ?? DEFAULT_EXT[row.does]}`);
    const textFile = path.join(dir, 'text.txt');
    if (job.text !== undefined) fs.writeFileSync(textFile, job.text, 'utf8');
    const holes = { ...job.holes, out, textFile };
    const args = ((job.srt && row.srt) || row.args!).map((a) => fillHoles(a, holes));
    const held = env.spawn({ file: row.program!, args }, { cwd: dir, ...(env.env ? { env: env.env } : {}) });
    const { child } = held;
    const max = env.max ?? MAX_BYTES;
    const chunks: Buffer[] = [];
    let size = 0, over = false;
    let err = '';
    let halt = () => {};
    child.stdout.on('data', (d: Buffer) => { size += d.length; if (size > max) { if (!over) halt(); over = true; } else chunks.push(d); });
    child.stderr.on('data', (d: Buffer) => { err = (err + d.toString('utf8')).slice(-2000); });
    child.stdin.on('error', () => {});
    child.stdin.end();
    const code = await new Promise<number | null>((resolve, reject) => {
      let cancel = () => {};
      const stop = () => { cancel = stopHeld(held, () => env.env); };
      halt = stop;
      child.once('error', reject);
      child.once('close', (c) => { cancel(); env.signal?.removeEventListener('abort', stop); resolve(c); });
      env.signal?.addEventListener('abort', stop, { once: true });
    });
    if (env.signal?.aborted) throw new Error('Stopped.');
    if (over) throw new Error('it made more than 100 MB');
    if (code !== 0) throw new Error(`${row.program} failed (${code}): ${err.trim().split(/\r?\n/).pop()?.slice(0, 200) || 'no words'}`);
    if (row.output === 'file' && fs.existsSync(out) && fs.statSync(out).size > max) throw new Error('it made more than 100 MB');
    const bytes = row.output === 'file' ? (fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0)) : Buffer.concat(chunks);
    if (bytes.length === 0) throw new Error('it made nothing');
    return bytes;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
