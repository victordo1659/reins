// One `http` media row: fill the holes, send, read the answer (spec D1). The address is the row's own and never a private one; a link in an answer is never followed.
import { randomBytes } from 'node:crypto';
import type { GetOpts, GetResult } from '../fetch/net.js';
import { fillHoles, type MediaRow } from './rows.js';

export const MAX_BYTES = 100 * 1024 * 1024;
export type MediaGet = (url: string, o: GetOpts) => Promise<Pick<GetResult, 'status' | 'bytes' | 'cut'>>;
export interface HttpJob {
  /** Hole values by name (`prompt`, `text`, `model`, ...). */
  holes: Record<string, string>;
  /** Input images of an edit: each becomes one `imageItem`, joined into `{images}`. */
  images?: Array<{ mime: string; bytes: Buffer }>;
  /** The audio of a transcribe row: the part a form value `{file}` stands for. */
  file?: { name: string; mime: string; bytes: Buffer };
}
export interface HttpEnv {
  get: MediaGet;
  has(s: string): boolean;
  signal?: AbortSignal;
}

const jsonText = (s: string) => JSON.stringify(s).slice(1, -1);

/** A path into an answer: dot steps; a `*` step takes the first list item that has the rest. */
export function walk(v: unknown, steps: string[]): unknown {
  if (steps.length === 0) return v;
  const [k, ...rest] = steps as [string, ...string[]];
  if (k === '*') {
    if (!Array.isArray(v)) return undefined;
    for (const x of v) { const r = walk(x, rest); if (r !== undefined) return r; }
    return undefined;
  }
  return typeof v === 'object' && v !== null ? walk((v as Record<string, unknown>)[k], rest) : undefined;
}

function multipart(row: MediaRow, job: HttpJob, holes: Record<string, string>): { body: Buffer; type: string } {
  const boundary = `----reins${randomBytes(12).toString('hex')}`;
  const parts: Buffer[] = [];
  const head = (s: string) => parts.push(Buffer.from(s, 'utf8'));
  const clean = (s: string) => s.replace(/["\r\n]/g, '_');
  for (const [name, v] of Object.entries(row.form!)) {
    if (v.trim() === '{file}' && job.file) {
      head(`--${boundary}\r\nContent-Disposition: form-data; name="${clean(name)}"; filename="${clean(job.file.name)}"\r\nContent-Type: ${clean(job.file.mime)}\r\n\r\n`);
      parts.push(job.file.bytes);
      head('\r\n');
    } else head(`--${boundary}\r\nContent-Disposition: form-data; name="${clean(name)}"\r\n\r\n${fillHoles(v, holes)}\r\n`);
  }
  head(`--${boundary}--\r\n`);
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` };
}

/** Sends the row's request and returns the file it answers with. Throws the words of a failure (the runner redacts them). */
export async function callHttp(row: MediaRow, job: HttpJob, key: string | undefined, env: HttpEnv): Promise<Buffer> {
  const headers: Record<string, string> = Object.fromEntries(Object.entries(row.headers ?? {}).map(([k, v]) => [k, v.replaceAll('{key}', key ?? '')]));
  const isJson = Object.entries(headers).some(([k, v]) => /^content-type$/i.test(k) && /json/i.test(v));
  const holes = { ...job.holes, key: key ?? '' };
  const q = isJson ? jsonText : (s: string) => s;
  let body: string | Buffer | undefined;
  if (row.form) {
    const m = multipart(row, job, holes);
    body = m.body;
    headers['Content-Type'] = m.type;
  } else if (job.images?.length && row.edit) {
    const items = job.images.map((i) => fillHoles(row.edit!.imageItem, { mime: i.mime, b64: i.bytes.toString('base64'), dataUrl: `data:${i.mime};base64,${i.bytes.toString('base64')}` }, q));
    // The items are already JSON, so `{images}` is cut out first and the rest of the body is escaped as usual.
    body = row.edit.body.split('{images}').map((p) => fillHoles(p, holes, q)).join(items.join(','));
  } else if (row.body !== undefined) body = fillHoles(row.body, holes, q);
  const url = fillHoles(row.url!, holes, encodeURIComponent);
  const res = await env.get(url, {
    method: row.method ?? 'POST', ...(body !== undefined ? { body } : {}), headers,
    timeoutMs: 0, maxBytes: MAX_BYTES, allowHosts: [], allowPrivate: false, has: env.has, ...(env.signal ? { signal: env.signal } : {}),
  });
  if (res.cut) throw new Error('its answer was over 100 MB');
  if (res.status < 200 || res.status > 299) throw new Error(`it answered ${res.status}: ${res.bytes.toString('utf8').replace(/\s+/g, ' ').slice(0, 200)}`);
  const a = row.answer!;
  if (a.type === 'bytes') return res.bytes;
  let json: unknown;
  try { json = JSON.parse(res.bytes.toString('utf8')); } catch { throw new Error('its answer was not JSON'); }
  const v = walk(json, a.path.split('.'));
  if (typeof v !== 'string' || !v) throw new Error(`its answer had nothing at ${a.path}`);
  if (a.as === 'text') return Buffer.from(v, 'utf8');
  return Buffer.from(a.as === 'dataUrl' ? v.replace(/^data:[^,]*,/, '') : v, 'base64');
}
