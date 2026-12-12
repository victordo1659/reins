// Discord REST: one serial send queue for the bot (spec D7). Nothing here reads a URL from config or env.
// The token goes only into the Authorization header and is never put in a word handed to a callback.
const API = 'https://discord.com/api/v10';
const MAX_WAITING = 50;
const MAX_TRIES = 3;
const RETRY_AFTER_CAP_MS = 60_000;
const BACKOFF_MS = [1000, 4000];

const TEMP_WORDS = 'A reply could not be sent to Discord. It is in this chat.';
const STOP_WORDS = 'Some replies were not sent to Discord because Reins stopped.';
const FORBIDDEN_WORDS = "Discord refused replies to this thread. Fix the bot's access; Reins checks again on its next connect or restart.";
const FATAL_WORDS = 'Discord refused the bot token.';

export type SenderOpts = {
  token: string;
  /** Tests only: the default is the Discord constant above. */
  api?: string;
  fetch?: typeof fetch;
  /** Wait `ms`. Tests pass a fake clock; the default is a timer that `stop()` cancels. */
  after?: (ms: number) => Promise<void>;
  redact: (s: string) => string;
  onDrop: (words: string) => void;
  onFatal: (words: string) => void;
  onForbidden: (words: string) => void;
};

export type ChannelInfo = { status: number; type?: number; guild_id?: string };

type Item = { channel: string; content: string; nonce: string };
type Outcome = { kind: 'ok' | 'temp' | 'bad' | 'forbidden' | 'fatal' | 'stopped'; status: number; message: string; body?: any };

export function createSender(o: SenderOpts) {
  const base = o.api ?? API;
  const doFetch = o.fetch ?? fetch;
  const timers = new Set<{ t: ReturnType<typeof setTimeout>; done: () => void }>();
  const after = o.after ?? ((ms: number) => new Promise<void>((done) => {
    const e = { t: setTimeout(() => { timers.delete(e); done(); }, ms), done };
    timers.add(e);
  }));
  const ctl = new AbortController();
  const queue: Item[] = [];
  let stopped = false;
  let pumping = false;
  let inflight = false;
  let gate: Promise<void> = Promise.resolve(); // a global 429 or an empty bucket holds every request behind it

  const num = (v: string | null | undefined) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : undefined; };

  // One request with the shared auth and retry rules. Never throws.
  async function request(method: string, path: string, body?: unknown): Promise<Outcome> {
    let tries = 0;
    for (;;) {
      await gate;
      if (stopped) return { kind: 'stopped', status: 0, message: '' };
      tries++;
      let res: Response | undefined;
      try {
        res = await doFetch(base + path, {
          method,
          signal: ctl.signal,
          headers: { Authorization: `Bot ${o.token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://reins.local, 1)' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch { /* a network error is handled like a 5xx */ }
      if (stopped) return { kind: 'stopped', status: 0, message: '' };
      const status = res?.status ?? 0;
      let data: any;
      if (res) { try { data = await res.json(); } catch { /* no json body */ } }
      const message = o.redact(String(data?.message ?? '')).slice(0, 200);
      if (res && status >= 200 && status < 300) {
        const reset = num(res.headers.get('x-ratelimit-reset-after'));
        if (res.headers.get('x-ratelimit-remaining') === '0' && reset !== undefined) gate = after(Math.min(reset * 1000, RETRY_AFTER_CAP_MS));
        return { kind: 'ok', status, message, body: data };
      }
      if (status === 401) return { kind: 'fatal', status, message };
      if (status === 403 || status === 404) return { kind: 'forbidden', status, message };
      if (status === 429) {
        const wait = Math.min((num(data?.retry_after) ?? num(res?.headers.get('retry-after')) ?? 1) * 1000, RETRY_AFTER_CAP_MS);
        if (tries >= MAX_TRIES) return { kind: 'temp', status, message };
        if (data?.global) gate = after(wait); else await after(wait);
        continue;
      }
      if (status >= 400 && status < 500) return { kind: 'bad', status, message };
      // 5xx or no answer: again after 1 s and 4 s, same body (same nonce)
      if (tries >= MAX_TRIES) return { kind: 'temp', status, message };
      await after(BACKOFF_MS[tries - 1]);
    }
  }

  function fatal() {
    stopped = true;
    queue.length = 0;
    ctl.abort();
    for (const e of timers) { clearTimeout(e.t); e.done(); }
    timers.clear();
    o.onFatal(FATAL_WORDS);
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length && !stopped) {
        const it = queue[0];
        inflight = true;
        const r = await request('POST', `/channels/${it.channel}/messages`, {
          content: it.content, allowed_mentions: { parse: [] }, flags: 4, nonce: it.nonce, enforce_nonce: true,
        });
        inflight = false;
        if (r.kind === 'stopped') return; // stop() already counted this item
        queue.shift();
        if (r.kind === 'fatal') return fatal();
        if (r.kind === 'forbidden') { queue.length = 0; o.onForbidden(FORBIDDEN_WORDS); }
        else if (r.kind === 'bad') o.onDrop(`A reply could not be sent to Discord (${r.status}${r.message ? ': ' + r.message : ''}). It is in this chat.`);
        else if (r.kind === 'temp') o.onDrop(TEMP_WORDS);
      }
    } finally { pumping = false; inflight = false; }
  }

  return {
    send(channel: string, content: string, nonce: string): void {
      if (stopped) return;
      queue.push({ channel, content, nonce });
      // the oldest waiting item goes first; the one being sent is not waiting (ponytail: it is never cut mid-send)
      if (queue.length - (inflight ? 1 : 0) > MAX_WAITING) { queue.splice(inflight ? 1 : 0, 1); o.onDrop(TEMP_WORDS); }
      void pump();
    },
    /** GET /channels/{id} for the link check (D4 step 2). `status` is 0 when Discord was not reached. */
    async getChannel(id: string): Promise<ChannelInfo> {
      const r = await request('GET', `/channels/${id}`);
      if (r.kind === 'fatal' && !stopped) fatal();
      if (r.kind !== 'ok') return { status: r.status };
      return { status: r.status, type: r.body?.type, guild_id: r.body?.guild_id };
    },
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      const waiting = queue.length;
      queue.length = 0;
      ctl.abort();
      for (const e of timers) { clearTimeout(e.t); e.done(); }
      timers.clear();
      if (waiting) o.onDrop(STOP_WORDS);
    },
  };
}
