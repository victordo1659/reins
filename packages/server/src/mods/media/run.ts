// The media runner (W35 M1a, spec D2 to D5): ready rows in order, each failure passes to the next, a paid row is checked against the cap first and charged
// after. Everything outside (the network, processes, keys, the clock) comes in through `env`, as `SearchEnv` does for web_search.
import type { spawnHeld } from '../../proc.js';
import { callCommand } from './command.js';
import { callHttp, type MediaGet } from './http.js';
import { readyRows, type MediaDoes, type MediaRow } from './rows.js';

export interface MediaJob {
  prompt?: string;
  text?: string;
  /** `square`, `landscape` or `portrait`: looked up as `size.<name>` in the row's settings and defaults. */
  size?: string;
  voice?: string;
  lang?: string;
  /** Speech speed as a factor (1 is normal). */
  speed?: number;
  /** Input images of an edit. */
  images?: Array<{ mime: string; bytes: Buffer }>;
  /** The audio to transcribe: a file in a path (for a command row) and its bytes (for a form). */
  input?: { path: string; name: string; mime: string; bytes: Buffer };
  /** Ask for timings (a `srt` row only). */
  srt?: boolean;
}
export interface MediaEnv {
  rows: MediaRow[];
  /** The saved key for `<id>:<NAME>`, else the env var `NAME` of `api.env`; never `ctx.env()`. */
  key(row: MediaRow, name: string): string | undefined;
  providerOn(id: string): boolean;
  which(program: string): boolean;
  get: MediaGet;
  spawn: typeof spawnHeld;
  /** The key-free env of a process (`ctx.env()`). */
  childEnv?: NodeJS.ProcessEnv;
  has(s: string): boolean;
  redact(s: string): string;
  charge(usd: number | undefined): void;
  capCheck(): void;
  /** One image from the provider's own tool (`ctx.ask` with `native: 'image'`). */
  native?(row: MediaRow, job: MediaJob): Promise<Buffer>;
  /** The `media.order` setting. */
  order?: string[];
  /** The `media.rows` setting: values per row id. */
  rowSettings?: Record<string, Record<string, string>>;
  /** The `media.speed` setting. */
  speed?: number;
  signal?: AbortSignal;
  now?(): number;
  /** Per row: when it may be asked again. Module-wide unless a test passes its own. */
  backoff?: Map<string, number>;
}
export interface MediaResult { bytes: Buffer; row: MediaRow; /** What each row tried first said. */ failed: string[] }

const BACKOFF_MS = 10 * 60_000;
const THE_BACKOFF = new Map<string, number>();
const RATE_LIMIT = /rate.?limit|too many requests|\b429\b|quota exceeded|slow down/i;
export const KEY_TEXT_WORDS = 'That text holds a saved key, so it was not sent.';
/** 128 kbps, in bytes per minute (`ponytail:` read the real duration when estimates matter). */
const BYTES_PER_MINUTE = 16_000 * 60;

/** The value of a name: the user's `media.rows` setting over the row's `defaults`. */
const valueOf = (row: MediaRow, env: MediaEnv, name: string): string | undefined => env.rowSettings?.[row.id]?.[name] ?? row.defaults?.[name];

function holesFor(row: MediaRow, job: MediaJob, env: MediaEnv): Record<string, string> {
  const lang = job.lang ?? '';
  const speed = job.speed ?? env.speed ?? 1;
  const set = env.rowSettings?.[row.id], def = row.defaults;
  // The voice: the call's > the user's per language > the row's per language > the user's > the row's.
  const voice = job.voice ?? (lang ? set?.[`voice.${lang}`] ?? def?.[`voice.${lang}`] : undefined) ?? set?.voice ?? def?.voice ?? '';
  if (voice.startsWith('-')) throw new Error('the voice cannot start with a dash');
  const pct = Math.round((speed - 1) * 100);
  const size = job.size ?? 'square';
  return {
    prompt: job.prompt ?? '', text: job.text ?? '', size: valueOf(row, env, `size.${size}`) ?? size, model: valueOf(row, env, 'model') ?? '',
    voice, lang, speed: String(speed), percent: `${pct < 0 ? '-' : '+'}${Math.abs(pct)}%`,
    file: job.input?.path ?? '', input: job.input?.path ?? '',
  };
}

