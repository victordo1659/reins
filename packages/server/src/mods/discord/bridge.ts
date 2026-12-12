// The Discord bridge (W36 D2 to D8): one private thread, one dedicated Reins chat, text only.
// Inbound is one message to at most one chat action; outbound is only the replies to turns that came from Discord.
// Nothing here reads an env var or a URL from config. The only URLs are the two constants and the test overrides.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LogRow } from '../../store.js';
import type { Channel, ChannelHost } from '../types.js';
import { connectGateway, type GatewayOpts, type GatewayState, type GatewayUser } from './gateway.js';
import { createSender } from './rest.js';

const GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
const TOKEN_ENV = 'DISCORD_BOT_TOKEN';
const MAX_HELD = 20;
const KEEP = 200;
const CUT = 1900;
const MAX_PARTS = 4;

const ID = /^\d{17,20}$/;
const CONFIG_KEYS = ['bot', 'guild', 'thread', 'cwd', 'users'];

const NOT_BOT = 'This token is not the bot named in config.json.';
const NOT_USABLE = 'Reins cannot use that thread. It must be a private thread in the configured server, with the bot added by you.';
const NOT_REACHED = 'Reins could not reach Discord to check the thread. It checks again on the next connect or restart.';
const NOTICE = 'Messages sent while Reins was disconnected may not have run. Resend as needed.';
const BUSY = 'Reins is busy in this chat. Send again when it is done.';
const NOT_TAKEN = 'Reins did not take that message. See the Reins app.';
const OPEN_FAIL = 'Reins could not open the chat folder. See the Reins app.';
const SLASH = 'Reins commands are not taken from Discord. Send plain text.';
const FILES = 'Files are not taken from Discord.';
const WAITING_STOP = 'Reins is waiting for an answer in the app. Stop it there.';
const NOTHING = 'Nothing from Discord is running.';
const WAITING = 'Reins is waiting for an answer in the app.';
const FAILED = 'The turn failed. Details are in the Reins app.';
const JOINED = 'This turn went on in the Reins app. Its reply is there.';
const NO_REPLY = 'The turn ended with no reply. Details are in the Reins app.';
const REST = 'The rest is in the Reins app.';

type Status = 'needs-config' | 'needs-token' | 'connecting' | 'checking' | 'ready' | 'blocked' | 'stopped';
type Config = { bot: string; guild: string; thread: string; cwd: string; users: string[] };
type State = { v: 2; thread: string; cwd: string; gone?: true; done: string[] };

/** Test only: what `makeDiscord` lets a fixture under `test/` change. No config field or env var reaches any of these. */
export type DiscordOverrides = {
  /** The mod id; it names the folder under the home and the key store entry. */
  id?: string;
  gateway?: string;
  api?: string;
  open?: GatewayOpts['open'];
  fetch?: typeof fetch;
  /** The gateway's timers, and the sender's waits. */
  after?: GatewayOpts['after'];
  wait?: (ms: number) => Promise<void>;
  rand?: () => number;
};

function parseConfig(text: string): Config | string {
  let c: any;
  try { c = JSON.parse(text); } catch { return 'config.json is not valid JSON.'; }
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'config.json must be one JSON object.';
  if (Object.keys(c).some((k) => !CONFIG_KEYS.includes(k))) return 'config.json has a key Reins does not know.';
  for (const k of ['bot', 'guild', 'thread']) if (typeof c[k] !== 'string' || !ID.test(c[k])) return `config.json: "${k}" must be a Discord id (17 to 20 digits).`;
  if (!Array.isArray(c.users) || c.users.length < 1 || c.users.length > 20 || c.users.some((u: unknown) => typeof u !== 'string' || !ID.test(u))) {
    return 'config.json: "users" must be 1 to 20 Discord ids.';
  }
  if (typeof c.cwd !== 'string' || !path.isAbsolute(c.cwd)) return 'config.json: "cwd" must be a full folder path.';
  return { bot: c.bot, guild: c.guild, thread: c.thread, cwd: c.cwd, users: c.users };
}

