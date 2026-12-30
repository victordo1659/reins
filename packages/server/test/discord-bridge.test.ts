// W39 T7a: the Discord bridge against a scripted ChannelHost and the fake Discord on 127.0.0.1. No network, no real token.
// interactions.ts is replaced by spies: it has its own tests.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Channel, ChannelChat, ChannelHost } from '../src/mods/types.js';
import { makeDiscord, type DiscordOverrides } from '../src/mods/discord/bridge.js';
import type { InteractionCtx } from '../src/mods/discord/interactions.js';
import { startFakeDiscord } from './fake-discord.js';
import { cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

const spies = vi.hoisted(() => ({ handle: [] as Array<{ ctx: unknown; d: any }>, registers: [] as unknown[] }));
vi.mock('../src/mods/discord/interactions.js', () => ({
  handleInteraction: async (ctx: unknown, d: unknown) => { spies.handle.push({ ctx, d }); },
  registerCommands: async (ctx: unknown) => { spies.registers.push(ctx); },
}));

vi.setConfig({ testTimeout: 30_000 });

const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const CHANNEL = '300000000000000003';
const THREAD = '310000000000000003';
const USER = '400000000000000004';
const OTHER = '400000000000000005';
const ROLE = '600000000000000006';
const TOKEN = 'tok.BOTTOKEN0123456789abcdefXYZ';
const CWD = 'E:\\proj';
/** A message in the linked channel that mentions the bot. */
const AT = { channel_id: CHANNEL, mentions: [{ id: BOT }] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PRIVATE = { type: 0, guild_id: GUILD, permission_overwrites: [{ id: GUILD, type: 0, deny: '1024' }, { id: ROLE, type: 0, allow: '1024' }, { id: USER, type: 1, allow: '1024' }] };
const PUBLIC = { type: 0, guild_id: GUILD, permission_overwrites: [] };
const NEWS = { ...PRIVATE, type: 5 }; // an announcement channel: not a text channel
const W = {
  notice: 'Messages sent while Reins was disconnected may not have run. Resend as needed.',
  gone: 'This chat is no longer in Reins. Start a new thread for a new chat.',
  refused: "Discord refused posts to this chat's thread. Fix the bot's access; Reins checks again on its next connect.",
  notText: 'A linked channel is no longer a text channel. Reins stopped posting there.',
};

let n = 0;
/** Message ids that rise with every call (18 digits). */
const mid = () => '5' + String(++n).padStart(17, '0');

function scripted(dir: string, token: string | undefined) {
  const h = {
    opens: [] as Array<[string, string]>, acts: [] as Array<{ id: string; action: string; body: any }>, notes: [] as Array<[string, string]>,
    files: [] as Array<{ name: string; size: number }>, chats: new Set<string>(),
    openResult: undefined as { error: string } | undefined,
    actResult: undefined as { ok: false; status: number; error: string } | undefined,
    onAct: undefined as (() => void) | undefined,
  };
  const host: ChannelHost = {
    setting: () => undefined,
    dir, now: Date.now,
    key: (name) => (name === 'DISCORD_BOT_TOKEN' ? token : undefined),
    redact: (s) => (token ? s.split(token).join('[hidden]') : s),
    autoApprove: () => false,
    chats: () => [],
    chat: (id) => (h.chats.has(id) ? { id, cwd: CWD, title: 't', status: 'idle', updatedAt: 0, provider: 'p', model: 'm', goal: '', spentUsd: 0, spentUnknown: false } satisfies ChannelChat : undefined),
    rows: () => [],
    projects: () => [],
    open: (cwd, title) => {
      h.opens.push([cwd, title]);
      if (h.openResult) return h.openResult;
      const id = `c${h.opens.length}`;
      h.chats.add(id);
      return { id };
    },
    act: async (id, action, body) => {
      h.acts.push({ id, action, body });
      h.onAct?.();
      return h.actResult ?? { ok: true, seqs: [h.acts.length] };
    },
    commands: () => [], items: () => [], suggest: () => [], questions: () => [],
    putMedia: async (bytes, name) => {
      let size = 0;
      for await (const c of bytes) size += (c as Buffer).length;
      h.files.push({ name, size });
      return { sha: `sha${h.files.length}`, name, size, mime: 'application/octet-stream' };
    },
    readMedia: async () => Buffer.alloc(0),
    fileMedia: async () => ({ error: 'none' }),
    note: (id, text) => { h.notes.push([id, text]); },
    onRow: () => () => {},
  };
  return { host, h };
}

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const s of stops.splice(0).reverse()) { try { await s(); } catch { /* already stopped */ } }
  spies.handle.length = 0; spies.registers.length = 0;
  await cleanup();
});

