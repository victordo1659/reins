// W36 T5: the Discord bridge against a scripted ChannelHost and the fake Discord on 127.0.0.1. No network, no real token.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { LogRow } from '../src/store.js';
import type { Channel, ChannelHost } from '../src/mods/types.js';
import { makeDiscord } from '../src/mods/discord/index.js';
import { cut, type DiscordOverrides } from '../src/mods/discord/bridge.js';
import { startFakeDiscord, type FakeDiscordOpts } from './fake-discord.js';
import { cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 30_000 });

const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const THREAD = '300000000000000003';
const USER = '400000000000000004';
const OTHER = '400000000000000005';
const TOKEN = 'tok.BOTTOKEN0123456789abcdefXYZ';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The words of the spec, written out so a change of wording fails here.
const W = {
  notice: 'Messages sent while Reins was disconnected may not have run. Resend as needed.',
  busy: 'Reins is busy in this chat. Send again when it is done.',
  slash: 'Reins commands are not taken from Discord. Send plain text.',
  files: 'Files are not taken from Discord.',
  waitingStop: 'Reins is waiting for an answer in the app. Stop it there.',
  nothing: 'Nothing from Discord is running.',
  waiting: 'Reins is waiting for an answer in the app.',
  failed: 'The turn failed. Details are in the Reins app.',
  joined: 'This turn went on in the Reins app. Its reply is there.',
  noReply: 'The turn ended with no reply. Details are in the Reins app.',
  gone: 'The Reins chat for this thread is gone. Remove discord/state.json in the Reins folder and restart to make a new one.',
  openFail: 'Reins could not open the chat folder. See the Reins app.',
  notBot: 'This token is not the bot named in config.json.',
  link: 'Reins cannot use that thread. It must be a private thread in the configured server, with the bot added by you.',
  damaged: 'discord/state.json is damaged. Fix or remove it, then restart.',
  changed: 'The link in config.json changed. Remove discord/state.json in the Reins folder to start a new chat for it.',
  rest: 'The rest is in the Reins app.',
};

let n = 0;
/** Message ids that rise with every call (18 digits). */
const mid = () => '5' + String(++n).padStart(17, '0');
const msg = (content: string, over: Record<string, unknown> = {}) => ({
  id: mid(), channel_id: THREAD, guild_id: GUILD, type: 0, content, author: { id: USER }, attachments: [], ...over,
});

type Chat = { gone: true } | { cwd: string; status: 'idle' | 'running' | 'waiting' | 'closed' } | undefined;

/** A ChannelHost that records what the bridge does and lets a test drive the rows of the owned chat. */
function scripted(dir: string, token: string | undefined) {
  const subs = new Set<(r: LogRow) => void>();
  const h = {
    chatState: undefined as Chat,
    says: [] as string[], stops: 0, notes: [] as string[], opens: [] as Array<[string, string]>,
    openResult: undefined as { error: string } | undefined,
    onSay: undefined as (() => void) | undefined,
    seq: 0, subscribed: 0,
    /** A row as the session logs it: every subscriber is called synchronously, with the next seq. */
    emit(type: string, data: unknown = {}, seq?: number): number {
      const at = seq ?? ++h.seq;
      const row = { sessionId: 'c1', seq: at, ts: 0, type, data } as LogRow;
      for (const f of [...subs]) f(row);
      return at;
    },
  };
  const host: ChannelHost = {
    dir, now: Date.now,
    key: (name) => (name === 'DISCORD_BOT_TOKEN' ? token : undefined),
    redact: (s) => (token ? s.split(token).join('[hidden]') : s),
    chat: () => h.chatState,
    openChat: (cwd, title) => {
      h.opens.push([cwd, title]);
      if (h.openResult) return h.openResult;
      h.chatState = { cwd, status: 'idle' };
      return { ok: true };
    },
    say: (text) => {
      const c = h.chatState;
      if (!c || 'gone' in c) return { error: 'There is no chat.' };
      if (c.status !== 'idle' && c.status !== 'closed') return { busy: true };
      h.says.push(text);
      h.onSay?.();
      return { turn: ++h.seq };
    },
    stop: () => { h.stops++; return { ok: true }; },
    note: (text) => { h.notes.push(text); },
    onRow: (fn) => { subs.add(fn); h.subscribed++; return () => { subs.delete(fn); }; },
  };
  return { host, h };
}

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const s of stops.splice(0).reverse()) { try { await s(); } catch { /* already stopped */ } }
  await cleanup();
});

