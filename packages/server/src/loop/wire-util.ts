// What both wires share: the caps of one reply, the deep merge, whole-number counts, the errors a wire builds, and the model list.
import type { EngineHost, ProviderManifest } from '../mods/types.js';
import { ProviderError } from '../send.js';
import { readBounded } from './bounded.js';
import type { Usage } from './types.js';

/** What a wire keeps of one reply, in characters (the loop bounds the whole reply, see MAX_REPLY), and the model list in bytes. */
export const MAX_ARGS = 4 * 1024 * 1024;
export const MAX_CALLS = 128;
export const MAX_EXTRA = 256 * 1024;
export const MAX_LIST = 1024 * 1024;
/** What the loop accepts of one reply (text, thinking and tool arguments together, in bytes), and how long one call may take from start to end. */
export const MAX_REPLY = 4 * 1024 * 1024;
export const MAX_CALL_MS = 30 * 60_000;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
// An own property even for the key `__proto__`, which a plain assignment would take for the prototype.
export const setOwn = (o: Obj, k: string, v: unknown) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });

/** `b` over `a`: objects are merged, anything else (arrays too) is replaced. Returns a new object; neither input is changed. */
export function merge(a: Obj, b: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(a)) setOwn(out, k, v);
  for (const [k, v] of Object.entries(b)) {
    const cur = Object.hasOwn(out, k) ? out[k] : undefined;
    setOwn(out, k, isObj(v) ? merge(isObj(cur) ? cur : {}, v) : v);
  }
  return out;
}

/** Streamed unknown fields add up: text joins, lists extend, objects merge, anything else is replaced. */
export function accumulate(into: Obj, k: string, v: unknown) {
  const cur = Object.hasOwn(into, k) ? into[k] : undefined;
  if (typeof cur === 'string' && typeof v === 'string') setOwn(into, k, cur + v);
  else if (Array.isArray(cur) && Array.isArray(v)) setOwn(into, k, [...cur, ...v]);
  else if (isObj(cur) && isObj(v)) setOwn(into, k, merge(cur, v));
  else setOwn(into, k, v);
}

/**
 * The keys of a request that Reins writes and no manifest `body` may set: the model that is billed (a body that changed it would defeat the price
 * the user was shown), the conversation, the tools, and the stream settings. The validator refuses a manifest that names them; `mergeBodies`
 * keeps them from Reins as the second layer.
 */
export const RESERVED_BODY = ['model', 'messages', 'tools', 'stream', 'stream_options', 'input', 'instructions'] as const;

/**
 * The manifest body, then the model's, then the chosen effort's, merged over `base` (later wins). The RESERVED_BODY keys are Reins's: they come
 * out as `base` has them, and a key `base` does not have (no tools in this request) is not added by a body.
 */
export function mergeBodies(base: Obj, p: ProviderManifest, model: string, effort: string | undefined): Obj {
  const layers = [p.body, p.models.find((x) => x.id === model)?.body, p.efforts?.find((e) => e.id === effort)?.body];
  const merged = layers.reduce<Obj>((acc, l) => (isObj(l) ? merge(acc, l) : acc), base);
  for (const k of RESERVED_BODY) {
    if (Object.hasOwn(base, k)) setOwn(merged, k, base[k]);
    else delete merged[k];
  }
  return merged;
}

