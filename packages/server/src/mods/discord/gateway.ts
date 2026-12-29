// The Discord gateway client (W36 D8) over Node's global WebSocket: hello, identify, beats, resume, and giving up only on a refusal.
// The token is only in the Identify and Resume frames. No state word, thrown error or URL holds it.
export type GatewayUser = { id: string; bot?: boolean; [k: string]: unknown };
export type GatewayState = 'connecting' | 'ready' | 'stopped';

/** The part of WebSocket used here, so a test can pass its own. */
export interface GatewaySocket {
  readyState?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message' | 'close' | 'error' | 'open', fn: (e: any) => void): void;
}

export interface GatewayOpts {
  token: string;
  url: string;
  /** Tests only: make the socket. */
  open?: (url: string) => GatewaySocket;
  /** Tests only: a clock. Answers the function that cancels the timer. */
  after?: (fn: () => void, ms: number) => () => void;
  /** Tests only: the random source (0 to 1). */
  rand?: () => number;
  /** Every READY. Must call `go()` before later dispatches are passed on; until then they are held in order. */
  onReady(user: GatewayUser, go: () => void): void;
  onDispatch(t: string, d: any): void;
  onState(state: GatewayState, words: string): void;
}

const INTENTS = 1 + 512 + 32768; // GUILDS, GUILD_MESSAGES, MESSAGE_CONTENT
// After this many failures in a row the quick tries end, and one try every SLOW_MS goes on for as long as it takes.
const QUICK_TRIES = 10;
const SLOW_MS = 5 * 60_000;
const FATAL = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
const FATAL_WORDS: Record<number, string> = {
  4004: 'Discord refused the bot token.',
  4013: 'Discord refused the intents. Check the bot settings, then restart Reins.',
  4014: 'Discord refused the intents. Turn on Message Content for the bot, then restart Reins.',
};

export function connectGateway(o: GatewayOpts): { stop(): Promise<void> } {
  const open = o.open ?? ((u: string) => new WebSocket(u) as unknown as GatewaySocket);
  const after = o.after ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });
  const rand = o.rand ?? Math.random;
  let ws: GatewaySocket | undefined;
  let gen = 0; // bumped on every new socket and on stop: events from an older socket are ignored
  let stopped = false;
  let session: { id: string; url: string } | undefined;
  let seq: number | null = null;
  let acked = true;
  let failures = 0;
  let held = false; // true from READY until go()
  let queue: Array<[string, unknown]> = [];
  let readyNo = 0;
  const timers = new Set<() => void>();

  const timer = (fn: () => void, ms: number) => {
    const cancel = after(() => { timers.delete(cancel); if (!stopped) fn(); }, ms);
    timers.add(cancel);
  };
  const clear = () => { for (const c of timers) c(); timers.clear(); };
  const send = (op: number, d: unknown) => { try { ws?.send(JSON.stringify({ op, d })); } catch { /* the close event follows */ } };
  const say = (state: GatewayState, words: string) => { try { o.onState(state, words); } catch { /* the mod's own fault */ } };
  const beat = () => send(1, seq);

  const giveUp = (words: string) => {
    stopped = true; gen++; clear(); queue = [];
    try { ws?.close(1000); } catch { /* already gone */ }
    ws = undefined;
    say('stopped', words);
  };

  const identify = () => send(2, { token: o.token, intents: INTENTS, properties: { os: process.platform, browser: 'reins', device: 'reins' } });
  const resume = () => send(6, { token: o.token, session_id: session!.id, seq });

  const withQuery = (u: string) => { const x = new URL(u); x.searchParams.set('v', '10'); x.searchParams.set('encoding', 'json'); return x.toString(); };

  const trying = () => (failures >= QUICK_TRIES ? 'Discord cannot be reached. Trying again every 5 minutes.' : session ? 'Reconnecting to Discord.' : 'Connecting to Discord.');

  // A link that fell: wait 1, 2, 4 ... 60 s, then 5 minutes each time, and open again. READY or RESUMED resets the count.
  const lost = () => {
    ws = undefined; clear();
    failures++;
    say('connecting', trying());
    timer(connect, failures >= QUICK_TRIES ? SLOW_MS : Math.min(60_000, 1000 * 2 ** (failures - 1)));
  };

  // Drop this socket on purpose and open the next one now (a dead link, or op 7). A session resumes.
  const hangUp = () => {
    gen++; // its own close event must not count as a second failure
    try { ws?.close(4000); } catch { /* already gone */ }
    if (failures + 1 >= QUICK_TRIES) return lost(); // a server that keeps sending op 7 waits like the rest
    failures++;
    connect();
  };

  const pass = (t: string, d: unknown) => {
    if (held) return void queue.push([t, d]);
    try { o.onDispatch(t, d); } catch { /* the mod's own fault */ }
  };

  const onMessage = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    let m: { op: number; d?: any; s?: number | null; t?: string };
    try { m = JSON.parse(raw); } catch { return; }
    switch (m.op) {
      case 10: {
        const every = Number(m.d?.heartbeat_interval) || 45_000;
        acked = true;
        const tick = () => {
          if (!acked) return hangUp();
          acked = false; beat();
          timer(tick, every);
        };
        timer(tick, every * rand());
        if (session) resume(); else identify();
        return;
      }
      case 11: acked = true; return;
      case 1: beat(); return;
      case 7: hangUp(); return;
      case 9:
        if (m.d === true && session) return resume();
        session = undefined; seq = null;
        timer(identify, 1000 + rand() * 4000);
        return;
      case 0: {
        if (typeof m.s === 'number') seq = m.s;
        const t = String(m.t);
        if (t === 'READY') {
          session = { id: String(m.d?.session_id), url: String(m.d?.resume_gateway_url) };
          failures = 0; held = true; queue = [];
          const no = ++readyNo;
          say('ready', 'Connected to Discord.');
          try {
            o.onReady(m.d?.user, () => {
              if (no !== readyNo || stopped) return;
              held = false;
              for (const [qt, qd] of queue.splice(0)) pass(qt, qd);
            });
          } catch { /* the mod's own fault */ }
        } else if (t === 'RESUMED') {
          failures = 0;
          say('ready', 'Connected to Discord.');
        } else pass(t, m.d);
      }
    }
  };

  const onClose = (code: number) => {
    if (FATAL.has(code)) {
      return giveUp(FATAL_WORDS[code] ?? 'Discord refused the connection. Check the bot settings, then restart Reins.');
    }
    if (code === 4007 || code === 4009) { session = undefined; seq = null; }
    lost();
  };

  function connect() {
    clear();
    const g = ++gen;
    say('connecting', trying());
    let s: GatewaySocket;
    const resumeAt = session && (session.url.startsWith('wss://') || o.url.startsWith('ws://')) ? session.url : undefined; // the token goes there in Resume
    try { s = open(resumeAt ? withQuery(resumeAt) : o.url); } catch { return lost(); }
    ws = s;
    s.addEventListener('message', (e) => { if (g === gen) onMessage(e.data); });
    s.addEventListener('close', (e) => { if (g === gen) onClose(Number(e.code)); });
    s.addEventListener('error', () => { /* the close event follows */ });
  }

  connect();

  return {
    async stop() {
      const s = ws;
      stopped = true; gen++; ws = undefined; queue = []; clear();
      if (!s || s.readyState === 3) return;
      await new Promise<void>((ok) => {
        const cancel = after(() => ok(), 1500); // the server allows 2 s
        const done = () => { cancel(); ok(); };
        s.addEventListener('close', done);
        try { s.close(1000); } catch { done(); }
      });
    },
  };
}