const byId = (a: string, b: string) => { const x = BigInt(a), y = BigInt(b); return x < y ? -1 : x > y ? 1 : 0; };

function parseState(text: string): State | undefined {
  try {
    const s = JSON.parse(text);
    if (!s || s.v !== 2 || typeof s.thread !== 'string' || typeof s.cwd !== 'string' || !Array.isArray(s.done)) return undefined;
    if (s.gone !== undefined && s.gone !== true) return undefined;
    if (s.done.some((x: unknown) => typeof x !== 'string' || !/^\d{1,20}$/.test(x))) return undefined;
    return { v: 2, thread: s.thread, cwd: s.cwd, ...(s.gone ? { gone: true as const } : {}), done: [...s.done].sort(byId).slice(-KEEP) };
  } catch { return undefined; }
}

/** Parts of at most CUT characters on line ends, at most MAX_PARTS, then a line saying the rest is in the app. ponytail: fixed cut; raise it if replies are often longer. */
export function cut(text: string): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest && parts.length < MAX_PARTS) {
    if (rest.length <= CUT) { parts.push(rest); rest = ''; break; }
    const nl = rest.lastIndexOf('\n', CUT);
    const at = nl > 0 ? nl : CUT;
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).replace(/^\r?\n/, '');
  }
  const out = parts.filter(Boolean);
  if (rest.trim() && out.length) out[out.length - 1] += `\n${REST}`;
  return out;
}