/** A count from a provider: a whole number from 0 up. A fraction is cut down; a negative, odd or unsafe value is 0. */
export const count = (v: unknown) => {
  const n = typeof v === 'number' ? Math.floor(v) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

/** Whether a provider gave this counter at all: a number from 0 up (an explicit 0 is a real count; a missing, negative or odd value is not one). */
export const given = (v: unknown): boolean => typeof v === 'number' && v >= 0 && Number.isSafeInteger(v);

/** What an error code inside a 200 stream means as an HTTP status, so the loop classes it as it does the same answer over HTTP. An unknown code has none. */
export const CODE_STATUS: Record<string, number> = {
  context_length_exceeded: 400,
  invalid_prompt: 400,
  rate_limit_exceeded: 429,
  usage_limit_reached: 429,
  usage_not_included: 429,
  insufficient_quota: 429,
  server_error: 500,
  server_is_overloaded: 503,
};

/** Most of a provider's error text that is shown, after redacting. */
const MAX_ERROR_TEXT = 500;
/** What an error says when the host's sanitizer fails: built without calling it again. */
export const HIDDEN = 'The request failed and its details were hidden.';

/**
 * Makes the errors of ONE call of a wire. Each is a new Error whose whole message went through the host's `redact` (provider text
 * included), cut after redacting to MAX_ERROR_TEXT plus the head; without a `redact` the provider's text and the manifest's label are
 * left out. `own` holds this call's errors only, so an error from anywhere else, an earlier call's included, is never taken for one.
 * `foreign(e)` is what a caught error becomes: this call's own errors go on as they are; anything else (a read that failed, a stream
 * that is not valid, a hostile value) is rebuilt as a new error with the host's sanitizer over the whole text, and a constant if looking fails.
 */
export function failures(h: EngineHost, p: ProviderManifest) {
  const own = new WeakSet<Error>();
  /** With a `status` the error is a ProviderError that reads `<label> answered <status>: <text>`, so the loop classes it as it does an HTTP answer. */
  const fail = (what: (who: string) => string, provider?: string, status?: number): Error => {
    let e: Error;
    if (status !== undefined) what = (who) => `${who} answered ${status}`;
    try {
      const head = what(p.label);
      const max = head.length + 2 + MAX_ERROR_TEXT;
      let text = what('The provider');
      if (h.redact) {
        // The host's answer is held to its contract: a string of at most `max` characters. Anything else is not used.
        const got: unknown = h.redact(`${head}${provider ? `: ${provider}` : ''}`, max);
        if (typeof got !== 'string' || got.length > max) throw new Error('the sanitizer broke its contract');
        text = got;
      }
      e = status !== undefined ? new ProviderError(text, status) : new Error(text);
    } catch {
      e = status !== undefined ? new ProviderError(HIDDEN, status) : new Error(HIDDEN); // the sanitizer itself failed: a constant, and it is not asked again
    }
    own.add(e);
    return e;
  };
  const foreign = (e: unknown): Error => {
    try {
      return own.has(e as Error) ? (e as Error) : fail((who) => `${who}'s reply was cut off`, e instanceof Error ? String(e.message) : String(e));
    } catch {
      return new Error(HIDDEN);
    }
  };
  return { fail, own, foreign };
}

/**
 * Spec 4.7: `input` is what the prompt count (`prompt_tokens`, or the `input_tokens` spelling) holds beyond the cache reads and writes.
 * `output` is `completion_tokens` or the `output_tokens` spelling. `reasoning` is informational and kept apart: billing uses `output`,
 * and not every provider's completion count is known to include it, so it is not clamped to `output`.
 * The `*_tokens_details` objects of the chat and the Responses spellings are both read.
 */
export function usageOf(u: Obj | undefined): Usage {
  const prompt = isObj(u?.prompt_tokens_details) ? u.prompt_tokens_details : isObj(u?.input_tokens_details) ? u.input_tokens_details : {};
  const completion = isObj(u?.completion_tokens_details) ? u.completion_tokens_details : isObj(u?.output_tokens_details) ? u.output_tokens_details : {};
  const cacheRead = count(prompt.cached_tokens) || count(u?.prompt_cache_hit_tokens) || count(u?.cache_read_input_tokens);
  const cacheWrite = count(u?.cache_creation_input_tokens) || count(prompt.cache_write_tokens);
  return {
    input: Math.max(0, (count(u?.prompt_tokens) || count(u?.input_tokens)) - cacheRead - cacheWrite),
    output: count(u?.completion_tokens) || count(u?.output_tokens),
    cacheRead,
    cacheWrite,
    reasoning: count(completion.reasoning_tokens),
  };
}

/** The model ids of a list: strings, and the `id` (or `slug`) of an object that has a string one; anything else in the list is dropped. Each once, the newest first by the list's own dates (`created_at` or `created`), then sorted. */
export function modelIdsFrom(list: unknown[]): string[] {
  const born = new Map<string, number>();
  for (const x of list) {
    const o = isObj(x) ? x : {};
    const id = typeof x === 'string' ? x : typeof o.id === 'string' ? o.id : typeof o.slug === 'string' ? o.slug : undefined;
    const at = typeof o.created_at === 'string' ? Date.parse(o.created_at) : typeof o.created === 'number' ? o.created * 1000 : 0;
    if (id !== undefined && !born.has(id)) born.set(id, Number.isFinite(at) ? at : 0);
  }
  return [...born.keys()].sort().sort((a, b) => born.get(b)! - born.get(a)!);
}

/** `{ data: [{ id }] }`, `{ models: [{ slug }] }`, or a bare list. Sorted; undefined when the request or the reading fails, the body is over 1 MiB, or nothing is listed. */
export async function listModelIds(req: { manifest: ProviderManifest; url: string; headers: Record<string, string> }, h: EngineHost, signal: AbortSignal): Promise<string[] | undefined> {
  try {
    if (!h.send) return undefined;
    const res = await h.send(req.manifest, req.url, { method: 'GET', headers: req.headers, signal }, 'models');
    const { text, over } = await readBounded(res, MAX_LIST);
    if (over) return undefined;
    const body: unknown = JSON.parse(text);
    const list = Array.isArray(body) ? body : isObj(body) && Array.isArray(body.data) ? body.data : isObj(body) && Array.isArray(body.models) ? body.models : undefined;
    const ids = modelIdsFrom(list ?? []);
    return ids.length ? ids : undefined;
  } catch {
    return undefined;
  }
}
