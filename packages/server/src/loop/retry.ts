// Spec 4.9: which failures are tried again, how long to wait, and the words of the final error.
import { ConsentNeeded, isSendRefusal, ProviderChanged, ProviderError } from '../send.js';

export type ErrorClass = 'rate' | 'limit' | 'server' | 'network' | 'stall' | 'auth' | 'notFound' | 'bad' | 'unpaired' | 'context' | 'redirect' | 'consent' | 'refused';

/** Calls made in all for a rate limit, a server error or a network failure. */
export const TRIES = 4;
/** No byte from the provider for this long: abort the call and try once more. */
export const STALL_MS = 120_000;
const MAX_RETRY_AFTER_S = 60;
const BACKOFF_S = [1, 2, 4, 8];

/** What the final error says. `who` is the provider's label; `code` the HTTP status; `what` the host, the model id or the body. */
export const WORDS: Record<ErrorClass, { retry: boolean; say(who: string, code: number | undefined, what: string): string }> = {
  rate: { retry: true, say: (who) => `${who} is rate limiting (429); tried ${TRIES} times.` },
  // The plan's own window (hours, not seconds), or a plan with no access: waiting a few seconds does not help. `what` is the body (it carries the reset time).
  limit: { retry: false, say: (who, _code, body) => `${who} says your plan's usage limit is reached: ${body}` },
  server: { retry: true, say: (who, code) => `${who} had a server error (${code}).` },
  network: { retry: true, say: (_who, _code, what) => what },
  stall: { retry: false, say: (who) => `${who} stopped sending for ${STALL_MS / 1000} s.` },
  auth: { retry: false, say: (who, code, keyEnv) => `${who} refused the key (${code}). Check ${keyEnv} or Settings > Providers.` },
  notFound: { retry: false, say: (who, _code, model) => `${who} has no model ${model} (404).` },
  bad: { retry: false, say: (who, code, body) => `${who} refused the request (${code}): ${body}` },
  // Tried once more by the loop after it sanitizes the history again (not by the table's tries); the words are the body.
  unpaired: { retry: false, say: (_who, _code, body) => body },
  // The loop compacts once and sends once more (Task 16); `what` is the model id. The same answer again is this final error.
  context: { retry: false, say: (_who, _code, model) => `The conversation is too long for ${model} even after compressing.` },
  redirect: { retry: false, say: (who) => `${who} answered with a redirect to another address; Reins does not follow it with your key.` },
  consent: { retry: false, say: (_who, _code, what) => what },
  // send said no itself, before any request (no key, a saved key in the address, too many keys, another origin): nothing to try again, the words as they are.
  refused: { retry: false, say: (_who, _code, what) => what },
};

/** The class of an HTTP status. */
export function classifyStatus(status: number): ErrorClass {
  if (status === 429) return 'rate';
  if (status >= 500) return 'server';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'notFound';
  return 'bad';
}

/** What a ProviderError's message says after the status: the (redacted) body. */
export const bodyOf = (message: string): string => message.replace(/^[\s\S]*?answered \d{3}(?:: )?/, '');

