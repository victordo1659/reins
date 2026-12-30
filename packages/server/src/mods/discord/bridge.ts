// The Discord bridge (W39 D2 to D4, D6, D11 to D13): linked channels are project folders, every thread is a chat.
// Nothing here reads an env var or a URL from config. The only URLs are the constants and the test overrides.
// The interaction side is interactions.ts; what the chats say back is outbound.ts.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { LogRow } from '../../store.js';
import type { Channel, ChannelHost, ChannelState } from '../types.js';
import { commandsFor, typedCommand } from './commands.js';
import { connectGateway, type GatewayOpts, type GatewaySocket, type GatewayState, type GatewayUser } from './gateway.js';
import { handleInteraction, handleTypedCommand, registerCommands, type InteractionCtx } from './interactions.js';
import { KEEP_DONE, legacyConfig, Links, loadState, saveState, type State } from './links.js';
import { makeOutbound } from './outbound.js';
import { filesOf, quotesOf } from './quote.js';
import { clip } from './render.js';
import { createSender, isFail, type ChannelInfo, type Permit, type Result, type Sender } from './rest.js';
import { DISCONNECTED, UNLINKED, type DiscordToolAccess } from './tools.js';

const GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
const CDN_HOSTS = ['cdn.discordapp.com', 'media.discordapp.net'];
const TOKEN_ENV = 'DISCORD_BOT_TOKEN';
const MAX_HELD = 20;
const MAX_FILES = 10;
const MAX_FILE = 25 * 1024 * 1024;
const FETCH_MS = 60_000;
const VIEW_CHANNEL = 1024n;
const PAGE = 50;            // Discord's page of messages, and the most one offline batch carries
const MAX_PAGES = 10;
const DEBOUNCE_MS = 5000;
const POLL_MS = 30_000;
// A file that could not be written (another program holds it for a moment) is tried again after 0.1 s, then twice as long each time up to this.
const SAVE_MS = 30_000;
const SAVE_TOLD = 5;        // this many tries later (about 3 s) the Mods page says so
// Mentions in a linked channel from while Reins was off. Each starts a chat that costs money, with nobody there who just asked for it: only fresh ones, and few.
const MISSED_MS = 60 * 60_000;
const MISSED_MAX = 5;
const MISSED_READ = 100;    // the most Discord gives at once
const EPOCH = 1_420_070_400_000; // the start of the time in a Discord id

const ID = /^\d{17,20}$/;
const SNOWFLAKE = /^\d{1,20}$/;
const CONFIG_KEYS = ['bot', 'guild', 'users', 'thread', 'cwd']; // the last two are W36's, ignored (D11)

const CONNECTED = 'Connected to Discord.';
const NOT_BOT = 'This token is not the bot named in config.json.';
const NOT_TEXT = 'A linked channel is no longer a text channel. Reins stopped posting there.';
const NOT_REACHED = 'Reins could not reach Discord to check the thread. It checks again on the next connect or restart.';
const LINK_FIRST = 'Link a channel with /project.';
const NOTICE = 'Messages sent while Reins was disconnected may not have run. Resend as needed.';
const GONE = 'This chat is no longer in Reins. Start a new thread for a new chat.';
const REFUSED = "Discord refused posts to this chat's thread. Fix the bot's access; Reins checks again on its next connect.";
const NO_CHAT = 'Reins could not start a chat in that folder: ';
const OFFLINE = 'Sent in Discord while Reins was offline:';
const notRun = (n: number) => `${n} ${n === 1 ? 'message' : 'messages'} to Reins came in while it was off and ${n === 1 ? 'was' : 'were'} not run (only the newest ${MISSED_MAX} of the last hour are). Send ${n === 1 ? 'it' : 'them'} again if you still need ${n === 1 ? 'it' : 'them'}.`;
/** The same line when not all could be read. `n`: those seen and not run. */
const tooMuch = (n: number) => `So much was said here while Reins was off that it did not read it all, so there may be more messages to it that were not run${n ? ` (at least ${n})` : ''}. Send them again if you still need them.`;

type Status = 'needs-config' | 'needs-token' | 'connecting' | 'ready' | 'blocked' | 'stopped';
type Config = { bot: string; guild: string; users: string[] };

/** Test only: what `makeDiscord` lets a fixture under `test/` change. No config field or env var reaches any of these. */
export type DiscordOverrides = {
  /** The mod id; it names the folder under the home and the key store entry. */
  id?: string;
  gateway?: string;
  api?: string;
  /** An origin attachments may come from instead of Discord's two CDN hosts. */
  cdn?: string;
  open?: GatewayOpts['open'];
  fetch?: typeof fetch;
  /** The gateway's timers, and the sender's waits. */
  after?: GatewayOpts['after'];
  wait?: (ms: number) => Promise<void>;
  rand?: () => number;
  /** How long a palette change settles before the commands are registered, and how often the files are looked at. */
  debounceMs?: number;
  pollMs?: number;
};

function parseConfig(c: any): Config | string {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return 'config.json must be one JSON object.';
  if (Object.keys(c).some((k) => !CONFIG_KEYS.includes(k))) return 'config.json has a key Reins does not know.';
  for (const k of ['bot', 'guild']) if (typeof c[k] !== 'string' || !ID.test(c[k])) return `config.json: "${k}" must be a Discord id (17 to 20 digits).`;
  if (!Array.isArray(c.users) || c.users.length < 1 || c.users.length > 20 || c.users.some((u: unknown) => typeof u !== 'string' || !ID.test(u))) {
    return 'config.json: "users" must be 1 to 20 Discord ids.';
  }
  return { bot: c.bot, guild: c.guild, users: c.users };
}