const CONFIG = { bot: BOT, guild: GUILD, thread: THREAD, cwd: os.tmpdir(), users: [USER] };

type Setup = {
  config?: unknown | false;
  token?: string | false;
  state?: string;
  chat?: Chat;
  fake?: FakeDiscordOpts | false;
  over?: DiscordOverrides;
  start?: boolean;
};

/** A home, a scripted host, a fake Discord and the bridge, started unless the test says not to. */
async function setup(o: Setup = {}) {
  const dir = tmpDir();
  const folder = path.join(dir, 'discord');
  if (o.config !== false) { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify(o.config ?? CONFIG)); }
  if (o.state !== undefined) { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'state.json'), o.state); }
  const { host, h } = scripted(dir, o.token === false ? undefined : (o.token ?? TOKEN));
  h.chatState = o.chat;
  const fd = await startFakeDiscord(o.fake === false ? {} : { user: { id: BOT }, ...o.fake });
  fd.channel(THREAD, { type: 12, guild_id: GUILD });
  stops.push(() => fd.stop());
  const closes: number[] = [];
  const ch: Channel = makeDiscord(host, {
    gateway: fd.gatewayUrl, api: fd.apiUrl, wait: async () => {}, rand: () => 0,
    open: (url) => {
      const ws = new WebSocket(url);
      const close = ws.close.bind(ws);
      ws.close = (code?: number, reason?: string) => { closes.push(code ?? 0); close(code, reason); };
      return ws as never;
    },
    ...o.over,
  });
  stops.push(() => ch.stop());
  const read = (f: string) => { try { return JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')); } catch { return undefined; } };
  const t = {
    dir, folder, host, h, fd, ch, closes,
    status: () => read('status.json') as { state: string; why: string } | undefined,
    state: () => read('state.json') as { v: number; thread: string; cwd: string; gone?: boolean; done: string[] } | undefined,
    posts: () => fd.requestsFor('POST', /\/messages$/).map((r) => r.body.content as string),
    waitStatus: (s: string) => until(() => t.status()?.state === s, 8000),
    waitPosts: (k: number) => until(() => t.posts().length >= k, 8000),
    waitSays: (k: number) => until(() => h.says.length >= k, 8000),
    /** The thread is checked and live. */
    ready: async () => { await t.waitStatus('ready'); },
    // a closed socket (a stopped bridge) just loses the message, as Discord would
    send: (content: string, over: Record<string, unknown> = {}) => { const m = msg(content, over); try { fd.dispatch('MESSAGE_CREATE', m); } catch { /* no open socket */ } return m; },
    /** After ignored messages: an allowed one that must be the only one to reach the chat. */
    sentinel: async () => { const k = h.says.length; t.send('SENT'); await t.waitSays(k + 1); expect(h.says.at(-1)).toBe('SENT'); },
  };
  if (o.start !== false) { ch.start(); }
  return t;
}
type World = Awaited<ReturnType<typeof setup>>;
const live = async (o: Setup = {}): Promise<World> => { const w = await setup(o); await w.ready(); return w; };

describe('inert start (D2)', () => {
  it('no config and no key: no socket, no REST, no row subscription, no file or folder', async () => {
    const w = await setup({ config: false, token: false });
    await sleep(200);
    expect(w.fd.connections).toBe(0);
    expect(w.fd.requests).toEqual([]);
    expect(w.h.subscribed).toBe(0);
    expect(fs.readdirSync(w.dir)).toEqual([]);
  });

  it('the key alone: only status.json (needs-config); the config alone: only status.json (needs-token)', async () => {
    const a = await setup({ config: false });
    expect(a.status()).toMatchObject({ state: 'needs-config' });
    expect(fs.readdirSync(a.folder)).toEqual(['status.json']);
    const b = await setup({ token: false });
    expect(b.status()).toMatchObject({ state: 'needs-token' });
    expect(fs.readdirSync(b.folder).sort()).toEqual(['config.json', 'status.json']);
    for (const w of [a, b]) { await sleep(100); expect(w.fd.connections).toBe(0); expect(w.fd.requests).toEqual([]); expect(w.h.subscribed).toBe(0); }
  });

  it('an env DISCORD_BOT_TOKEN alone connects nothing: the key comes only from the key store', async () => {
    process.env.DISCORD_BOT_TOKEN = 'from-the-env-0123456789';
    try {
      const w = await setup({ token: false });
      await sleep(150);
      expect(w.fd.connections).toBe(0);
      expect(w.status()?.state).toBe('needs-token');
    } finally { delete process.env.DISCORD_BOT_TOKEN; }
  });
});

describe('config and state (D3)', () => {
  const bad: Array<[string, unknown]> = [
    ['an id of the wrong shape', { ...CONFIG, bot: 'abc' }],
    ['a short thread id', { ...CONFIG, thread: '12345' }],
    ['an extra key', { ...CONFIG, extra: 1 }],
    ['a missing key', { bot: BOT, guild: GUILD, thread: THREAD, users: [USER] }],
    ['a relative cwd', { ...CONFIG, cwd: 'some/dir' }],
    ['no users', { ...CONFIG, users: [] }],
    ['21 users', { ...CONFIG, users: Array.from({ length: 21 }, (_, i) => String(400000000000000100 + i)) }],
    ['a user that is not an id', { ...CONFIG, users: ['me'] }],
    ['an array', [1]],
  ];
  it.each(bad)('%s: nothing connects and the status says why', async (_name, config) => {
    const w = await setup({ config });
    expect(w.status()).toMatchObject({ state: 'needs-config' });
    expect(w.status()!.why.length).toBeGreaterThan(5);
    await sleep(100);
    expect(w.fd.connections).toBe(0);
    expect(w.fd.requests).toEqual([]);
    expect(w.h.subscribed).toBe(0);
    expect(w.state()).toBeUndefined();
  });

  it('a config that is not JSON is refused too', async () => {
    const w = await setup({ config: false, start: false });
    fs.mkdirSync(w.folder, { recursive: true });
    fs.writeFileSync(path.join(w.folder, 'config.json'), '{nope');
    w.ch.start();
    expect(w.status()).toMatchObject({ state: 'needs-config', why: 'config.json is not valid JSON.' });
    expect(w.fd.connections).toBe(0);
  });

  it.each([['thread', { ...CONFIG, thread: '300000000000000099' }], ['cwd', { ...CONFIG, cwd: path.join(os.tmpdir(), 'elsewhere') }]])(
    'the %s changed after a chat is owned: stops with the D3 words and moves nothing', async (_k, config) => {
      const state = JSON.stringify({ v: 2, thread: THREAD, cwd: os.tmpdir(), done: [] });
      const w = await setup({ config, state, chat: { cwd: os.tmpdir(), status: 'idle' } });
      expect(w.status()).toEqual(expect.objectContaining({ state: 'stopped', why: W.changed }));
      await sleep(100);
      expect(w.fd.connections).toBe(0);
      expect(w.h.opens).toEqual([]);
    });

  it('state.json damaged (not JSON, wrong v): stops with words and makes no chat', async () => {
    for (const state of ['{nope', JSON.stringify({ v: 1, thread: THREAD, cwd: os.tmpdir(), done: [] }), JSON.stringify({ v: 2, thread: THREAD, cwd: os.tmpdir(), done: 'x' })]) {
      const w = await setup({ state });
      expect(w.status()).toEqual(expect.objectContaining({ state: 'stopped', why: W.damaged }));
      await sleep(100);
      expect(w.fd.connections).toBe(0);
      expect(w.h.opens).toEqual([]);
      expect(fs.readFileSync(path.join(w.folder, 'state.json'), 'utf8')).toBe(state);
    }
  });
});

describe('the bot check (D4 step 1)', () => {
  it.each([
    ['another user.id', { id: '100000000000000999' }],
    ['a user that is not a bot', { id: BOT, bot: false }],
  ])('READY with %s: stops with words, zero REST calls, zero say', async (_n, user) => {
    const w = await setup({ fake: { user } });
    await w.waitStatus('stopped');
    expect(w.status()!.why).toBe(W.notBot);
    w.send('hello');
    await sleep(200);
    expect(w.fd.requests).toEqual([]);
    expect(w.h.says).toEqual([]);
    expect(w.h.opens).toEqual([]);
  });
});

describe('the link check (D4 step 2)', () => {
  it('type 12 in the configured guild passes', async () => {
    const w = await live();
    expect(w.status()).toMatchObject({ state: 'ready' });
    expect(w.fd.requestsFor('GET', /^\/channels\//).map((r) => r.path)).toEqual([`/channels/${THREAD}`]);
    expect(w.fd.requests[0]!.headers.authorization).toBe(`Bot ${TOKEN}`);
  });

  it.each([
    ['a public thread (type 11)', { type: 11, guild_id: GUILD }],
    ['a text channel (type 0)', { type: 0, guild_id: GUILD }],
    ['another guild', { type: 12, guild_id: '200000000000000999' }],
    ['a 403', { status: 403 }],
    ['a 404', { status: 404 }],
  ])('%s: blocked, and a later allowed message runs nothing and sends nothing', async (_n, ch) => {
    const w = await setup({ start: false });
    w.fd.channel(THREAD, ch);
    w.ch.start();
    await w.waitStatus('blocked');
    expect(w.status()!.why).toBe(W.link);
    w.send('hello');
    await sleep(250);
    expect(w.h.says).toEqual([]);
    expect(w.h.opens).toEqual([]);
    expect(w.posts()).toEqual([]);
  });

  it('a 5xx on the check is blocked with its own words after the retries', async () => {
    const w = await setup({ start: false });
    w.fd.channel(THREAD, { status: 500 });
    w.ch.start();
    await w.waitStatus('blocked');
    expect(w.status()!.why).toContain('could not reach Discord');
    expect(w.fd.requestsFor('GET', /^\/channels\//)).toHaveLength(3);
  });

  it('a 401 on the check stops the whole bridge', async () => {
    const w = await setup({ start: false });
    w.fd.channel(THREAD, { status: 401 });
    w.ch.start();
    await w.waitStatus('stopped');
    expect(w.status()!.why).toBe('Discord refused the bot token.');
    expect(w.posts()).toEqual([]);
  });

  it('a message sent while GET /channels is pending runs once after the pass', async () => {
    const w = await setup({ start: false });
    w.fd.channel(THREAD, { type: 12, guild_id: GUILD, delayMs: 400 });
    w.ch.start();
    await w.fd.waitRequest((r) => r.method === 'GET');
    w.send('early');
    await sleep(150);
    expect(w.h.says).toEqual([]);
    await w.waitSays(1);
    expect(w.h.says).toEqual(['early']);
    await sleep(150);
    expect(w.h.says).toEqual(['early']);
    expect(w.posts()).toEqual([]); // first setup: no notice
  });

  it('25 messages during the check: 20 held and run, 5 dropped, and the notice is posted even on a first setup', async () => {
    const w = await setup({ start: false });
    w.fd.channel(THREAD, { type: 12, guild_id: GUILD, delayMs: 500 });
    w.ch.start();
    await w.fd.waitRequest((r) => r.method === 'GET');
    const sent = Array.from({ length: 25 }, (_, i) => w.send(`m${i}`));
    await w.waitSays(20);
    await sleep(250);
    expect(w.h.says).toEqual(sent.slice(0, 20).map((m) => m.content));
    await w.waitPosts(1);
    expect(w.posts()).toEqual([W.notice]);
  });

  it('held messages run in id order', async () => {
    const w = await setup({ start: false });
    w.fd.channel(THREAD, { type: 12, guild_id: GUILD, delayMs: 300 });
    w.ch.start();
    await w.fd.waitRequest((r) => r.method === 'GET');
    const a = msg('first'), b = msg('second');
    w.fd.dispatch('MESSAGE_CREATE', b);
    w.fd.dispatch('MESSAGE_CREATE', a);
    await w.waitSays(2);
    expect(w.h.says).toEqual(['first', 'second']);
  });
});

describe('the notice (D4 step 4)', () => {
  it('a new READY on a bound link posts one notice; none for RESUMED; none for the first READY of a new link; no history is fetched', async () => {
    const w = await live({ chat: { cwd: CONFIG.cwd, status: 'idle' } });
    await w.waitPosts(1);
    expect(w.posts()).toEqual([W.notice]);
    w.fd.op7(); // a resume, not a new READY
    await w.fd.waitFrame(6);
    await until(() => w.fd.connections === 2);
    await sleep(300);
    expect(w.posts()).toEqual([W.notice]);
    expect(w.fd.requestsFor('GET', /^\/channels\//)).toHaveLength(1);
    w.fd.op9(false); // a new Identify: a new READY
    await w.fd.waitFrame(2, 2);
    await w.waitPosts(2);
    expect(w.posts()).toEqual([W.notice, W.notice]);
    expect(w.fd.requestsFor('GET', /messages/)).toEqual([]);
    const fresh = await live();
    await sleep(200);
    expect(fresh.posts()).toEqual([]);
  });
});

describe('inbound (D5)', () => {
  it('ignores bots, webhooks, system types, a sibling thread, another guild, a DM and a user not on the list', async () => {
    const w = await live();
    w.send('x', { author: { id: USER, bot: true } });
    w.send('x', { webhook_id: '999999999999999999' });
    w.send('x', { type: 7 });
    w.send('x', { channel_id: '300000000000000077' });
    w.send('x', { guild_id: '200000000000000077' });
    w.send('x', { guild_id: undefined });
    w.send('x', { author: { id: OTHER } });
    await w.sentinel();
    expect(w.h.says).toEqual(['SENT']);
    expect(w.posts()).toEqual([]);
  });

  it('a reply (type 19) is taken', async () => {
    const w = await live();
    w.send('replying', { type: 19 });
    await w.waitSays(1);
    expect(w.h.says).toEqual(['replying']);
  });

  it('a message already taken runs nothing again', async () => {
    const w = await live();
    const m = w.send('once');
    await w.waitSays(1);
    w.fd.dispatch('MESSAGE_CREATE', m);
    w.fd.dispatch('MESSAGE_CREATE', m);
    await w.sentinel();
    expect(w.h.says).toEqual(['once', 'SENT']);
  });

  it('done is written before say, and a write that fails runs nothing and stops the bridge', async () => {
    const w = await live();
    let seen: string[] | undefined;
    w.h.onSay = () => { seen = w.state()?.done; };
    const m = w.send('first');
    await w.waitSays(1);
    expect(seen).toEqual([m.id]);
    // a folder where the temp file goes makes the next write fail
    fs.mkdirSync(path.join(w.folder, `state.json.tmp-${process.pid}`));
    w.send('second');
    await w.waitStatus('stopped');
    expect(w.status()!.why).toContain('state.json could not be written');
    await sleep(100);
    expect(w.h.says).toEqual(['first']);
    w.send('third');
    await sleep(150);
    expect(w.h.says).toEqual(['first']);
  });

  it('two ids arriving out of order both run once', async () => {
    const w = await live();
    const a = msg('older'), b = msg('newer');
    w.fd.dispatch('MESSAGE_CREATE', b);
    await w.waitSays(1);
    w.fd.dispatch('MESSAGE_CREATE', a);
    await w.waitSays(2);
    w.fd.dispatch('MESSAGE_CREATE', a);
    w.fd.dispatch('MESSAGE_CREATE', b);
    await w.sentinel();
    expect(w.h.says).toEqual(['newer', 'older', 'SENT']);
  });

  it('201 ids: the smallest is evicted; a later message below the new smallest is ignored, never run', async () => {
    const w = await live();
    const ms = Array.from({ length: 201 }, (_, i) => msg(`m${i}`));
    for (const m of ms) w.fd.dispatch('MESSAGE_CREATE', m);
    await w.waitSays(201);
    expect(w.state()!.done).toHaveLength(200);
    expect(w.state()!.done[0]).toBe(ms[1]!.id);
    w.fd.dispatch('MESSAGE_CREATE', ms[0]);                             // evicted: too old
    w.fd.dispatch('MESSAGE_CREATE', msg('never seen', { id: '5' + '0'.padStart(17, '0') })); // below the smallest
    w.fd.dispatch('MESSAGE_CREATE', ms[1]);                             // in done
    await w.sentinel();
    expect(w.h.says).toHaveLength(202);
  });
});

describe('routing (D5 rules 7 to 12)', () => {
  it('the first allowed message makes one chat in the config cwd and posts nothing; the next goes to the same chat', async () => {
    const w = await live();
    w.send('one');
    await w.waitSays(1);
    expect(w.h.opens).toEqual([[CONFIG.cwd, 'Discord']]);
    w.send('two');
    await w.waitSays(2);
    expect(w.h.opens).toHaveLength(1);
    expect(w.h.says).toEqual(['one', 'two']);
    expect(w.posts()).toEqual([]);
    expect(w.h.notes).toEqual([]);
  });

  it('a refused open goes to the status in fixed words (no server text, which may hold a path) and the thread gets the folder line; nothing is said', async () => {
    const w = await live();
    w.h.openResult = { error: 'That folder is too wide: E:\\secret\\place' };
    w.send('one');
    await w.waitPosts(1);
    expect(w.posts()).toEqual([W.openFail]);
    expect(w.status()!.why).toBe('Reins could not open the chat in the configured folder. Open the app to see why.');
    expect(JSON.stringify(w.status())).not.toContain('secret');
    expect(w.h.says).toEqual([]);
  });

  it('with no state.json (the owner removed it to start over) a gone chat is replaced: one open in the config folder, then the text', async () => {
    const w = await live({ chat: { gone: true } });
    await w.waitPosts(1); // the notice: the link was bound
    w.send('one');
    await until(() => w.h.says.length === 1);
    expect(w.h.opens).toEqual([[CONFIG.cwd, 'Discord']]);
    expect(w.h.says).toEqual(['one']);
    expect(w.posts()).toEqual([W.notice]);
  });

  it('with no state.json, a live chat in another folder stops the bridge: no open, no say (the folder comes from the config)', async () => {
    const w = await setup({ chat: { cwd: path.join(os.tmpdir(), 'elsewhere'), status: 'idle' } });
    await until(() => w.status()?.state === 'stopped');
    expect(w.status()!.why).toContain('in another folder');
    expect(w.fd.connections).toBe(0);
    expect(w.h.opens).toEqual([]);
    expect(w.h.says).toEqual([]);
  });

  it('a gone chat with state.json is not replaced: gone is written, the line is sent once', async () => {
    const w = await live({ state: JSON.stringify({ v: 2, thread: THREAD, cwd: CONFIG.cwd, done: [] }), chat: { gone: true } });
    await w.waitPosts(1); // the notice: the link was bound
    w.send('one');
    await w.waitPosts(2);
    expect(w.posts()[1]).toBe(W.gone);
    expect(w.state()!.gone).toBe(true);
    w.send('two');
    await sleep(250);
    expect(w.posts()).toEqual([W.notice, W.gone]);
    expect(w.h.opens).toEqual([]);
    expect(w.h.says).toEqual([]);
  });

  it('gone persisted in state.json is respected after a restart', async () => {
    const w = await live({ state: JSON.stringify({ v: 2, thread: THREAD, cwd: CONFIG.cwd, gone: true, done: [] }), chat: undefined });
    w.send('one');
    await w.waitPosts(1);
    expect(w.posts()).toEqual([W.gone]);
    expect(w.h.opens).toEqual([]);
  });

  it('a Closed chat keeps the link: the next message reopens it, no gone, no new chat', async () => {
    const w = await live({ chat: { cwd: CONFIG.cwd, status: 'closed' } });
    await w.waitPosts(1);
    w.send('wake up');
    await w.waitSays(1);
    expect(w.h.says).toEqual(['wake up']);
    expect(w.h.opens).toEqual([]);
    expect(w.state()!.gone).toBeUndefined();
  });
});

describe('busy, stop, slash and files', () => {
  it('a message while a turn runs gets the busy line and is not sent to the chat; allow while it waits too', async () => {
    const w = await live();
    w.send('go');
    await w.waitSays(1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'running' };
    w.send('more');
    await w.waitPosts(1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'waiting' };
    w.send('allow abcd');
    await w.waitPosts(2);
    expect(w.posts()).toEqual([W.busy, W.busy]);
    expect(w.h.says).toEqual(['go']);
  });

  it('stop during a Discord turn calls host.stop; while waiting it points to the app; with no Discord turn it says so', async () => {
    const w = await live();
    w.send('stop');
    await w.waitPosts(1);
    expect(w.posts()).toEqual([W.nothing]);
    w.send('go');
    await w.waitSays(1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'running' };
    w.send('stop');
    await until(() => w.h.stops === 1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'waiting' };
    w.send('stop');
    await w.waitPosts(2);
    expect(w.posts()).toEqual([W.nothing, W.waitingStop]);
    expect(w.h.stops).toBe(1);
  });

  it('slash text and attachments get their lines and reach no chat', async () => {
    const w = await live();
    w.send('/model x');
    w.send('look', { attachments: [{ id: '1' }] });
    w.send('', { attachments: [{ id: '2' }] });
    await w.waitPosts(3);
    expect(w.posts()).toEqual([W.slash, W.files, W.files]);
    expect(w.h.says).toEqual([]);
    expect(w.h.opens).toEqual([]);
    w.send('   ');
    await w.sentinel();
    expect(w.h.says).toEqual(['SENT']);
  });
});

describe('outbound (D6)', () => {
  /** A Discord turn is open: the message was said and the chat runs. */
  const turn = async (w: World, text = 'go') => {
    const k = w.h.says.length;
    w.send(text);
    await w.waitSays(k + 1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'running' };
    return w.h.seq;
  };
  const idle = (w: World) => { w.h.chatState = { cwd: CONFIG.cwd, status: 'idle' }; w.h.emit('status', { status: 'idle' }); };

  it('the turn_ended text goes to the thread with the safe fields; then the idle status closes the turn with no extra line', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('turn_ended', { text: 'Hello there' });
    idle(w);
    await w.waitPosts(1);
    await sleep(150);
    expect(w.posts()).toEqual(['Hello there']);
    const r = w.fd.requestsFor('POST', /\/messages$/)[0]!;
    expect(r.path).toBe(`/channels/${THREAD}/messages`);
    expect(r.body).toMatchObject({ content: 'Hello there', allowed_mentions: { parse: [] }, flags: 4, enforce_nonce: true });
    expect(typeof r.body.nonce).toBe('string');
    expect(r.body.nonce.length).toBeLessThanOrEqual(25);
  });

  it('a long reply is cut at 1,900 on line ends into at most 4 parts, then the rest line', async () => {
    const w = await live();
    await turn(w);
    const line = 'x'.repeat(99);
    w.h.emit('turn_ended', { text: Array.from({ length: 150 }, () => line).join('\n') });
    await w.waitPosts(4);
    await sleep(150);
    const p = w.posts();
    expect(p).toHaveLength(4);
    for (const part of p) { expect(part.length).toBeLessThanOrEqual(2000); }
    for (const part of p.slice(0, 3)) { expect(part.length).toBeLessThanOrEqual(1900); expect(part.split('\n').every((l) => l === line)).toBe(true); }
    expect(p[3]!.endsWith(`\n${W.rest}`)).toBe(true);
  });

  it('cut: short text is one part; one huge line is cut at 1,900; nothing is lost under the cap', () => {
    expect(cut('hi')).toEqual(['hi']);
    const big = cut('y'.repeat(4000));
    expect(big.map((p) => p.length)).toEqual([1900, 1900, 200]);
    const lines = Array.from({ length: 70 }, (_, i) => `line ${i}`.padEnd(60, '.')).join('\n');
    expect(cut(lines).join('\n')).toBe(lines);
  });

  it('turn_failed sends only the fixed line: an error holding a path is not sent', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('turn_failed', { error: 'ENOENT at C:\\Users\\someone\\secret-project\\file.ts' });
    idle(w);
    await w.waitPosts(1);
    await sleep(150);
    expect(w.posts()).toEqual([W.failed]);
    expect(JSON.stringify(w.fd.requests.map((r) => r.raw))).not.toContain('someone');
  });

  it('a held question sends only the waiting line, no card detail', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('question', { id: 'q1', kind: 'tool', detail: '{"command":"rm -rf /"}' });
    w.h.emit('status', { status: 'waiting' });
    await w.waitPosts(1);
    await sleep(150);
    expect(w.posts()).toEqual([W.waiting]);
  });

  it('app turns, background wakes and everything else send nothing outside a Discord turn', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('turn_ended', { text: 'REPLY' });
    idle(w);
    await w.waitPosts(1);
    // the Discord turn is over: now the app and the wake
    w.h.emit('message', { role: 'user', text: 'typed in the app' });
    w.h.emit('status', { status: 'running' });
    w.h.emit('turn_ended', { text: 'APP ANSWER' });
    w.h.emit('turn_failed', { error: 'x' });
    w.h.emit('message', { role: 'user', text: 'a background item ended', by: 'reins' });
    w.h.emit('turn_ended', { text: 'WAKE ANSWER' });
    w.h.emit('note', { text: 'a note' });
    idle(w);
    await sleep(300);
    expect(w.posts()).toEqual(['REPLY']);
  });

  it('a turn joined from the app (card_queued) gets the joined line and nothing after it', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('card_queued', { text: 'steer' });
    w.h.emit('turn_ended', { text: 'LATE' });
    idle(w);
    await w.waitPosts(1);
    await sleep(200);
    expect(w.posts()).toEqual([W.joined]);
  });

  it('a user message in the turn from the app also joins it', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('message', { role: 'user', text: 'typed in the app' });
    w.h.emit('turn_ended', { text: 'LATE' });
    await w.waitPosts(1);
    await sleep(150);
    expect(w.posts()).toEqual([W.joined]);
  });

  it('a turn that ends with empty text sends the no-reply line once', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('turn_ended', { text: '' });
    idle(w);
    await w.waitPosts(1);
    await sleep(150);
    expect(w.posts()).toEqual([W.noReply]);
  });

  it('a Closed status closes the turn the same way', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('status', { status: 'closed' });
    await w.waitPosts(1);
    expect(w.posts()).toEqual([W.noReply]);
  });

  it('rows at or below the turn seq are skipped (the turn window)', async () => {
    const w = await live();
    const t = await turn(w);
    w.h.emit('turn_ended', { text: 'OLD AT' }, t);
    w.h.emit('turn_ended', { text: 'OLD BELOW' }, t - 1);
    w.h.emit('turn_ended', { text: 'NEW' }, t + 5);
    await w.waitPosts(1);
    await sleep(150);
    expect(w.posts()).toEqual(['NEW']);
  });

  it('a row handler never runs inside the chat: emit returns before anything is sent, and a throw cannot reach it', async () => {
    const w = await live();
    await turn(w);
    w.h.emit('turn_ended', { text: 'ok' });
    expect(w.posts()).toEqual([]); // queued by setImmediate
    expect(() => w.h.emit('turn_ended', null as never)).not.toThrow();
    await w.waitPosts(1);
  });
});