type Setup = {
  config?: unknown | false;
  token?: false;
  links?: unknown | false;
  channel?: Parameters<Awaited<ReturnType<typeof startFakeDiscord>>['channel']>[1];
  user?: string;
  over?: DiscordOverrides;
};
const CONFIG = { bot: BOT, guild: GUILD, users: [USER] };
const LINKED = { v: 1, channels: { [CHANNEL]: { cwd: CWD } }, threads: {} };
const bound = (chat = 'c9') => ({ v: 1, channels: { [CHANNEL]: { cwd: CWD } }, threads: { [THREAD]: { chat, channel: CHANNEL } } });

async function setup(o: Setup = {}) {
  const dir = tmpDir();
  const folder = path.join(dir, 'discord');
  fs.mkdirSync(folder, { recursive: true });
  if (o.config !== false) fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify(o.config ?? CONFIG));
  if (o.links !== false) fs.writeFileSync(path.join(folder, 'links.json'), JSON.stringify(o.links ?? LINKED));
  const { host, h } = scripted(dir, o.token === false ? undefined : TOKEN);
  const fd = await startFakeDiscord({ user: { id: o.user ?? BOT } });
  fd.channel(CHANNEL, o.channel ?? PRIVATE);
  fd.channel(THREAD, { type: 11, guild_id: GUILD, parent_id: CHANNEL });
  stops.push(() => fd.stop());
  const ch: Channel = makeDiscord(host, { debounceMs: 10, gateway: fd.gatewayUrl, api: fd.apiUrl, cdn: `http://127.0.0.1:${fd.port}`, wait: async () => {}, rand: () => 0, ...o.over });
  stops.push(() => ch.stop());
  const read = (f: string) => { try { return JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')); } catch { return undefined; } };
  const t = {
    dir, folder, h, host, fd, ch,
    status: () => read('status.json') as { state: string; why: string } | undefined,
    state: () => read('state.json') as { v: number; done: string[] } | undefined,
    links: () => read('links.json') as { channels: Record<string, unknown>; threads: Record<string, { chat: string; gone?: true }> },
    posts: (to?: string) => fd.requestsFor('POST', /\/messages$/).filter((r) => !to || r.path === `/channels/${to}/messages`).map((r) => r.body.content as string).filter((c) => !c.startsWith('Model: ')), // model lines are outbound's own tests
    texts: () => h.acts.map((a) => a.body.text as string),
    send: (content: string, over: Record<string, unknown> = {}) => {
      const m = { id: mid(), channel_id: THREAD, guild_id: GUILD, type: 0, content, author: { id: USER, username: 'ann' }, attachments: [], ...over };
      fd.dispatch('MESSAGE_CREATE', m);
      return m;
    },
    thread: (id: string, name: string, parent = CHANNEL) => {
      fd.channel(id, { type: 11, guild_id: GUILD, parent_id: parent });
      fd.dispatch('THREAD_CREATE', { id, name, type: 11, guild_id: GUILD, parent_id: parent });
    },
    acts: (k: number) => until(() => h.acts.length >= k, 8000),
    waitPost: (text: string) => until(() => t.posts().includes(text), 8000),
    waitStatus: (why: string) => until(() => t.status()?.why === why, 8000),
    /** After ignored events: an allowed message that must be the only new one to reach a chat. */
    sentinel: async () => { const k = h.acts.length; t.send('SENT'); await t.acts(k + 1); await sleep(50); expect(t.texts().slice(k)).toEqual(['[ann] SENT']); },
    /** READY seen and the linked channel checked. */
    live: async () => {
      await until(() => spies.registers.length > 0, 8000);
      await fd.waitRequest((r) => r.method === 'GET' && r.path === `/channels/${CHANNEL}`);
      await sleep(30);
    },
  };
  ch.start();
  return t;
}
const live = async (o: Setup = {}) => { const w = await setup(o); await w.live(); return w; };

describe('start (D2, D3, D11)', () => {
  it('is inert without config and key; one of the two gives only a status', async () => {
    const a = await setup({ config: false, token: false, links: false });
    const b = await setup({ config: false, links: false });
    const c = await setup({ token: false, links: false });
    await sleep(150);
    expect(fs.readdirSync(a.folder)).toEqual([]);
    expect(b.status()?.state).toBe('needs-config');
    expect(c.status()?.state).toBe('needs-token');
    for (const w of [a, b, c]) { expect(w.fd.connections).toBe(0); expect(w.fd.requests).toEqual([]); }
  });

  it('a token that is not the configured bot stops with no REST call', async () => {
    const w = await setup({ user: OTHER });
    await w.waitStatus('This token is not the bot named in config.json.');
    await sleep(100);
    expect(w.fd.requests).toEqual([]);
    expect(spies.registers).toEqual([]);
  });

  it('a W36 config with thread and cwd gives the status line and posts nothing', async () => {
    const w = await setup({ config: { ...CONFIG, thread: THREAD, cwd: CWD }, links: false });
    await w.waitStatus('Link a channel with /project.');
    await sleep(100);
    expect(w.fd.requestsFor('POST', /./)).toEqual([]);
  });

  it('a damaged links.json stops with the words', async () => {
    const w = await setup({ links: { v: 2 } });
    expect(w.status()).toMatchObject({ state: 'stopped', why: 'links.json is damaged. Fix or remove it, then restart.' });
    expect(w.fd.connections).toBe(0);
  });

  it('registers at READY and again on changed()', async () => {
    const w = await live();
    expect(spies.registers).toHaveLength(1);
    const ctx = spies.registers[0] as InteractionCtx;
    expect(ctx.appId()).toBe('900000000000000001');
    w.ch.changed!();
    w.ch.changed!(); // debounced
    await until(() => spies.registers.length === 2, 8000);
    await sleep(50);
    expect(spies.registers).toHaveLength(2);
  });
});

describe('threads are chats (D4, D6)', () => {
  it('a new thread opens one chat named after it; two messages at once run in order in it', async () => {
    const w = await live();
    w.thread('320000000000000001', 'Fix the bug');
    w.send('one', { channel_id: '320000000000000001', attachments: [w.fd.attachment('slow.txt', Buffer.from('x'))] }); // the download must not let 'two' pass
    w.send('two', { channel_id: '320000000000000001' });
    await w.acts(2);
    w.send('three', { channel_id: '320000000000000001' });
    await w.acts(3);
    expect(w.h.opens).toEqual([[CWD, 'Fix the bug']]);
    expect(w.h.acts.map((a) => [a.id, a.action, a.body.text])).toEqual([['c1', 'message', '[ann] one'], ['c1', 'message', '[ann] two'], ['c1', 'message', '[ann] three']]);
    expect(w.links().threads['320000000000000001']!.chat).toBe('c1');
  });

  it('a message in the linked channel makes a thread from it and runs there', async () => {
    const w = await live();
    const m = w.send(`<@${BOT}> Look at this\nplease`, AT);
    await w.acts(1);
    const made = w.fd.requestsFor('POST', /\/threads$/);
    expect(made.map((r) => [r.path, r.body.name])).toEqual([[`/channels/${CHANNEL}/messages/${m.id}/threads`, 'Look at this']]);
    expect(w.h.opens).toEqual([[CWD, 'Look at this']]);
    expect(w.links().threads[m.id]!.chat).toBe('c1');
    expect(w.fd.requestsFor('PUT', /thread-members/).map((r) => r.path)).toContain(`/channels/${m.id}/thread-members/@me`);
  });

  it('accepts both bot user and bot integration role mentions in a linked channel', async () => {
    const w = await live();
    const otherRole = '600000000000000007';
    w.fd.dispatch('GUILD_CREATE', { id: GUILD, roles: [
      { id: ROLE, name: 'Bot role', managed: true, tags: { bot_id: BOT } },
      { id: otherRole, name: 'Other integration', managed: true, tags: { bot_id: OTHER } },
    ] });
    w.send(`<@&${otherRole}> ignore this`, { channel_id: CHANNEL, mention_roles: [otherRole] });
    w.send(`<@${BOT}> user mention`, AT);
    await w.acts(1);
    w.send(`hello <@&${ROLE}> role mention`, { channel_id: CHANNEL, mention_roles: [ROLE] });
    await w.acts(2);
    expect(w.texts()).toEqual(['[ann] user mention', '[ann] hello role mention']);
    expect(w.h.opens).toEqual([[CWD, 'user mention'], [CWD, 'hello role mention']]);
  });

  it('an unlinked channel, a DM, another guild, another user, a bot: nothing', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    w.fd.channel('330000000000000001', PRIVATE);
    w.send('unlinked', { channel_id: '330000000000000001' });
    w.send('dm', { guild_id: undefined });
    w.send('other guild', { guild_id: '200000000000000099' });
    w.send('other user', { author: { id: OTHER } });
    w.send('a bot', { author: { id: USER, bot: true } });
    w.send('a pin', { type: 6 });
    await w.sentinel();
    expect(w.h.opens).toEqual([]);
    expect(w.posts()).toEqual([]);
    expect(w.fd.requestsFor('POST', /\/threads$/)).toEqual([]);
  });

  it('a message id runs once, in any order, and is written before act', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    const late = mid();
    const early = mid();
    let written: boolean | undefined;
    w.h.onAct = () => { written ??= !!w.state()?.done.includes(early); };
    w.send('b', { id: early });
    w.send('a', { id: late });
    w.send('b again', { id: early });
    w.send('a again', { id: late });
    await w.acts(2);
    await w.sentinel();
    expect(w.texts()).toEqual(['[ann] b', '[ann] a', '[ann] SENT']);
    expect(written).toBe(true);
  });

  it('a message Reins fails to take is said in the thread', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    w.h.onAct = () => { throw new Error('boom'); };
    w.send('x');
    await w.waitPost('Reins could not take this message. Send it again.');
  });

  it('a gone chat is said once; a refused open and a refused message give the words', async () => {
    const w = await live({ links: bound() });
    w.send('x');
    w.send('y');
    await w.waitPost(W.gone);
    await sleep(100);
    expect(w.posts()).toEqual([W.gone]);
    expect(w.links().threads[THREAD]!.gone).toBe(true);
    w.h.openResult = { error: 'No such folder.' };
    w.thread('320000000000000002', 'x');
    w.send('z', { channel_id: '320000000000000002' });
    await w.waitPost('Reins could not start a chat in that folder: No such folder.');
    w.h.openResult = undefined;
    w.h.actResult = { ok: false, status: 409, error: 'Words from the server.' };
    w.send('again', { channel_id: '320000000000000002' });
    await w.waitPost('Words from the server.');
  });

  it('a links.json that cannot be written costs no message: the bridge goes on, says so, and writes it once it can', async () => {
    const w = await live();
    const file = path.join(w.folder, 'links.json');
    fs.rmSync(file);
    fs.mkdirSync(file); // a real failure of the rename, on every system
    w.thread('320000000000000003', 'x');
    w.send('hello', { channel_id: '320000000000000003' });
    w.send('and more', { channel_id: '320000000000000003' });
    await w.acts(2);
    expect(w.texts()).toEqual(['[ann] hello', '[ann] and more']);
    expect(w.h.opens).toHaveLength(1); // the second message found the thread's chat
    await until(() => w.ch.status!()!.tone === 'warn', 10_000);
    expect(w.ch.status!()!.text).toBe('Cannot save discord/links.json. The bot goes on and tries again.');
    fs.rmdirSync(file);
    await until(() => w.links()?.threads['320000000000000003']?.chat === 'c1', 10_000);
    await until(() => w.ch.status!()!.tone === 'ok', 8000);
    expect(w.ch.status!()).toEqual({ text: 'Connected to Discord.', tone: 'ok' });
    expect(fs.readdirSync(w.folder).filter((f) => f.endsWith('.new'))).toEqual([]);
  });

  it.each(['EPERM', 'EACCES', 'EBUSY'])('both files locked for a moment (%s): the message is taken, and both are written a moment later', async (code) => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    const real = fs.renameSync;
    let locked = true;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (locked && /(links|state)\.json$/.test(String(to))) throw Object.assign(new Error(`${code}: locked`), { code });
      return real(from, to);
    });
    try {
      const a = w.send('one');
      await w.acts(1);
      const b = w.send('two');
      await w.acts(2);
      locked = false;
      await until(() => !!w.state()?.done.includes(b.id) && (w.links().threads[THREAD] as { last?: string }).last === b.id, 8000);
      expect(w.state()!.done).toContain(a.id);
      expect(w.texts()).toEqual(['[ann] one', '[ann] two']);
      expect(w.status()?.state).toBe('ready');
    } finally { spy.mockRestore(); }
  });

  it('a bot that Discord refuses says why it stopped, and one not set up says nothing', async () => {
    const w = await live();
    expect(w.ch.status!()).toEqual({ text: 'Connected to Discord.', tone: 'ok' });
    w.fd.close(4004, 'Authentication failed.');
    await until(() => w.ch.status!()!.tone === 'warn', 8000);
    expect(w.ch.status!()!.text).toBe('Stopped: Discord refused the bot token.');
    const none = await setup({ config: false, token: false });
    expect(none.ch.status!()).toBeUndefined();
  });
});

