// Discord REST (spec D5, D10, D13): one serial send queue for messages, and a direct lane for interactions.
// Nothing here reads a URL from config or env.
// The token goes only into the Authorization header and is never put in a word handed to a callback.
import { randomBytes } from 'node:crypto';

const API = 'https://discord.com/api/v10';
const MAX_WAITING = 50;
const MAX_TRIES = 3;
const RETRY_AFTER_CAP_MS = 60_000;
const BACKOFF_MS = [1000, 4000];
const LANE_DEADLINE_MS = 2500; // an interaction must be answered within 3 s of arriving
const TOKEN_LIFE_MS = 15 * 60_000;
const UNKNOWN_MESSAGE = 10008;
const ARCHIVED_THREAD = 50083;

const TEMP_WORDS = 'A reply could not be sent to Discord. It is in this chat.';
const STOP_WORDS = 'Some replies were not sent to Discord because Reins stopped.';
const FATAL_WORDS = 'Discord refused the bot token.';

export type SenderOpts = {
  token: string;
  /** Tests only: the default is the Discord constant above. */
  api?: string;
  fetch?: typeof fetch;
  /** Wait `ms`. Tests pass a fake clock; the default is a timer that `stop()` cancels. */
  after?: (ms: number) => Promise<void>;
  now?: () => number;
  redact: (s: string) => string;
  /** A message, edit or file that will not be sent, and the channel or thread it was for. */
  onDrop: (words: string, channel: string) => void;
  onFatal: (words: string) => void;
  /** A 403 or 404 in the queue: what waited for this channel is gone. `code` is Discord's JSON code. */
  onForbidden: (channel: string, code: number | undefined) => void;
};

/** `status` is 0 when Discord was not reached or nothing was sent. */
export type Fail = { status: number; code?: number; message: string };
/** `id` is what Discord made or changed; '' when it answers with no body. */
export type Result = { id: string } | Fail;
export const isFail = (r: Result): r is Fail => 'status' in r;

export type Overwrite = { id: string; type: number; allow?: string; deny?: string };
export type ChannelInfo = { status: number; code?: number; type?: number; guild_id?: string; parent_id?: string; permission_overwrites?: Overwrite[] };
export type Permit = () => string | undefined;
export const MAX_UPLOAD = 20 * 1024 * 1024;

export type Sender = ReturnType<typeof createSender>;

type Body = Record<string, unknown>;
/** `quiet`: a nicety (typing or a reaction). One try, no drop note, no blocked channel. */
type Item = { channel: string; method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; body: Body | FormData | undefined; quiet?: boolean; permit?: Permit; done: (r: Outcome) => void };
type Outcome = { kind: 'ok' | 'temp' | 'bad' | 'forbidden' | 'fatal' | 'stopped' | 'skipped'; status: number; code?: number; message: string; body?: any };

const quiet = (body: Body): Body => ({ ...body, allowed_mentions: { parse: [] } });
/** A message as it goes out: no pings, no embeds. */
const msg = (body: Body): Body => quiet({ ...body, flags: (Number(body.flags) || 0) | 4 });
const withNonce = (body: Body): Body => ({ ...msg(body), nonce: body.nonce ?? randomBytes(12).toString('hex'), enforce_nonce: true });
const fail = (r: Fail): Fail => ({ status: r.status, ...(r.code === undefined ? {} : { code: r.code }), message: r.message });
const result = (r: Outcome): Result => (r.kind === 'ok' ? { id: String(r.body?.id ?? '') } : fail(r));
const STOPPED: Outcome = { kind: 'stopped', status: 0, message: '' };