describe('send failures (D7)', () => {
  it('a 403 on a send is blocked in memory only: nothing in state.json; a new READY with a passing check clears it', async () => {
    const w = await live();
    w.send('go');
    await w.waitSays(1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'running' };
    w.fd.route('POST', `/channels/${THREAD}/messages`, { status: 403, body: { message: 'Missing Access' } });
    w.h.emit('turn_ended', { text: 'reply' });
    await w.waitStatus('blocked');
    expect(w.h.notes.some((t) => t.includes('Discord refused replies to this thread'))).toBe(true);
    expect(JSON.stringify(w.state())).not.toContain('blocked');
    w.h.chatState = { cwd: CONFIG.cwd, status: 'idle' };
    const sent = w.posts().length;
    w.send('while blocked');
    await sleep(250);
    expect(w.h.says).toEqual(['go']);
    expect(w.posts()).toHaveLength(sent);
    w.fd.route('POST', `/channels/${THREAD}/messages`, { status: 200, body: {} });
    w.fd.op9(false);
    await until(() => w.status()?.state === 'ready', 8000);
    w.send('after');
    await w.waitSays(2);
    expect(w.h.says).toEqual(['go', 'after']);
  });

  it('a 401 on a send stops the bridge', async () => {
    const w = await live();
    w.send('go');
    await w.waitSays(1);
    w.fd.route('POST', `/channels/${THREAD}/messages`, { status: 401, body: { message: '401: Unauthorized' } });
    w.h.emit('turn_ended', { text: 'reply' });
    await w.waitStatus('stopped');
    expect(w.status()!.why).toBe('Discord refused the bot token.');
  });
});