// A 400 is about a tool call that does not pair when its body says how two things are related (spec 4.9 row `unpaired`): a call that must be
// followed by results, a result with no call, ids found without results. Each pattern names the RELATION, so a schema error that merely
// mentions `tool_calls` or says "unexpected" does not match. Matched on the body in lower case with quotes and backticks taken out.
const UNPAIRED: RegExp[] = [
  /tool_calls.{0,30}must be followed by tool messages/,
  /role tool must be a response to a prece+d\w+ message with tool_calls/,
  /tool_use ids? (were|was) found without tool_result blocks/,
  /unexpected tool_use_id\b.{0,80}\btool_result/,
  /tool_result.{0,60}\b(corresponding|matching) tool_use/,
  /tool_call_id\b.{0,80}\b(no|without) (corresponding|matching) tool (call|result|message)/,
  /no tool output found for function call/,
  /no tool call found for function call output/,
];
export const isUnpaired = (body: string): boolean => {
  const t = body.toLowerCase().replace(/['"`]/g, '');
  return UNPAIRED.some((re) => re.test(t));
};

// A 400 is about the size of the conversation when its body says the input is over what the model takes (spec 4.9 row `context`). Words of the
// chat wire, of the messages wire, and a generic one. Each names the INPUT: `max_tokens must be less than ...` (the output limit) and
// `too many tools` do not match. Matched on the body in lower case.
const CONTEXT: RegExp[] = [
  /context_length_exceeded/,
  /maximum context length/,
  /exceeds? the context window/,
  /exceeds? the available context size/,
  /exceeds? (the )?context limit/,
  /prompt is too long/,
  /input is too long/,
  /too many tokens/,
];
export const isContextTooLong = (body: string): boolean => {
  const t = body.toLowerCase();
  return CONTEXT.some((re) => re.test(t));
};

// A 429 is the plan's own limit (not a burst to wait out) when its body says so: the usage window is reached, or the plan has no access. Some
// providers send a code, some a sentence ("You've hit your session limit", "usage limit reached"). Matched on the body in lower case.
// "This request would exceed your account's rate limit" is sent for plan windows too, but it can be a short limit, so there the time decides.
const LIMIT = /usage_limit_reached|usage_not_included|insufficient_quota|usage limit reached|(hit|reached) your ((session|weekly|usage|5-hour|opus|sonnet) )?limit/;
/** All the waits the tries can make. A 429 that resets later than this fails on every try, so it is a limit to tell of, not a burst to wait out. */
const LONGEST_WAIT_MS = (TRIES - 1) * MAX_RETRY_AFTER_S * 1000;

/** The class of a thrown error: a ProviderError by its status; the redirect and consent refusals by what send.ts makes of them; anything else is a network failure. */
export function classify(err: unknown): ErrorClass {
  if (err instanceof ConsentNeeded || err instanceof ProviderChanged) return 'consent'; // refused before sending: not tried again
  if (isSendRefusal(err)) return 'refused';
  if (err instanceof ProviderError) {
    if (err.status === 400) {
      const body = bodyOf(err.message);
      if (isUnpaired(body)) return 'unpaired';
      if (isContextTooLong(body)) return 'context';
    }
    if (err.status === 429 && (LIMIT.test(bodyOf(err.message).toLowerCase()) || (resetMsOf(err) ?? 0) > LONGEST_WAIT_MS)) return 'limit';
    return classifyStatus(err.status);
  }
  // send.ts rewrites a refused redirect to this one sentence.
  if (err instanceof Error && /answered with a redirect/.test(err.message)) return 'redirect';
  // ponytail: every other error (a wire's own failure) counts as the network and is tried again; split them when a wire marks its errors.
  return 'network';
}

/** Retry-After as milliseconds (seconds or an HTTP date), at most 60 s; undefined when it is absent or unreadable. */
export function retryAfterMs(header: string | undefined, now: number = Date.now()): number | undefined {
  if (!header) return undefined;
  const t = header.trim();
  const secs = /^\d+(\.\d+)?$/.test(t) ? Number(t) : (Date.parse(t) - now) / 1000;
  if (!Number.isFinite(secs)) return undefined;
  return Math.min(Math.max(secs, 0), MAX_RETRY_AFTER_S) * 1000;
}

/** Why a failed call may move the chat to a fallback model (spec D2): the plan's limit, a rate limit, or an overloaded server. undefined: no. */
export type FallbackWhy = 'limit' | 'rate' | 'overloaded';
export function fallbackWhy(err: unknown, known?: ErrorClass): FallbackWhy | undefined {
  const given = (err as { why?: unknown } | undefined)?.why;
  if (given === 'limit' || given === 'rate' || given === 'overloaded') return given;
  const cls = known ?? (err as { cls?: ErrorClass } | undefined)?.cls ?? classify(err);
  if (cls === 'limit' || cls === 'rate') return cls;
  if (cls !== 'server') return undefined;
  const status = (err as { status?: number }).status;
  return status === 529 || status === 503 || /overloaded/i.test(err instanceof Error ? err.message : '') ? 'overloaded' : undefined;
}

/**
 * When a limit resets, as milliseconds from `now`, with no cap (the plan's window can be hours): the Retry-After header (seconds or a date),
 * else the body fields `resets_in_seconds`, `resets_at` (seconds or ISO) and `retry_after`, read off the error object or its body text.
 */
export function resetMsOf(err: unknown, now: number = Date.now()): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : undefined);
  const at = (v: unknown): number | undefined => {
    const n = num(v);
    if (n !== undefined) return (n > 1e11 ? n : n * 1000) - now;
    const d = typeof v === 'string' ? Date.parse(v) : NaN;
    return Number.isFinite(d) ? d - now : undefined;
  };
  const after = (v: unknown): number | undefined => {
    const t = typeof v === 'string' ? v.trim() : '';
    const n = num(v);
    if (n !== undefined) return n * 1000;
    const d = Date.parse(t);
    return t && Number.isFinite(d) ? d - now : undefined;
  };
  const pick = (o: Record<string, unknown>): number | undefined => {
    const s = num(o.resets_in_seconds);
    return s !== undefined ? s * 1000 : at(o.resets_at) ?? after(o.retry_after);
  };
  let ms = after(e.retryAfter) ?? pick(e);
  if (ms === undefined && typeof e.message === 'string') {
    const i = e.message.indexOf('{');
    if (i >= 0) {
      try {
        const body = JSON.parse(e.message.slice(i)) as unknown;
        const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
        const inner = o.error && typeof o.error === 'object' ? (o.error as Record<string, unknown>) : {};
        ms = pick(o) ?? pick(inner);
      } catch {
        // not JSON: no reset time
      }
    }
  }
  return ms === undefined ? undefined : Math.max(ms, 0);
}

/** When a limit resets, for a person: the clock time here, with the day when it is not today. Rounded up to the minute, so it is never too early. */
export function resetWords(ms: number, from: number = Date.now()): string {
  const at = new Date(Math.ceil((from + ms) / 60_000) * 60_000);
  const clock = `at ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const [weekday, month, day] = at.toDateString().split(' ');
  return at.toDateString() === new Date(from).toDateString() ? clock : `on ${weekday} ${Number(day)} ${month} ${clock}`;
}

/** The reset fields of an error object from a wire, to copy onto the error it throws (`resetMsOf` reads them there). */
export function resetFields(o: Record<string, unknown>): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const k of ['resets_in_seconds', 'resets_at', 'retry_after']) {
    const v = o[k];
    if (typeof v === 'number' || (typeof v === 'string' && v.length <= 100)) out[k] = v;
  }
  return out;
}

/** The wait before try number `attempt + 1` (attempt counts from 1): Retry-After if given, else 1, 2, 4, 8 s plus up to a quarter more. */
export function retryDelay(attempt: number, header: string | undefined, random: () => number, now?: number): number {
  const given = retryAfterMs(header, now);
  if (given !== undefined) return given;
  const base = BACKOFF_S[Math.min(attempt, BACKOFF_S.length) - 1]! * 1000;
  return base + random() * base * 0.25;
}

/** A wait that an abort ends at once. Uses setTimeout, so fake timers drive it. */
export const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