describe('the channel check and channel events (D3, D4, D13)', () => {
  it('messages wait for the check and interactions do not', async () => {
    const w = await setup({ channel: { ...PRIVATE, delayMs: 600 }, links: bound() });
    w.h.chats.add('c9');
    await until(() => spies.registers.length > 0, 8000);
    w.send('held one');
    w.send('held two');
    w.fd.interaction(3, { guild_id: GUILD, channel_id: THREAD });
    await until(() => spies.handle.length === 1, 400);
    expect(w.h.acts).toEqual([]);
    await w.acts(2);
    expect(w.texts()).toEqual(['[ann] held one', '[ann] held two']);
  });

  it('a channel that is not a text channel drops the held messages, posts nothing and says so', async () => {
    const w = await setup({ channel: { ...NEWS, delayMs: 300 }, links: bound() });
    w.h.chats.add('c9');
    await until(() => spies.registers.length > 0, 8000);
    w.send('held');
    await w.waitStatus(W.notText);
    w.send('after');
    await sleep(500);
    expect(w.h.acts).toEqual([]);
    expect(w.fd.requestsFor('POST', /./)).toEqual([]);
    const ctx = spies.registers[0] as InteractionCtx;
    expect(ctx.linkedCwd(CHANNEL)).toBeUndefined();
    expect(ctx.boundChat(THREAD)).toBeUndefined();
    expect((await ctx.sender.post(THREAD, { content: 'no' }))).toMatchObject({ status: 0 });
  });

  it('keeps at most 20 waiting messages per channel', async () => {
    const w = await setup({ channel: { ...PRIVATE, delayMs: 500 }, links: bound() });
    w.h.chats.add('c9');
    await until(() => spies.registers.length > 0, 8000);
    for (let i = 0; i < 25; i++) w.send(`m${i}`);
    await w.acts(20);
    await sleep(200);
    expect(w.h.acts).toHaveLength(20);
  });

  it('checkChannel names who can see the channel, private or public', async () => {
    const w = await live();
    w.fd.dispatch('GUILD_CREATE', { id: GUILD, roles: [{ id: ROLE, name: 'Owners' }], threads: [] });
    await sleep(50);
    const ctx = spies.registers[0] as InteractionCtx;
    expect(await ctx.checkChannel(CHANNEL)).toEqual({ ok: true, who: 'Owners, 1 member and server admins' });
    w.fd.channel(CHANNEL, PUBLIC);
    expect(await ctx.checkChannel(CHANNEL)).toEqual({ ok: true, who: 'everyone in the server' });
  });

  it('CHANNEL_UPDATE that makes the channel public leaves it open', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    w.fd.channel(CHANNEL, PUBLIC);
    w.fd.dispatch('CHANNEL_UPDATE', { id: CHANNEL, ...PUBLIC });
    w.send('now public');
    await w.acts(1);
    expect(w.texts()).toEqual(['[ann] now public']);
  });

  it('CHANNEL_UPDATE to another channel type blocks the channel; putting it back opens it', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    w.fd.channel(CHANNEL, NEWS);
    w.fd.dispatch('CHANNEL_UPDATE', { id: CHANNEL, ...NEWS });
    w.send('now news');
    await w.waitStatus(W.notText);
    await sleep(150);
    expect(w.h.acts).toEqual([]);
    expect(w.fd.requestsFor('POST', /./)).toEqual([]);
    w.fd.channel(CHANNEL, PRIVATE);
    w.fd.dispatch('CHANNEL_UPDATE', { id: CHANNEL, ...PRIVATE });
    await w.waitStatus('Connected to Discord.');
    await w.sentinel();
  });

  it('THREAD_DELETE unbinds, THREAD_CREATE in a linked channel joins, CHANNEL_DELETE unlinks', async () => {
    const w = await live({ links: bound() });
    w.thread('320000000000000004', 'new');
    w.thread('320000000000000005', 'elsewhere', '330000000000000009');
    await w.fd.waitRequest((r) => r.method === 'PUT');
    w.fd.dispatch('THREAD_DELETE', { id: THREAD, guild_id: GUILD, parent_id: CHANNEL });
    await until(() => !w.links().threads[THREAD], 8000);
    expect(w.fd.requestsFor('PUT', /./).map((r) => r.path)).toEqual(['/channels/320000000000000004/thread-members/@me']);
    w.fd.dispatch('CHANNEL_DELETE', { id: CHANNEL, guild_id: GUILD });
    await until(() => !w.links().channels[CHANNEL], 8000);
  });

  it('50001 blocks that thread only, with one note; 10003 unbinds it', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    w.fd.route('POST', `/channels/${THREAD}/messages`, { status: 403, code: 50001 });
    w.h.actResult = { ok: false, status: 409, error: 'busy' };
    w.send('first');                       // the refusal's words meet the 403
    await until(() => w.h.notes.length === 1, 8000);
    expect(w.h.notes).toEqual([['c9', W.refused]]);
    w.send('second');
    await sleep(150);
    expect(w.texts()).toEqual(['[ann] first']);
    w.h.actResult = undefined;
    w.thread('320000000000000006', 'other');
    w.send('other thread', { channel_id: '320000000000000006' });
    await w.acts(2);

    const u = await live({ links: bound() });
    u.h.chats.add('c9');
    u.fd.route('POST', `/channels/${THREAD}/messages`, { status: 404, code: 10003 });
    u.h.actResult = { ok: false, status: 409, error: 'busy' };
    u.send('first');
    await until(() => !u.links().threads[THREAD], 8000);
  });
});