export function createSender(o: SenderOpts) {
  const base = o.api ?? API;
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const timers = new Set<{ t: ReturnType<typeof setTimeout>; done: () => void }>();
  const after = o.after ?? ((ms: number) => new Promise<void>((done) => {
    const e = { t: setTimeout(() => { timers.delete(e); done(); }, ms), done };
    timers.add(e);
  }));
  const ctl = new AbortController();
  const queue: Item[] = [];
  const arrived = new Map<string, number>(); // interaction token -> when its callback was asked for
  let stopped = false;
  let pumping = false;
  let inflight = false;
  let gate: Promise<void> = Promise.resolve(); // a global 429 or an empty bucket holds every request behind it (not the lane)

  const num = (v: string | null | undefined) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : undefined; };
  const retryAfterMs = (res: Response | undefined, data: any) => (num(data?.retry_after) ?? num(res?.headers.get('retry-after')) ?? 1) * 1000;

  // One fetch with the shared auth. Never throws; no `res` is a network error.
  async function once(method: string, path: string, body?: unknown) {
    const form = body instanceof FormData; // fetch names the boundary itself
    let res: Response | undefined;
    try {
      res = await doFetch(base + path, {
        method,
        signal: ctl.signal,
        headers: { Authorization: `Bot ${o.token}`, 'User-Agent': 'DiscordBot (https://reins.local, 1)', ...(form ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      });
    } catch { /* see above */ }
    let data: any;
    if (res) { try { data = await res.json(); } catch { /* no json body */ } }
    const out: Omit<Outcome, 'kind'> = {
      status: res?.status ?? 0,
      ...(typeof data?.code === 'number' ? { code: data.code } : {}),
      message: o.redact(String(data?.message ?? '')).slice(0, 200),
      body: data,
    };
    return { res, out };
  }

  // One request with the shared retry rules, behind the gate.
  async function request(method: string, path: string, body?: unknown, single = false, permit?: Permit): Promise<Outcome> {
    const max = single ? 1 : MAX_TRIES;
    let tries = 0;
    for (;;) {
      await gate;
      if (stopped) return STOPPED;
      const why = permit?.();
      if (why) return { kind: 'skipped', status: 0, message: why };
      tries++;
      const { res, out } = await once(method, path, body); // a network error is handled like a 5xx
      if (stopped) return STOPPED;
      const { status, code } = out;
      if (status >= 200 && status < 300) {
        const reset = num(res!.headers.get('x-ratelimit-reset-after'));
        // a nicety's own empty bucket holds nothing else back
        if (!single && res!.headers.get('x-ratelimit-remaining') === '0' && reset !== undefined) gate = after(Math.min(reset * 1000, RETRY_AFTER_CAP_MS));
        return { kind: 'ok', ...out };
      }
      if (status === 401) return { kind: 'fatal', ...out };
      // a deleted message and an archived thread are the caller's business: the channel is fine
      if (code === UNKNOWN_MESSAGE || code === ARCHIVED_THREAD) return { kind: 'bad', ...out };
      if (status === 403 || status === 404) return { kind: 'forbidden', ...out };
      if (status === 429) {
        const wait = Math.min(retryAfterMs(res, out.body), RETRY_AFTER_CAP_MS);
        if (out.body?.global && !(single && (method === 'PUT' || method === 'DELETE'))) gate = after(wait);
        if (tries >= max) return { kind: 'temp', ...out };
        if (!out.body?.global) await after(wait);
        continue;
      }
      if (status >= 400 && status < 500) return { kind: 'bad', ...out };
      // 5xx or no answer: again after 1 s and 4 s, same body (same nonce)
      if (tries >= max) return { kind: 'temp', ...out };
      await after(BACKOFF_MS[tries - 1]);
    }
  }

  // The interaction lane (D5): outside the pump and the gate. A 401 or 404 here is about that interaction's token.
  async function direct(method: string, path: string, body: Body, token: string): Promise<Result> {
    const deadline = (arrived.get(token) ?? now()) + LANE_DEADLINE_MS;
    for (let first = true; ; first = false) {
      if (stopped) return fail(STOPPED);
      const { res, out } = await once(method, path, body);
      if (out.status >= 200 && out.status < 300) return { id: String(out.body?.id ?? '') };
      if (!first || out.status !== 429) return fail(out);
      const wait = retryAfterMs(res, out.body);
      if (now() + wait > deadline) return fail(out);
      await after(wait);
    }
  }

  /** A call outside the pump that stops the sender on a 401. */
  async function call(method: string, path: string, body?: unknown): Promise<Outcome> {
    const r = await request(method, path, body);
    if (r.kind === 'fatal' && !stopped) fatal();
    return r;
  }

  /** Stop every timer and fetch, answer what waits and hand it back. */
  function halt(why: Outcome): Item[] {
    stopped = true;
    const waiting = queue.splice(0);
    ctl.abort();
    for (const e of timers) { clearTimeout(e.t); e.done(); }
    timers.clear();
    for (const it of waiting) it.done(why);
    return waiting;
  }

  function fatal() {
    halt({ kind: 'fatal', status: 401, message: FATAL_WORDS });
    o.onFatal(FATAL_WORDS);
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length && !stopped) {
        const it = queue[0];
        inflight = true;
        const r = await request(it.method, it.path, it.body, it.quiet, it.permit);
        inflight = false;
        if (r.kind === 'stopped') return; // halt() already answered this item
        if (r.kind === 'fatal' && !(it.quiet && (it.method === 'PUT' || it.method === 'DELETE'))) return fatal();
        queue.shift();
        it.done(r);
        if (it.quiet || it.method === 'GET' || r.kind === 'skipped') continue;
        if (r.code === UNKNOWN_MESSAGE || r.code === ARCHIVED_THREAD) continue;
        if (r.kind === 'forbidden') {
          for (let i = queue.length - 1; i >= 0; i--) if (queue[i].channel === it.channel) queue.splice(i, 1)[0].done(r);
          o.onForbidden(it.channel, r.code);
        } else if (r.kind === 'bad') o.onDrop(`A reply could not be sent to Discord (${r.status}${r.message ? ': ' + r.message : ''}). It is in this chat.`, it.channel);
        else if (r.kind === 'temp') o.onDrop(TEMP_WORDS, it.channel);
      }
    } finally { pumping = false; inflight = false; }
  }

  function queueRequest(channel: string, method: Item['method'], path: string, body?: Item['body'], permit?: Permit, nicety = false): Promise<Outcome> {
    if (stopped) return Promise.resolve(STOPPED);
    return new Promise((done) => {
      queue.push({ channel, method, path, body, done, permit, ...(nicety ? { quiet: true } : {}) });
      // the oldest waiting item goes first; the one being sent is not waiting (ponytail: it is never cut mid-send)
      if (queue.length - (inflight ? 1 : 0) > MAX_WAITING) {
        const [old] = queue.splice(inflight ? 1 : 0, 1);
        old.done({ kind: 'temp', status: 0, message: TEMP_WORDS });
        if (!old.quiet && old.method !== 'GET') o.onDrop(TEMP_WORDS, old.channel);
      }
      void pump();
    });
  }
  const enqueue = async (...args: Parameters<typeof queueRequest>): Promise<Result> => result(await queueRequest(...args));
  const get = (channel: string, path: string, permit?: Permit) =>
    permit ? queueRequest(channel, 'GET', path, undefined, permit) : call('GET', path);

  const post = (channel: string, body: Body, permit?: Permit) => enqueue(channel, 'POST', `/channels/${channel}/messages`, withNonce(body), permit);
  const newThread = async (path: string, body: Body) => result(await call('POST', path, quiet(body)));

  const reaction = (method: 'PUT' | 'DELETE', channel: string, message: string, emoji: string, permit: Permit) =>
    enqueue(channel, method, `/channels/${channel}/messages/${message}/reactions/${encodeURIComponent(emoji)}/@me`, undefined, permit, true);

  return {
    post,
    edit: (channel: string, message: string, body: Body) => enqueue(channel, 'PATCH', `/channels/${channel}/messages/${message}`, msg(body)),
    /** One file in one message; `content` is its text. */
    upload(channel: string, name: string, bytes: Uint8Array, content: string, permit?: Permit): Promise<Result> {
      const form = new FormData();
      form.set('payload_json', JSON.stringify(withNonce({ content })));
      form.set('files[0]', new Blob([new Uint8Array(bytes)]), name);
      return enqueue(channel, 'POST', `/channels/${channel}/messages`, form, permit);
    },
    /** Discord shows "is typing" for about 10 s. One waiting per channel is enough. */
    typing(channel: string): void {
      const path = `/channels/${channel}/typing`;
      if (!queue.some((it) => it.path === path)) void enqueue(channel, 'POST', path, undefined, undefined, true);
    },
    /** A public thread. `type: 11` always: Discord's default without a message is a private one. */
    thread(channel: string, name: string, permit?: Permit) {
      const path = `/channels/${channel}/threads`;
      const body = { name: name.slice(0, 100), type: 11 };
      return permit ? enqueue(channel, 'POST', path, quiet(body), permit) : newThread(path, body);
    },
    react: (channel: string, message: string, emoji: string, permit: Permit) =>
      reaction('PUT', channel, message, emoji, permit),
    unreact: (channel: string, message: string, emoji: string, permit: Permit) =>
      reaction('DELETE', channel, message, emoji, permit),
    threadFrom: (channel: string, message: string, name: string) => newThread(`/channels/${channel}/messages/${message}/threads`, { name: name.slice(0, 100) }),
    async join(thread: string): Promise<Result> { return result(await call('PUT', `/channels/${thread}/thread-members/@me`)); },
    /** Replaces the guild's whole command set. */
    async putCommands(app: string, guild: string, list: unknown[]): Promise<Result> {
      return result(await call('PUT', `/applications/${app}/guilds/${guild}/commands`, list));
    },
    /** Up to 50 messages newer than `after`; undefined: Discord did not give them. */
    async messages(channel: string, after: string): Promise<any[] | undefined> {
      const r = await call('GET', `/channels/${channel}/messages?after=${after}&limit=50`);
      return r.kind === 'ok' && Array.isArray(r.body) ? r.body : undefined;
    },
    async recentMessages(channel: string, limit: number, permit: Permit): Promise<any[] | Fail> {
      const r = await get(channel, `/channels/${channel}/messages?limit=${limit}`, permit);
      return r.kind === 'ok' && Array.isArray(r.body) ? r.body : fail(r);
    },
    async archivedThreads(channel: string, limit: number, permit: Permit): Promise<any[]> {
      const r = await get(channel, `/channels/${channel}/threads/archived/public?limit=${limit}`, permit);
      return r.kind === 'ok' && Array.isArray(r.body?.threads) ? r.body.threads : [];
    },
    /** A member's server nickname, if they have one and Discord says. */
    async nickname(guild: string, user: string, scope?: { channel: string; permit: Permit }): Promise<string | undefined> {
      const r = await get(scope?.channel ?? '', `/guilds/${guild}/members/${user}`, scope?.permit);
      return r.kind === 'ok' && typeof r.body?.nick === 'string' ? r.body.nick : undefined;
    },
    /** GET /channels/{id}. `status` is 0 when Discord was not reached. */
    async getChannel(id: string, permit?: Permit): Promise<ChannelInfo & { name?: string }> {
      const r = await get(id, `/channels/${id}`, permit);
      if (r.kind !== 'ok') return { status: r.status, ...(r.code === undefined ? {} : { code: r.code }) };
      const { type, guild_id, parent_id, permission_overwrites, name } = r.body ?? {};
      return { status: r.status, type, guild_id, parent_id, permission_overwrites, name };
    },

    /** The first answer to an interaction. A message in it (types 4 and 7) gets no embeds. */
    callback(id: string, token: string, body: { type: number; data?: Body }, elapsed = 0): Promise<Result> {
      for (const [k, at] of arrived) if (now() - at > TOKEN_LIFE_MS) arrived.delete(k);
      arrived.set(token, now() - elapsed);
      const data = body.data ?? {};
      return direct('POST', `/interactions/${id}/${token}/callback`, { type: body.type, data: body.type === 4 || body.type === 7 ? msg(data) : quiet(data) }, token);
    },
    editOriginal: (app: string, token: string, body: Body) => direct('PATCH', `/webhooks/${app}/${token}/messages/@original`, msg(body), token),
    followup: (app: string, token: string, body: Body) => direct('POST', `/webhooks/${app}/${token}`, msg(body), token),

    async stop(): Promise<void> {
      if (stopped) return;
      const waiting = halt(STOPPED);
      for (const channel of new Set(waiting.filter((it) => !it.quiet && it.method !== 'GET').map((it) => it.channel))) o.onDrop(STOP_WORDS, channel);
    },
  };
}