const bits = (s: unknown) => (typeof s === 'string' && SNOWFLAKE.test(s) ? BigInt(s) : 0n);
const sees = (allow: unknown) => (bits(allow) & VIEW_CHANNEL) !== 0n;
/** A text channel of the server, private or not (the owner dropped the private-only rule). */
const isText = (c: ChannelInfo, guild: string) => c.type === 0 && c.guild_id === guild;

export function makeDiscord(host: ChannelHost, o: DiscordOverrides = {}): Channel & { tools(): DiscordToolAccess | undefined } {
  const id = o.id ?? 'discord';
  const folder = path.join(host.dir, id);
  const file = (n: string) => path.join(folder, n);

  let cfg!: Config;
  let links!: Links;
  let state!: State;
  let sender: Sender;                 // what posts go through: shut for a channel that is not cleared
  let raw: Sender | undefined;
  let gw: ReturnType<typeof connectGateway> | undefined;
  let ctx: InteractionCtx;
  let appId: string | undefined;      // from READY
  let dead = false;                   // stopped for good: nothing is taken or sent
  let gatewayReady = false;
  let legacy = false;
  let shown = '';
  let now: Status | undefined;        // none: not set up
  let said = '';                      // the words of `now`
  const halt = new AbortController(); // attachment downloads

  const passed = new Set<string>();             // linked channels whose last check passed: the only ones posted to
  const failed = new Map<string, string>();     // linked channel -> why it is blocked
  const blockedThreads = new Set<string>();     // a 403 in a thread
  const checks = new Map<string, Promise<unknown>>(); // a channel check in flight: messages wait for it
  const held = new Map<string, number>();       // how many wait, per channel
  const chains = new Map<string, Promise<void>>();
  const told = new Set<string>();               // linked channels told that their history could not be read
  const parents = new Map<string, string>();    // thread or channel -> parent_id ('' none)
  const names = new Map<string, string>();      // thread -> name
  const roles = new Map<string, string>();      // role -> name
  let botRole: string | undefined;
  const nicks = new Map<string, string>();      // user -> server nickname ('' none)
  const opening = new Set<string>();            // app chats whose thread is being made
  let seen = '';                                // the command set last registered or waiting to be
  let registerTimer: NodeJS.Timeout | undefined;
  let pollTimer: NodeJS.Timeout | undefined;

  let out: ReturnType<typeof makeOutbound> | undefined; // what the chats say back
  let offRows: (() => void) | undefined;

  const setStatus = (s: Status, why: string) => {
    now = s;
    const text = said = host.redact(why);
    if (shown === s + text) return;
    try {
      fs.mkdirSync(folder, { recursive: true });
      const tmp = `${file('status.json')}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({ state: s, why: text, at: host.now() }));
      fs.renameSync(tmp, file('status.json'));
      shown = s + text;
    } catch { /* a status that cannot be written costs nothing else */ }
  };
  const healthy = () => setStatus('ready', legacy && !links.channels().length ? LINK_FIRST : CONNECTED);

  async function shut() {
    halt.abort();
    clearTimeout(saveTimer);
    for (const name of unsaved) put(name); // the last chance
    clearTimeout(registerTimer);
    clearInterval(pollTimer);
    offRows?.();
    out?.stop();
    await Promise.all([gw?.stop(), raw?.stop()]);
  }
  function die(words: string) {
    if (dead) return;
    dead = true;
    setStatus('stopped', words);
    void shut().catch(() => undefined);
  }
  // What the files hold is in memory too, so a failed write costs nothing while Reins runs: the bridge goes on and writes the newest again later.
  const files = { 'links.json': () => links.save(), 'state.json': () => saveState(folder, state) };
  type Saved = keyof typeof files;
  const unsaved = new Set<Saved>();
  let saveTries = 0;
  let saveTimer: NodeJS.Timeout | undefined;
  function put(name: Saved) {
    try { files[name](); unsaved.delete(name); } catch { unsaved.add(name); }
    if (!unsaved.size) saveTries = 0;
  }
  function saveAgain() {
    if (dead || saveTimer || !unsaved.size) return;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      saveTries++;
      for (const name of unsaved) put(name);
      saveAgain();
    }, Math.min(SAVE_MS, 100 * 2 ** saveTries));
  }
  /** False only when the bridge stopped. */
  const written = (name: Saved): boolean => {
    if (dead) return false;
    put(name);
    saveAgain();
    return true;
  };
  const saveLinks = () => written('links.json');
  const keep = () => written('state.json');

  const post = (channel: string, text: string) => { if (!dead) void sender.post(channel, { content: host.redact(clip(host.redact(text), 1900)) }); };

  const notePosts = (threads: Array<[string, { chat: string }]>, words: string) => { for (const [, b] of threads) host.note(b.chat, words); };
  const threadsIn = (channel: string) => links.threads().filter(([, b]) => b.channel === channel);

  // ---- the command set ----
  const setSha = () => commandsFor(host, links, host.commands(), appId ?? '', cfg.guild).sha;
  const register = () => {
    if (dead || !appId) return;
    seen = setSha();
    void registerCommands(ctx, host.commands()).catch(() => undefined);
  };
  const registerSoon = () => {
    clearTimeout(registerTimer);
    registerTimer = setTimeout(register, o.debounceMs ?? DEBOUNCE_MS);
  };
  // ponytail: skills and playbook files announce nothing, so the set is built again every 30 s; watch the folders if that ever costs
  const poll = () => {
    if (dead || !appId) return;
    try {
      const sha = setSha();
      if (sha === seen) return;
      seen = sha;
      registerSoon();
    } catch { /* looked at again next time */ }
  };

  // ---- links ----
  const unbind = (thread: string) => {
    blockedThreads.delete(thread);
    if (!links.bindingOf(thread)) return;
    links.unbind(thread);
    saveLinks();
  };
  const unlink = (channel: string) => {
    for (const t of links.unlink(channel)) blockedThreads.delete(t);
    registerSoon();
    passed.delete(channel);
    const was = failed.delete(channel);
    if (saveLinks() && was && !failed.size) healthy();
  };
  const threadName = (s: string) => clip(host.redact(s).trim(), 100).trim();
  const bind = (thread: string, chat: string, channel: string): boolean => {
    if (dead || !links.bind(thread, chat, channel)) return false;
    const name = threadName(names.get(thread) ?? '');
    if (name) links.setName(thread, name);
    if (!saveLinks()) return false;
    out?.bound(thread);
    return true;
  };

  // ---- the channel check (D4) ----
  const whoSees = (c: ChannelInfo) => {
    if (!c.permission_overwrites?.some((w) => w.id === cfg.guild && w.type === 0 && sees(w.deny))) return 'everyone in the server';
    const can = (c.permission_overwrites ?? []).filter((w) => w.id !== cfg.guild && sees(w.allow));
    const list = can.filter((w) => w.type === 0).map((w) => roles.get(w.id) ?? 'a role');
    const members = can.filter((w) => w.type === 1).length;
    if (members) list.push(`${members} ${members === 1 ? 'member' : 'members'}`);
    return host.redact(list.length ? `${list.join(', ')} and server admins` : 'server admins');
  };
  const checkNo = new Map<string, number>();
  function checkChannel(channel: string): Promise<{ ok: true; who: string } | { ok: false }> {
    const no = (checkNo.get(channel) ?? 0) + 1;
    checkNo.set(channel, no);
    const run = (async (): Promise<{ ok: true; who: string } | { ok: false }> => {
      const r = await sender.getChannel(channel);
      if (dead) return { ok: false };
      const ok = r.status === 200 && isText(r, cfg.guild);
      if (checkNo.get(channel) === no) { // a newer check decides otherwise
        if (typeof r.name === 'string') names.set(channel, r.name);
        const linked = links.cwdOf(channel) !== undefined;
        if (ok) {
          passed.add(channel);
          if (failed.delete(channel)) {
            if (!failed.size) healthy();
            for (const [t] of threadsIn(channel)) { out?.bound(t); void chain(t, () => catchUp(t, channel)); } // what was missed while it was blocked
            void missed(channel);
          }
        } else if (linked && r.code === 10003) unlink(channel);
        else if (linked) {
          const why = r.status === 200 ? NOT_TEXT : NOT_REACHED;
          passed.delete(channel);
          failed.set(channel, why);
          setStatus('blocked', why);
        }
      }
      return ok ? { ok: true, who: whoSees(r) } : { ok: false };
    })().finally(() => { if (checks.get(channel) === run) { checks.delete(channel); held.delete(channel); } });
    checks.set(channel, run);
    return run;
  }

  async function parentOf(thread: string): Promise<string | undefined> {
    const known = parents.get(thread);
    if (known !== undefined) return known || undefined;
    const r = await sender.getChannel(thread);
    if (r.status !== 200) return undefined; // asked again next time
    parents.set(thread, r.parent_id ?? '');
    return r.parent_id ?? undefined;
  }

  const joinThread = (thread: string, channel: string, name: string) => {
    parents.set(thread, channel);
    names.set(thread, name);
    return sender.join(thread);
  };
  async function makeThread(channel: string, name: string): Promise<string | undefined> {
    const title = host.redact(name);
    const r = await sender.thread(channel, title);
    if (isFail(r)) return undefined;
    await joinThread(r.id, channel, title);
    return r.id;
  }

  // ---- attachments (D6 rule 9) ----
  const allowed = (url: string) => {
    try {
      const u = new URL(url);
      if (o.cdn) return u.origin === new URL(o.cdn).origin;
      return u.protocol === 'https:' && CDN_HOSTS.includes(u.host) && !u.username && !u.password;
    } catch { return false; }
  };
  /** The stored ref, or why the file was not taken. */
  async function takeFile(a: any, name: string): Promise<{ sha: string; name: string } | { why: string }> {
    const tooBig = { why: 'it is over 25 MB.' };
    if (typeof a?.url !== 'string' || !allowed(a.url)) return { why: 'it is not a Discord file.' };
    if (Number(a.size) > MAX_FILE) return tooBig;
    let over = false;
    const gone = new AbortController();
    try {
      const res = await (o.fetch ?? fetch)(a.url, { redirect: 'error', signal: AbortSignal.any([halt.signal, gone.signal, AbortSignal.timeout(FETCH_MS)]) });
      if (!res.ok || !res.body) return { why: 'it could not be downloaded.' };
      const body = res.body;
      const capped = async function* () {
        let size = 0;
        for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.length;
          if (size > MAX_FILE) { over = true; throw new Error('over'); }
          yield chunk;
        }
      };
      const r = await host.putMedia(Readable.from(capped(), { objectMode: false }), name);
      if (over) return tooBig;
      return 'error' in r ? { why: r.error } : { sha: r.sha, name: r.name };
    } catch {
      return over ? tooBig : { why: 'it could not be downloaded.' };
    } finally { gone.abort(); }
  }

  // ---- inbound: one message to at most one chat action (D6) ----
  const older = (a: string, b: string) => BigInt(a) < BigInt(b);
  /** The id a message sent now would have, and when the message of an id was sent. */
  const idNow = () => String(BigInt(host.now() - EPOCH) << 22n);
  const sentAt = (mid: string) => Number(BigInt(mid) >> 22n) + EPOCH;
  const taken = (mid: string) => state.done.includes(mid) || (state.done.length >= KEEP_DONE && older(mid, state.done[0]!));
  /** Written before anything runs (a failed write: kept in memory and tried again); false: the bridge stopped. */
  const mark = (mids: string[]) => {
    const done = state.done;
    done.push(...mids);
    done.sort((a, b) => (older(a, b) ? -1 : 1));
    while (done.length > KEEP_DONE) done.shift();
    return keep();
  };
  /** Who said it: the server nickname, else the global name, else the username. */
  const who = (user: any, nick: string | undefined) =>
    clip(host.redact(String(nick || user?.global_name || user?.username || '')).replace(/[[\]\r\n]/g, '').trim(), 40) || 'someone';
  const signed = (name: string, text: string) => `[${name}] ${text}`.trim();
  /** The text without the bot's own mention. */
  const unmention = (text: string) => text.replace(new RegExp(`<@(?:!?${cfg.bot}${botRole ? `|&${botRole}` : ''})>[ \\t]*`, 'g'), '').trim();
  const usable = (m: any) => m.author?.bot !== true && !m.webhook_id && (m.type === 0 || m.type === 19) && cfg.users.includes(m.author?.id);

  /** A mention of the bot in the person's own words: what a message in a project channel needs. */
  const callsBot = (m: any) => (botRole !== undefined && Array.isArray(m.mention_roles) && m.mention_roles.includes(botRole))
    || (Array.isArray(m.mentions) && m.mentions.some((u: any) => u?.id === cfg.bot)) || new RegExp(`^\\s*<@!?${cfg.bot}>`).test(String(m.content ?? ''));
  /** The person's words, then the marked quotes. `last`: the last message in the chat, not quoted again unless there are no words. */
  const withQuotes = (m: any, text: string, last?: string) => [text, quotesOf(m, { bot: cfg.bot, last: text ? last : undefined, name: (u) => who(u, nicks.get(u?.id)) })].filter(Boolean).join('\n\n');
  /** Whether there is anything to send to a chat. */
  const saysSomething = (m: any, text: string) => !!text || filesOf(m).length > 0 || !!withQuotes(m, '');

  /** `late`: it came in while Reins was off. */
  async function take(m: any, text: string, typed: ReturnType<typeof typedCommand>, late = false) {
    if (dead) return;
    const at: string = m.channel_id;
    const channel = links.cwdOf(at) !== undefined ? at : links.bindingOf(at)?.channel ?? await parentOf(at);
    if (typed && links.cwdOf(channel ?? '') === undefined && !links.bindingOf(at) && typed.name.toLowerCase() === 'project') {
      // /project typed in a channel not linked yet (its parent, if any, is a category): only once Discord says it is a text channel
      if (!(await checkChannel(at)).ok || dead || taken(m.id) || !mark([m.id])) return;
      return handleTypedCommand(ctx, { channel: at, parent: at }, m.author.id, typed);
    }
    if (!channel || links.cwdOf(channel) === undefined) return;                                    // 4
    if (typed && !ctx.typedAllowed(at, channel)) return;
    while (checks.has(channel)) await checks.get(channel); // a newer check can start while one is waited for
    const cwd = links.cwdOf(channel);
    if (dead || cwd === undefined || !passed.has(channel) || blockedThreads.has(at)) return;
    if (taken(m.id)) return;                                                                       // 5
    if (!mark([m.id])) return;                                                                     // 6
    if (typed) {
      if (links.bindingOf(at)) {
        links.setLast(at, m.id);
        if (!saveLinks()) return;
      }
      return handleTypedCommand(ctx, { channel: at, parent: channel }, m.author.id, typed);
    }
    let thread = at;
    if (at === channel) {
      const name = clip(host.redact(text.split('\n')[0]!.trim()), 80).trim() || 'Chat';
      const r: Result = await sender.threadFrom(channel, m.id, name);
      if (isFail(r)) return post(channel, NO_CHAT + r.message);
      thread = r.id;
      await joinThread(thread, channel, name);
      if (dead) return;
    }
    let b = links.bindingOf(thread);
    if (b && (b.gone || !host.chat(b.chat))) {                                                     // 7
      if (b.gone) return;
      links.setGone(thread);
      if (saveLinks()) post(thread, GONE);
      return;
    }
    if (!b) {                                                                                      // 8
      const r = host.open(cwd, clip(names.get(thread) || 'Chat', 100));
      if ('error' in r) return post(thread, NO_CHAT + r.error);
      if (!bind(thread, r.id, channel)) return;
      b = links.bindingOf(thread)!;
    }
    const last = out?.newestIn(thread) ?? b.last;
    links.setLast(thread, m.id);
    if (!saveLinks()) return;
    const chat = b.chat;
    const files = filesOf(m);
    const media: Array<{ sha: string; name: string }> = [];
    for (const [i, a] of files.entries()) {                                                        // 9
      const name = typeof a?.filename === 'string' && a.filename ? a.filename : 'file';
      const r = i < MAX_FILES ? await takeFile(a, name) : { why: `only ${MAX_FILES} files are taken.` };
      if (dead) return;
      if ('why' in r) return post(thread, `Reins could not take the file ${clip(name, 100)}: ${r.why}`);
      media.push(r);
    }
    const words = signed(who(m.author, m.member?.nick), withQuotes(m, text, last));
    await say(thread, chat, late ? `${OFFLINE}\n${words}` : words, media, { channel: at, message: m.id }); // 12
  }

  async function say(thread: string, chat: string, text: string, media: Array<{ sha: string; name: string }>, source?: { channel: string; message: string }) {
    const failStatus = source && out?.received(thread, chat, source.channel, source.message);
    const r = await host.act(chat, 'message', { text, ...(media.length ? { media } : {}) });
    if (!r.ok) { failStatus?.(); return post(thread, r.error); }
    out?.fromDiscord(chat, r.seqs);
  }

  /** What was said in a bound thread since the last message handled there, sent as one message: one turn (D6 rule 10). */
  async function catchUp(thread: string, channel: string) {
    while (checks.has(channel)) await checks.get(channel);
    const b = links.bindingOf(thread);
    if (dead || !b || b.gone || !passed.has(channel) || blockedThreads.has(thread) || !host.chat(b.chat)) return;
    const found: any[] = [];
    let after = b.last ?? thread; // a thread with nothing handled yet: from its start
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await sender.messages(thread, after);
      if (dead) return;
      if (!r) return post(thread, NOTICE);
      const good = r.filter((m) => typeof m?.id === 'string' && SNOWFLAKE.test(m.id));
      found.push(...good);
      after = good.reduce((a, m) => (older(a, m.id) ? m.id : a), after);
      if (r.length < PAGE) break;
    }
    if (!found.length) return;
    // ponytail: the newest 50 of them; older ones stay in Discord
    const said = found.filter((m) => usable(m) && !taken(m.id)).sort((x, y) => (older(x.id, y.id) ? -1 : 1)).slice(-PAGE);
    let last = out?.newestIn(thread) ?? b.last;
    links.setLast(thread, after);
    if (!saveLinks() || !said.length || !mark(said.map((m) => m.id))) return;
    const lines: string[] = [];
    let latest: string | undefined;
    const media: Array<{ sha: string; name: string }> = [];
    for (const m of said) {
      const typed = typedCommand(String(m.content ?? ''));
      if (typed) {
        await handleTypedCommand(ctx, { channel: thread, parent: channel }, m.author.id, typed);
        continue;
      }
      let text = unmention(String(m.content ?? ''));
      const own = filesOf({ attachments: m.attachments }).length;
      for (const [i, a] of filesOf(m).entries()) {
        const name = typeof a?.filename === 'string' && a.filename ? a.filename : 'file';
        const r = media.length < MAX_FILES ? await takeFile(a, name) : { why: `only ${MAX_FILES} files are taken.` };
        if (dead) return;
        if ('why' in r) post(thread, `Reins could not take the file ${clip(name, 100)}: ${r.why}`);
        else media.push(r);
        // only the person's own files are named here: the quote of a forward names its files itself
        if (i < own) text = `${text} (file${'why' in r ? ' not taken' : ''}: ${clip(name, 100)})`.trim();
      }
      text = withQuotes(m, clip(text, 4000), last);
      last = m.id;
      if (!text) continue;
      // a message read over REST carries no member, so the nickname is asked for once
      if (!nicks.has(m.author.id)) nicks.set(m.author.id, (await sender.nickname(cfg.guild, m.author.id)) ?? '');
      lines.push(signed(who(m.author, nicks.get(m.author.id)), text));
      latest = m.id;
    }
    if (dead || !lines.length) return;
    await say(thread, b.chat, [OFFLINE, ...lines].join('\n'), media, latest ? { channel: thread, message: latest } : undefined);
  }

  /**
   * Mentions in a linked channel that no event told of: Reins was off, or the session was lost. They start their chats as live ones do, one after the other.
   * `seenOf` moves only after all were taken, so a stop or a blocked channel half way takes the rest later; an id taken already, live or before a crash, is in `done`.
   * What is too old, one too many, or too much to read is said in one line in the channel, so that nothing is lost without a word.
   */
  const missed = (channel: string) => chain(`missed:${channel}`, async () => {
    while (checks.has(channel)) await checks.get(channel);
    if (dead || !passed.has(channel) || links.cwdOf(channel) === undefined) return;
    const from = links.seenOf(channel);
    if (from === undefined) { links.setSeen(channel, idNow()); saveLinks(); return; } // linked before there was a mark: the old talk is not replayed
    // asked again at the next connect; said once, not at every one
    const unread = () => { if (!told.has(channel)) { told.add(channel); post(channel, NOTICE); } };
    const read = new Map<string, any>(); // by id
    const keepNewer = (r: any[]) => { for (const m of r) if (typeof m?.id === 'string' && SNOWFLAKE.test(m.id) && older(from, m.id)) read.set(m.id, m); };
    let more = true;
    for (let page = 0, after = from; more && page < MAX_PAGES; page++) {
      const r = await sender.messages(channel, after);
      if (dead) return;
      if (!r) return unread();
      keepNewer(r);
      after = [...read.keys()].reduce((a, id) => (older(a, id) ? id : a), after);
      more = r.length >= PAGE;
    }
    if (more) { // too busy to read whole: the newest are read too, so that the fresh ones are not left out
      const r = await sender.recentMessages(channel, MISSED_READ, () => (dead ? 'Stopped.' : undefined));
      if (dead) return;
      if (!Array.isArray(r)) return unread();
      keepNewer(r);
    }
    const found = [...read.values()].sort((x, y) => (older(x.id, y.id) ? -1 : 1));
    if (!found.length) return;
    // A typed command is not run late: it was meant for that moment.
    const calls = found.filter((m) => usable(m) && callsBot(m) && !typedCommand(String(m.content ?? '')) && !taken(m.id) && saysSomething(m, unmention(String(m.content ?? ''))));
    // those an earlier try took before it stopped count towards the few
    const left = MISSED_MAX - links.lateOf(channel).filter((mid) => taken(mid) && host.now() - sentAt(mid) <= MISSED_MS).length;
    const run = left > 0 ? calls.filter((m) => host.now() - sentAt(m.id) <= MISSED_MS).slice(-left) : [];
    for (const m of run) {
      // a message read over REST carries no member
      if (!nicks.has(m.author.id)) nicks.set(m.author.id, (await sender.nickname(cfg.guild, m.author.id)) ?? '');
      links.addLate(channel, m.id); // before it runs, so that a stop cannot lose the count
      if (!saveLinks()) return;
      await begin({ ...m, channel_id: channel, member: { nick: nicks.get(m.author.id) } }, m.id, unmention(String(m.content ?? '')), undefined, true);
      // Not taken: the channel is blocked or gone, or Reins stopped. What can never run is marked as taken before it fails.
      if (!taken(m.id)) return;
    }
    if (dead) return;
    links.setSeen(channel, found.at(-1)!.id);
    const n = calls.length - run.length;
    if (saveLinks() && (n || more)) post(channel, more ? tooMuch(n) : notRun(n)); // after the save: never said twice
  });

  /** One at a time per thread or channel. */
  function chain(key: string, job: () => Promise<unknown>): Promise<void> {
    const run: Promise<void> = (chains.get(key) ?? Promise.resolve()).then(async () => { await job(); }).catch(() => undefined);
    chains.set(key, run);
    void run.then(() => { if (chains.get(key) === run) chains.delete(key); });
    return run;
  }
  /** Takes a message in its turn. */
  const begin = (m: any, key: string, text: string, typed: ReturnType<typeof typedCommand>, late = false) => chain(key, () => take(m, text, typed, late).catch((e) => {
    // a message in a project channel may have its thread already (the thread has the message's id)
    post(links.bindingOf(m.id) ? m.id : m.channel_id, 'Reins could not take this message. Send it again.');
    throw e;
  }));

  /** Rules 1 to 3 and 11 and the mention, then in turn. */
  function incoming(m: any) {
    if (m.author?.bot === true || m.webhook_id || (m.type !== 0 && m.type !== 19)) return;         // 1
    if (m.guild_id !== cfg.guild) return;                                                          // 2
    if (!cfg.users.includes(m.author?.id)) return;                                                 // 3
    if (typeof m.id !== 'string' || !SNOWFLAKE.test(m.id) || typeof m.channel_id !== 'string' || !SNOWFLAKE.test(m.channel_id)) return;
    const at: string = m.channel_id;
    const linked = links.cwdOf(at) !== undefined;
    const content = String(m.content ?? '');
    const typed = typedCommand(content);
    // in a project channel only a mention of the bot starts a chat; in a thread none is needed
    if (linked && !typed && !callsBot(m)) return;
    const text = unmention(content);
    if (!saysSomething(m, text)) return;                                                           // 11
    if (typeof m.member?.nick === 'string') nicks.set(m.author.id, m.member.nick);
    const wait = linked ? at : links.bindingOf(at)?.channel ?? parents.get(at);
    if (wait && checks.has(wait)) {
      if (typed) return;
      const n = held.get(wait) ?? 0;
      if (n >= MAX_HELD) return;
      held.set(wait, n + 1);
    }
    // A message in the linked channel itself becomes a thread with the message's id: what is said there next waits for it.
    void begin(m, linked && !typed ? m.id : at, text, typed);
  }

  // ---- what the app does, shown in Discord ----
  const sameFolder = (p: string) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
  /** The first message or run of a chat of a linked folder gets it a thread. Older chats come by /resume. */
  async function offer(chatId: string, seq: number) {
    if (dead || opening.has(chatId) || links.threadOf(chatId) !== undefined) return;
    const chat = host.chat(chatId);
    if (!chat || chat.task) return;
    const rows = host.rows(chatId);
    if (rows.some((r) => r.seq < seq && starts(r))) return;
    const folder = sameFolder(chat.cwd);
    const channel = links.channels().find(([, c]) => sameFolder(c.cwd) === folder)?.[0];
    if (channel === undefined) return;
    opening.add(chatId);
    try {
      while (checks.has(channel)) await checks.get(channel);
      if (dead || !passed.has(channel) || links.threadOf(chatId) !== undefined) return;
      // the app's own name for a chat: its title, else its first message
      const first = rows.find((r) => r.type === 'message' && starts(r))?.data as { text?: unknown } | undefined;
      const said = typeof first?.text === 'string' ? first.text.trim().split('\n')[0]! : '';
      const thread = await makeThread(channel, threadName(chat.title) || clip(host.redact(said), 80).trim() || 'New chat');
      if (thread) bind(thread, chatId, channel);
    } finally { opening.delete(chatId); }
  }
  /** A user's message, or (a scheduled playbook has none) the chat starting to work. */
  const starts = (row: LogRow) => {
    const d = row.data as { role?: unknown; status?: unknown } | null | undefined;
    return (row.type === 'message' && d?.role === 'user') || (row.type === 'status' && d?.status === 'running');
  };
  // a turn of the event loop later: a chat Discord made is bound by then
  const appRow = (row: LogRow) => { if (starts(row)) setImmediate(() => void offer(row.sessionId, row.seq).catch(() => undefined)); };

  /** A thread renamed in Discord renames its chat. An update that keeps the name (an archive) does not. */
  function renamed(thread: string, raw: unknown) {
    const b = links.bindingOf(thread);
    if (!b || typeof raw !== 'string' || !passed.has(b.channel)) return;
    const name = threadName(raw);
    const was = b.name;
    if (!name || was === name) return;
    links.setName(thread, name);
    if (!saveLinks() || was === undefined || b.gone) return;
    const chat = host.chat(b.chat);
    if (chat && threadName(chat.title) !== name) void host.act(b.chat, 'settings', { title: name }).catch(() => undefined);
  }

  // ---- D3: the gateway ----
  const onReady = (user: GatewayUser, go: () => void) => {
    if (dead) return;
    if (user?.bot !== true || user.id !== cfg.bot) return die(NOT_BOT);   // before any REST call, and no dispatch is looked at
    blockedThreads.clear();
    healthy();
    for (const [channel] of links.channels()) {
      // after the check: the status line and the open cards of each of its threads
      void checkChannel(channel).then((r) => { if (r.ok && !dead) for (const [t] of threadsIn(channel)) out?.bound(t); }).catch(() => undefined);
    }
    // ahead of anything that arrives from now on, in each thread's own turn
    for (const [t, b] of links.threads()) chain(t, () => catchUp(t, b.channel));
    go(); // nothing is held in the gateway: interactions never wait, messages wait for their channel's check
    register();
    pollTimer ??= setInterval(poll, o.pollMs ?? POLL_MS);
  };
  const onDispatch = (t: string, d: any) => {
    if (dead || !d || typeof d !== 'object') return;
    switch (t) {
      case 'INTERACTION_CREATE': void handleInteraction(ctx, d).catch(() => undefined); return;
      case 'MESSAGE_CREATE': incoming(d); return;
      case 'GUILD_CREATE':
        if (d.id !== cfg.guild) return;
        botRole = undefined;
        for (const r of d.roles ?? []) {
          roles.set(r.id, String(r.name));
          if (r.tags?.bot_id === cfg.bot && typeof r.id === 'string' && SNOWFLAKE.test(r.id)) botRole = r.id;
        }
        for (const th of d.threads ?? []) {
          parents.set(th.id, th.parent_id ?? '');
          names.set(th.id, String(th.name ?? ''));
          // a binding with no name yet learns it, so that the next rename is seen
          const b = links.bindingOf(th.id);
          if (b && b.name === undefined && threadName(String(th.name ?? ''))) { links.setName(th.id, threadName(String(th.name))); saveLinks(); }
        }
        // Discord sends this after every READY, and when the server is back from an outage. Not at READY: the bot's role, which can be mentioned, is known only now.
        for (const [channel] of links.channels()) void missed(channel);
        return;
      case 'THREAD_UPDATE':
        if (d.guild_id !== cfg.guild || typeof d.id !== 'string') return;
        if (typeof d.name === 'string') names.set(d.id, d.name);
        renamed(d.id, d.name);
        return;
      case 'THREAD_CREATE':
        if (d.guild_id !== cfg.guild || typeof d.id !== 'string') return;
        parents.set(d.id, d.parent_id ?? '');
        names.set(d.id, String(d.name ?? ''));
        if (links.cwdOf(d.parent_id) !== undefined) void sender.join(d.id);
        return;
      case 'THREAD_DELETE': unbind(d.id); parents.delete(d.id); names.delete(d.id); return;
      case 'CHANNEL_DELETE': if (links.cwdOf(d.id) !== undefined) unlink(d.id); return;
      case 'CHANNEL_UPDATE':
        if (links.cwdOf(d.id) === undefined) return;
        if (!isText(d, cfg.guild)) passed.delete(d.id); // shut at once; the check says why
        void checkChannel(d.id).catch(() => undefined);
        return;
    }
  };
  const onState = (s: GatewayState, words: string) => {
    if (dead) return;
    gatewayReady = s === 'ready';
    if (s === 'stopped') return die(words);
    if (failed.size) return;
    if (s === 'connecting') setStatus('connecting', words);
    else if (s === 'ready') healthy();
  };
  // gateway.ts hands on only the READY user; the application id is read off the same frame, before the gateway reads it.
  const open = (url: string): GatewaySocket => {
    const ws = o.open ? o.open(url) : (new WebSocket(url) as unknown as GatewaySocket);
    ws.addEventListener('message', (e) => {
      if (typeof e.data !== 'string' || !e.data.includes('"READY"')) return;
      try {
        const f = JSON.parse(e.data);
        if (f.op === 0 && f.t === 'READY') appId = f.d?.application?.id;
      } catch { /* the gateway drops it too */ }
    });
    return ws;
  };

  // ---- D13: what the sender says was refused ----
  const onForbidden = (channel: string, code: number | undefined) => {
    if (dead) return;
    const linked = links.cwdOf(channel) !== undefined;
    if (code === 10003) {
      parents.delete(channel);
      names.delete(channel);
      return linked ? unlink(channel) : unbind(channel);
    }
    if (linked) {
      if (failed.has(channel)) return;
      passed.delete(channel);
      failed.set(channel, REFUSED);
      setStatus('blocked', REFUSED);
      notePosts(threadsIn(channel), REFUSED);
    } else if (!blockedThreads.has(channel)) {
      blockedThreads.add(channel);
      const b = links.bindingOf(channel);
      if (b) host.note(b.chat, REFUSED);
    }
  };
  const onDrop = (words: string, channel: string) => {
    if (words.includes('(413')) return; // a file too big has its own line in the thread (D10)
    const b = links.bindingOf(channel);
    if (b) host.note(b.chat, words);
  };

  /** Posts are refused for a thread Discord refused, and for a channel (and its threads) not cleared by its check. */
  const shutFor = (to: string) => {
    const channel = links.cwdOf(to) !== undefined ? to : links.bindingOf(to)?.channel;
    return blockedThreads.has(to) || (channel !== undefined && !passed.has(channel));
  };
  function guard(s: Sender): Sender {
    const no = (): Promise<Result> => Promise.resolve({ status: 0, message: 'This channel is blocked.' });
    return {
      ...s,
      post: (to, body, permit) => (shutFor(to) ? no() : s.post(to, body, permit)),
      edit: (to, message, body) => (shutFor(to) ? no() : s.edit(to, message, body)),
      upload: (to, name, bytes, content, permit) => (shutFor(to) ? no() : s.upload(to, name, bytes, content, permit)),
      typing: (to) => { if (!shutFor(to)) s.typing(to); },
    };
  }

  const connected = () => !dead && gatewayReady;
  const cleared = (channel: string) => links.cwdOf(channel) !== undefined && passed.has(channel) && !checks.has(channel);
  const toolPermit = (signal: AbortSignal, to?: string, parent?: string): Permit => () => {
    if (!connected()) return DISCONNECTED;
    if (signal.aborted) return 'Stopped.';
    if (to && (!cleared(parent ?? to) || blockedThreads.has(to) || (parent && parents.get(to) !== parent))) return UNLINKED;
    return undefined;
  };

  async function toolTarget(to: string, channelOnly: boolean, signal: AbortSignal): Promise<Permit | string> {
    const online = toolPermit(signal);
    const stopped = online();
    if (stopped) return stopped;
    let parent: string | undefined;
    if (links.cwdOf(to) === undefined) {
      if (channelOnly) return UNLINKED;
      const info = await sender.getChannel(to, online);
      const disconnected = online();
      if (disconnected) return disconnected;
      if (info.status !== 200 || info.guild_id !== cfg.guild || ![10, 11, 12].includes(info.type ?? 0) || !info.parent_id || !cleared(info.parent_id)) return UNLINKED;
      parent = info.parent_id;
      parents.set(to, parent);
      if (typeof info.name === 'string') names.set(to, info.name);
    }
    const permit = toolPermit(signal, to, parent);
    return permit() ?? permit;
  }

  const toolThreads = (channel: string) => {
    const known = new Map(threadsIn(channel).map(([id, binding]) => [id, names.get(id) || binding.name || id]));
    for (const [id, parent] of parents) if (parent === channel) known.set(id, names.get(id) || known.get(id) || id);
    return known;
  };

  return {
    status(): ChannelState | undefined {
      if (now === undefined) return undefined;
      if (now === 'stopped') return { text: `Stopped: ${said}`, tone: 'warn' };
      if (now !== 'ready' && now !== 'connecting') return { text: said, tone: 'warn' };
      if (saveTries >= SAVE_TOLD) return { text: `Cannot save ${[...unsaved].map((name) => `${id}/${name}`).join(' and ')}. The bot goes on and tries again.`, tone: 'warn' };
      return { text: now === 'ready' ? CONNECTED : said, tone: 'ok' };
    },
    tools() {
      if (!connected()) return undefined;
      return {
        host, sender, guild: cfg.guild, target: toolTarget, permit: toolPermit,
        channels: () => links.channels().filter(([id]) => cleared(id)).map(([id, { cwd }]) => ({ id, name: names.get(id) || id, folder: cwd })),
        threads: toolThreads,
        chatTitle(channel: string, thread: string) {
          const b = links.bindingOf(thread);
          return b?.channel === channel && !b.gone ? host.chat(b.chat)?.title : undefined;
        },
        rememberThread(thread: string, channel: string, name: string) { parents.set(thread, channel); names.set(thread, name); },
      };
    },
    start() {
      const token = host.key(TOKEN_ENV);
      const hasConfig = fs.existsSync(file('config.json'));
      if (!token && !hasConfig) return; // inert: no socket, no REST, no row subscription, no file
      if (!token) return setStatus('needs-token', `Discord needs a bot token. Save it with: reins key ${id} ${TOKEN_ENV}, then restart Reins.`);
      if (!hasConfig) return setStatus('needs-config', `Discord needs ${id}/config.json in the Reins folder.`);
      let json: unknown;
      try { json = JSON.parse(fs.readFileSync(file('config.json'), 'utf8')); } catch { return setStatus('needs-config', 'config.json is not valid JSON.'); }
      const c = parseConfig(json);
      if (typeof c === 'string') return setStatus('needs-config', c);
      cfg = c;
      legacy = legacyConfig(json);
      try {
        links = Links.load(folder);
        state = loadState(folder);
      } catch (e) {
        dead = true;
        return setStatus('stopped', (e as Error).message);
      }
      raw = createSender({ token, api: o.api, fetch: o.fetch, after: o.wait, redact: host.redact, onDrop, onFatal: die, onForbidden });
      sender = guard(raw);
      out = makeOutbound({ host, sender, links, save: () => void saveLinks(), blocked: shutFor });
      const offOut = host.onRow(out.onRow);
      const offApp = host.onRow(appRow);
      offRows = () => { offOut(); offApp(); };
      ctx = {
        host, sender, cfg, links,
        appId: () => appId,
        commandsSha: () => state.commands,
        saveCommandsSha: (sha) => { if (dead) return false; state.commands = sha; return keep(); },
        linkedCwd: (channel) => (passed.has(channel) ? links.cwdOf(channel) : undefined),
        boundChat: (thread) => {
          const b = links.bindingOf(thread);
          return b && !b.gone && passed.has(b.channel) && !blockedThreads.has(thread) ? b.chat : undefined;
        },
        typedAllowed: (channel, parent) => {
          const home = links.cwdOf(channel) !== undefined ? channel : links.bindingOf(channel)?.channel ?? parents.get(channel) ?? parent;
          // a channel not linked yet counts once its own check passed: that is where /project links it
          if (!dead && links.cwdOf(channel) === undefined && !links.bindingOf(channel) && passed.has(channel) && !checks.has(channel)) return true;
          return !dead && !!home && cleared(home) && !blockedThreads.has(channel);
        },
        parentOf,
        checkChannel,
        makeThread,
        bind,
        link: (channel, cwd) => {
          if (dead) return false;
          links.link(channel, cwd);
          if (links.seenOf(channel) === undefined) links.setSeen(channel, idNow());
          if (!saveLinks()) return false;
          if (!failed.size) healthy();
          registerSoon();
          return true;
        },
        fromDiscord: (chat, seqs) => out?.fromDiscord(chat, seqs),
        setStatus: (words) => { if (!dead && now) setStatus(now, words); },
      };
      setStatus('connecting', 'Connecting to Discord.');
      gw = connectGateway({ token, url: o.gateway ?? GATEWAY, open, after: o.after, rand: o.rand, onReady, onDispatch, onState });
    },
    async stop() {
      if (gw && !dead) setStatus('stopped', 'Stopped.');
      dead = true;
      await shut();
    },
    changed() {
      if (!dead && appId) registerSoon();
    },
  };
}