export function makeDiscord(host: ChannelHost, o: DiscordOverrides = {}): Channel {
  const id = o.id ?? 'discord';
  const folder = path.join(host.dir, id);
  const file = (n: string) => path.join(folder, n);
  const atomic = (f: string, text: string) => {
    fs.mkdirSync(folder, { recursive: true });
    const tmp = `${f}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, f);
  };

  let cfg!: Config;
  let state!: State;
  let sender: ReturnType<typeof createSender> | undefined;
  let gw: ReturnType<typeof connectGateway> | undefined;
  let off: (() => void) | undefined;
  let dead = false;      // stopped for good: nothing is taken or sent
  let blocked = false;   // memory only: the thread refused us; cleared by the next passing link check
  let linked = false;    // the link check passed on this connection
  let checking = false;
  let readyNo = 0;
  let held: any[] = [];
  let overflow = false;
  let turn: { seq: number; replied: boolean } | undefined; // the open Discord turn
  let goneSaid = false;
  let fresh = false; // no state.json at start: a gone chat may be replaced (the owner removed it to start over)
  let shown = '';
  let now: Status = 'connecting';

  const setStatus = (s: Status, why: string) => {
    now = s;
    const text = host.redact(why);
    if (shown === s + text) return;
    shown = s + text;
    try { atomic(file('status.json'), JSON.stringify({ state: s, why: text, at: host.now() })); } catch { /* a status that cannot be written costs nothing else */ }
  };
  const save = (): boolean => {
    try { atomic(file('state.json'), JSON.stringify(state)); return true; } catch {
      die(`${id}/state.json could not be written. Check the Reins folder, then restart.`);
      return false;
    }
  };

  async function shut() {
    off?.(); off = undefined;
    rows.length = 0; held = [];
    const [g, s] = [gw, sender];
    await Promise.all([g?.stop(), s?.stop()]);
  }
  function die(words: string) {
    if (dead) return;
    dead = true;
    setStatus('stopped', words);
    void shut().catch(() => undefined);
  }

  // Sending. Every POST goes through here: nothing while dead or blocked, always redacted again.
  const post = (text: string, seed = randomBytes(8).toString('hex')) => {
    if (dead || blocked || !sender) return;
    sender.send(cfg.thread, host.redact(text), createHash('sha1').update(seed).digest('hex').slice(0, 24));
  };

  // ---- outbound: only the replies to a turn that came from Discord (D6) ----
  const onRow = (row: LogRow) => {
    const t = turn;
    if (!t || dead || row.seq <= t.seq) return;
    const d = (row.data ?? {}) as Record<string, unknown>;
    const joined = () => { post(JOINED); turn = undefined; };
    if (row.type === 'turn_ended') {
      const text = typeof d.text === 'string' ? d.text : '';
      if (!text.trim()) return;
      cut(host.redact(text)).forEach((p, i) => post(p, `${row.sessionId}:${row.seq}:${i}`));
      t.replied = true;
    } else if (row.type === 'turn_failed') {
      post(FAILED, `${row.sessionId}:${row.seq}:0`);
      t.replied = true;
    } else if (row.type === 'status') {
      if (d.status === 'waiting') post(WAITING, `${row.sessionId}:${row.seq}:0`);
      else if (d.status === 'idle' || d.status === 'closed') {
        turn = undefined;
        if (!t.replied) post(NO_REPLY, `${row.sessionId}:${row.seq}:0`);
      }
    } else if (row.type === 'card_queued' || (row.type === 'message' && d.role === 'user')) joined();
  };
  // Rows are handled one at a time after the chat's own `log` has returned, so a throw here can never break a turn.
  const rows: LogRow[] = [];
  let pumping = false;
  const queueRow = (row: LogRow) => {
    rows.push(row);
    if (pumping) return;
    pumping = true;
    setImmediate(() => {
      pumping = false;
      for (const r of rows.splice(0)) { try { onRow(r); } catch { /* dropped */ } }
    });
  };

  // ---- inbound: one message to at most one chat action (D5) ----
  const take = (m: any) => {
    if (dead) return;
    if (m.author?.bot === true || m.webhook_id || (m.type !== 0 && m.type !== 19)) return;       // 1
    if (m.channel_id !== cfg.thread || m.guild_id !== cfg.guild) return;                         // 2
    if (!cfg.users.includes(m.author?.id)) return;                                               // 3
    if (blocked) return;                                                                         // 4
    const mid = typeof m.id === 'string' && /^\d{1,20}$/.test(m.id) ? m.id : undefined;         // 5
    if (!mid) return;
    const done = state.done;
    if (done.includes(mid) || (done.length >= KEEP && byId(mid, done[0]!) < 0)) return;
    done.push(mid);
    done.sort(byId);
    while (done.length > KEEP) done.shift();
    if (!save()) return;                                                                         // 6
    const c = host.chat();                                                                       // 7
    if (state.gone || (c && 'gone' in c && !fresh)) {
      if (!state.gone) { state.gone = true; if (!save()) return; }
      if (!goneSaid) { goneSaid = true; post(`The Reins chat for this thread is gone. Remove ${id}/state.json in the Reins folder and restart to make a new one.`); }
      return;
    }
    const text = typeof m.content === 'string' ? m.content : '';
    if (text.trim() === 'stop') {                                                                // 8
      const cur = host.chat();
      if (!turn || !cur || 'gone' in cur) return post(NOTHING);
      if (cur.status === 'waiting') return post(WAITING_STOP);
      if (cur.status === 'running') host.stop(); else post(NOTHING);
      return;
    }
    if (text.trimStart().startsWith('/')) return post(SLASH);                                    // 9
    if (Array.isArray(m.attachments) && m.attachments.length) return post(FILES);               // 10
    if (!text.trim()) return;                                                                    // 11
    if (!c || 'gone' in c) {                                                                     // 12
      const r = host.openChat(cfg.cwd, 'Discord');
      if ('error' in r) { setStatus(now, 'Reins could not open the chat in the configured folder. Open the app to see why.'); return post(OPEN_FAIL); }
    }
    for (const r of rows.splice(0)) { try { onRow(r); } catch { /* dropped */ } }   // the last turn's rows first, so its reply is not lost
    const r = host.say(text);
    if ('turn' in r) turn = { seq: r.turn, replied: false };
    else if ('busy' in r) post(BUSY);
    else post(NOT_TAKEN);
  };

  // ---- D4: the bot, then the thread, then the held messages ----
  async function check(no: number) {
    const r = await sender!.getChannel(cfg.thread);
    if (no !== readyNo || dead) return;
    checking = false;
    if (!(r.status === 200 && r.type === 12 && r.guild_id === cfg.guild)) {
      held = [];
      blocked = true;
      setStatus('blocked', r.status === 403 || r.status === 404 || r.status === 200 ? NOT_USABLE : NOT_REACHED);
      return;
    }
    linked = true;
    blocked = false;
    setStatus('ready', 'Connected to Discord.');
    if (host.chat() !== undefined || overflow) post(NOTICE);
    const msgs = held.sort((a, b) => byId(String(a.id), String(b.id)));
    held = [];
    for (const m of msgs) take(m);
  }
  const onReady = (user: GatewayUser, go: () => void) => {
    if (dead) return;
    const no = ++readyNo;
    held = []; overflow = false; linked = false;
    if (user?.bot !== true || user.id !== cfg.bot) return die(NOT_BOT);   // before any REST call, and no dispatch is looked at
    checking = true;
    go();
    setStatus('checking', 'Checking the Discord thread.');
    void check(no).catch(() => undefined);
  };
  const onDispatch = (t: string, d: any) => {
    if (t !== 'MESSAGE_CREATE' || dead || !d || typeof d !== 'object') return;
    if (!checking) return take(d);
    if (d.channel_id !== cfg.thread) return;
    if (held.length < MAX_HELD) held.push(d); else overflow = true;
  };
  const onState = (s: GatewayState, words: string) => {
    if (dead) return;
    if (s === 'stopped') return die(words);
    if (s === 'connecting' && !blocked && !checking) setStatus('connecting', words);
    if (s === 'ready' && linked && !blocked) setStatus('ready', words);
  };

  return {
    start() {
      const token = host.key(TOKEN_ENV);
      const hasConfig = fs.existsSync(file('config.json'));
      if (!token && !hasConfig) return; // inert: no socket, no REST, no row subscription, no file
      if (!token) return setStatus('needs-token', `Discord needs a bot token. Save it with: reins key ${id} ${TOKEN_ENV}, then restart Reins.`);
      if (!hasConfig) return setStatus('needs-config', `Discord needs ${id}/config.json in the Reins folder.`);
      let c: Config | string;
      try { c = parseConfig(fs.readFileSync(file('config.json'), 'utf8')); } catch { c = 'config.json could not be read.'; }
      if (typeof c === 'string') return setStatus('needs-config', c);
      cfg = c;
      state = { v: 2, thread: cfg.thread, cwd: cfg.cwd, done: [] };
      fresh = !fs.existsSync(file('state.json'));
      const had = host.chat();
      if (fresh && had && !('gone' in had) && had.cwd !== cfg.cwd) {
        dead = true;   // the folder always comes from the config (D3): never run Discord text in the old one
        return setStatus('stopped', 'The Reins chat for this thread is in another folder. Put the old cwd back in config.json.');
      }
      if (!fresh) {
        let s: State | undefined;
        try { s = parseState(fs.readFileSync(file('state.json'), 'utf8')); } catch { /* damaged */ }
        if (!s) { dead = true; return setStatus('stopped', `${id}/state.json is damaged. Fix or remove it, then restart.`); }
        if (host.chat() !== undefined && (s.thread !== cfg.thread || s.cwd !== cfg.cwd)) {
          dead = true;
          return setStatus('stopped', `The link in config.json changed. Remove ${id}/state.json in the Reins folder to start a new chat for it.`);
        }
        state = { ...s, thread: cfg.thread, cwd: cfg.cwd };
      }
      off = host.onRow(queueRow);
      sender = createSender({
        token, api: o.api, fetch: o.fetch, after: o.wait, redact: host.redact,
        onDrop: (words) => host.note(words),
        onFatal: die,
        onForbidden: (words) => { blocked = true; setStatus('blocked', words); host.note(words); },
      });
      setStatus('connecting', 'Connecting to Discord.');
      gw = connectGateway({ token, url: o.gateway ?? GATEWAY, open: o.open, after: o.after, rand: o.rand, onReady, onDispatch, onState });
    },
    async stop() {
      if (gw && !dead) setStatus('stopped', 'Stopped.');
      dead = true;
      await shut();
    },
  };
}