describe('secrets (D10)', () => {
  it('the token is in no file under the home, no note, no status and no REST body; a reply that echoes it is masked', async () => {
    const w = await live();
    w.send('go');
    await w.waitSays(1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'running' };
    w.h.emit('turn_ended', { text: `the key is ${TOKEN}` });
    await w.waitPosts(1);
    w.fd.route('POST', `/channels/${THREAD}/messages`, { status: 400, body: { message: `bad ${TOKEN}` } });
    w.h.emit('turn_ended', { text: 'again' });
    w.h.emit('turn_failed', { error: TOKEN });
    await until(() => w.h.notes.length >= 1);
    await w.ch.stop();
    expect(w.posts()[0]).toBe('the key is [hidden]');
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
    walk(w.dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(fs.readFileSync(f, 'utf8')).not.toContain(TOKEN);
    for (const t of w.h.notes) expect(t).not.toContain(TOKEN);
    for (const r of w.fd.requests) expect(r.raw).not.toContain(TOKEN);
    expect(w.fd.framesOp(2)[0]!.raw).toContain(TOKEN); // the only place it goes besides the header
  });
});

describe('teardown (D8)', () => {
  it('stop() closes with 1000, drops waiting sends with one note, and nothing is sent after', async () => {
    const w = await live();
    w.send('go');
    await w.waitSays(1);
    w.h.chatState = { cwd: CONFIG.cwd, status: 'running' };
    w.fd.route('POST', `/channels/${THREAD}/messages`, { status: 200, body: {}, delayMs: 600 });
    for (let i = 0; i < 4; i++) w.h.emit('turn_ended', { text: `part ${i}` });
    await w.fd.waitRequest((r) => r.method === 'POST');
    await w.ch.stop();
    expect(w.closes).toContain(1000);
    expect(w.h.notes.filter((t) => t.includes('were not sent to Discord because Reins stopped'))).toHaveLength(1);
    const after = w.fd.requests.length;
    w.h.emit('turn_ended', { text: 'late' });
    w.send('late');
    await sleep(700);
    expect(w.fd.requests).toHaveLength(after);
    expect(w.status()).toMatchObject({ state: 'stopped' });
  });

  it('stop() of an inert bridge writes nothing', async () => {
    const w = await setup({ config: false, token: false });
    await w.ch.stop();
    expect(fs.readdirSync(w.dir)).toEqual([]);
  });
});