describe('attachments (D6 rule 9)', () => {
  const start = async () => { const w = await live({ links: bound() }); w.h.chats.add('c9'); return w; };

  it('two files reach putMedia and the message names both', async () => {
    const w = await start();
    w.send('', { attachments: [w.fd.attachment('a.png', Buffer.from('aaa')), w.fd.attachment('b.txt', Buffer.from('bbbb'))] });
    await w.acts(1);
    expect(w.h.files).toEqual([{ name: 'a.png', size: 3 }, { name: 'b.txt', size: 4 }]);
    expect(w.h.acts[0]!.body).toEqual({ text: '[ann]', media: [{ sha: 'sha1', name: 'a.png' }, { sha: 'sha2', name: 'b.txt' }] });
  });

  it('another host is refused, and the message is not sent', async () => {
    const w = await start();
    const a = w.fd.attachment('a.png', Buffer.from('aaa'));
    w.send('see', { attachments: [{ ...a, url: `http://localhost:${w.fd.port}${a.path}` }] });
    await w.waitPost('Reins could not take the file a.png: it is not a Discord file.');
    expect(w.fd.requestsFor('GET', /^\/cdn\//)).toEqual([]);
    expect(w.h.acts).toEqual([]);
  });

  it('without the test override only https on the two CDN hosts is fetched', async () => {
    const asked: string[] = [];
    const w = await live({ links: bound(), over: { cdn: undefined, fetch: (u, i) => { asked.push(String(u)); return String(u).startsWith('https://') ? Promise.resolve(new Response('ok')) : fetch(u, i); } } });
    w.h.chats.add('c9');
    for (const url of ['http://cdn.discordapp.com/x', 'https://evil.example/x', 'https://cdn.discordapp.com:8443/x', 'https://u@cdn.discordapp.com/x']) w.send('no', { attachments: [{ filename: 'n', url }] });
    w.send('yes', { attachments: [{ filename: 'y', url: 'https://media.discordapp.net/x' }] });
    await w.acts(1);
    expect(w.texts()).toEqual(['[ann] yes']);
    expect(asked.filter((u) => u.includes('discordapp.'))).toEqual(['https://media.discordapp.net/x']);
  });

  it('a redirect is refused', async () => {
    const w = await start();
    const a = w.fd.attachment('a.png', Buffer.from('aaa'));
    const b = w.fd.attachment('b.png', Buffer.from('bbb'));
    w.fd.route('GET', a.path, { status: 302, headers: { location: b.url } });
    w.send('see', { attachments: [a] });
    await w.waitPost('Reins could not take the file a.png: it could not be downloaded.');
    expect(w.fd.requestsFor('GET', /^\/cdn\//).map((r) => r.path)).toEqual([a.path]);
    expect(w.h.acts).toEqual([]);
  });

  it('over 25 MB stops while streaming; an 11th file is refused', async () => {
    const w = await start();
    const a = w.fd.attachment('big.bin', Buffer.alloc(25 * 1024 * 1024 + 1));
    w.send('see', { attachments: [{ ...a, size: 5 }] });
    await w.waitPost('Reins could not take the file big.bin: it is over 25 MB.');
    w.send('many', { attachments: Array.from({ length: 11 }, (_, i) => w.fd.attachment(`f${i}`, Buffer.from('x'))) });
    await w.waitPost('Reins could not take the file f10: only 10 files are taken.');
    expect(w.h.acts).toEqual([]);
  });
});

describe('restarts and the token', () => {
  it('the reconnect notice is posted only when Discord does not give what was missed', async () => {
    const a = await live({ links: bound() });
    a.h.chats.add('c9');
    a.send('one');
    await a.acts(1);
    expect(a.posts(THREAD)).toEqual([]);
    a.fd.route('GET', `/channels/${THREAD}/messages`, { status: 403, code: 50001 });
    a.fd.op9(false);
    await a.waitPost(W.notice);
    expect(a.posts(THREAD)).toEqual([W.notice]);
  });

  it('redacts a bridge post after cutting through a fixture value', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    const marker = 'fixture-fragment';
    const redact = w.host.redact;
    vi.spyOn(w.host, 'redact').mockImplementation((s) => redact(s).replace(/fixture-fragment\b/g, '[hidden]'));
    const prefix = 'x'.repeat(1900 - marker.length);
    w.h.actResult = { ok: false, status: 400, error: `${prefix}${marker}Suffix` };
    w.send('trigger bridge post');
    const post = await w.fd.waitRequest((r) => r.method === 'POST' && r.path === `/channels/${THREAD}/messages` && r.body.content?.startsWith(prefix));
    expect(post.body.content.slice(prefix.length)).toBe('[hidden]');
  });

  it('the token is in no file, REST body or status; words are redacted', async () => {
    const w = await live({ links: bound() });
    w.h.chats.add('c9');
    w.h.actResult = { ok: false, status: 400, error: `bad ${TOKEN}` };
    w.send(`<@${BOT}> my token is ${TOKEN}`, AT);
    await w.waitPost('bad [hidden]');
    for (const f of fs.readdirSync(w.folder)) expect(fs.readFileSync(path.join(w.folder, f), 'utf8')).not.toContain(TOKEN);
    for (const r of w.fd.requests) expect(r.raw + r.path).not.toContain(TOKEN);
  });
});