/** What a finished row costs: undefined when it has no price. */
function costOf(row: MediaRow, job: MediaJob, bytes: Buffer): number | undefined {
  const p = row.price;
  if (!p) return undefined;
  const parts = [p.call, p.perKChars !== undefined && job.text !== undefined ? (p.perKChars * job.text.length) / 1000 : undefined, p.perMinute !== undefined ? (p.perMinute * (job.input?.bytes.length ?? bytes.length)) / BYTES_PER_MINUTE : undefined].filter((x): x is number => x !== undefined);
  return parts.length ? parts.reduce((a, b) => a + b, 0) : undefined;
}

async function runRow(row: MediaRow, job: MediaJob, env: MediaEnv): Promise<Buffer> {
  if (row.format === 'native') {
    if (!env.native) throw new Error('it cannot run here');
    return env.native(row, job);
  }
  const holes = holesFor(row, job, env);
  if (row.format === 'command') return callCommand(row, { holes, ...(job.text !== undefined ? { text: job.text } : {}), ...(job.srt ? { srt: true } : {}) }, { spawn: env.spawn, ...(env.childEnv ? { env: env.childEnv } : {}), ...(env.signal ? { signal: env.signal } : {}) });
  const key = (row.keys ?? []).map((k) => env.key(row, k.env)).find(Boolean);
  return callHttp(row, { holes, ...(job.images ? { images: job.images } : {}), ...(job.input ? { file: job.input } : {}) }, key, { get: env.get, has: env.has, ...(env.signal ? { signal: env.signal } : {}) });
}

export async function runMedia(does: MediaDoes, job: MediaJob, env: MediaEnv): Promise<MediaResult> {
  if ([job.prompt, job.text].some((t) => t && env.has(t))) throw new Error(KEY_TEXT_WORDS);
  const now = env.now?.() ?? Date.now();
  const backoff = env.backoff ?? THE_BACKOFF;
  const order = readyRows(env.rows.filter((r) => r.does === does), env);
  if (order.length === 0) throw new Error(`No ${does} row is ready. Add a media mod or set its key.`);
  const failed: string[] = [];
  for (const row of order) {
    if (env.signal?.aborted) throw new Error('Stopped.');
    if ((backoff.get(row.id) ?? 0) > now) { failed.push(`${row.label}: skipped for a while after it failed`); continue; }
    if (job.images?.length && row.format !== 'native' && !row.edit) { failed.push(`no edit on ${row.label}`); continue; }
    if (job.srt && row.format === 'command' && !row.srt) { failed.push(`${row.label}: gives no timings`); continue; }
    try {
      if (row.format === 'http' && row.price) env.capCheck();
      const bytes = await runRow(row, job, env);
      // A native row is counted by the wire (`extraUsd`); a free command row costs nothing; an http row with no price is not known.
      if (row.format === 'http') env.charge(costOf(row, job, bytes));
      else if (row.format === 'command' && row.price) env.charge(costOf(row, job, bytes));
      return { bytes, row, failed };
    } catch (e) {
      const why = env.redact(e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ');
      if (env.signal?.aborted) throw new Error('Stopped.');
      if (RATE_LIMIT.test(why) || (row.format === 'native' && /\banswered 400\b/.test(why))) backoff.set(row.id, now + BACKOFF_MS);
      failed.push(`${row.label}: ${why.slice(0, 200)}`);
    }
  }
  throw new Error(`${does === 'image' ? 'Making the image' : does === 'speech' ? 'Speaking' : 'Transcribing'} failed. ${failed.join('; ')}.`);
}
