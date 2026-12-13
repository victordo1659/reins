// W39 T7c, the owner's additions: the real bridge against a scripted ChannelHost and the fake Discord on 127.0.0.1.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Item } from '../src/palette.js';
import type { LogRow } from '../src/store.js';
import type { ChannelChat, ChannelHost } from '../src/mods/types.js';
import { makeDiscord } from '../src/mods/discord/bridge.js';
import { APP_ID, startFakeDiscord, type RestRequest } from './fake-discord.js';
import { cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 30_000 });

const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const CHANNEL = '300000000000000003';
const THREAD = '310000000000000003';
const USER = '400000000000000004';
const USER2 = '400000000000000005';
const STRANGER = '400000000000000009';
const CWD = 'E:\\proj';
const PRIVATE = { type: 0, guild_id: GUILD, permission_overwrites: [{ id: GUILD, type: 0, deny: '1024' }] };
const OFFLINE = 'Sent in Discord while Reins was offline:';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const s of stops.splice(0).reverse()) { try { await s(); } catch { /* already stopped */ } }
  await cleanup();
});

let n = 0;
const mid = () => '5' + String(++n).padStart(17, '0');
const said = (content: string, over: Record<string, unknown> = {}) =>
  ({ id: mid(), channel_id: THREAD, guild_id: GUILD, type: 0, content, author: { id: USER, username: 'ann' }, attachments: [], ...over });

type Setup = { bound?: boolean; binding?: Record<string, unknown>; before?: (fd: Awaited<ReturnType<typeof startFakeDiscord>>) => void };

async function setup(o: Setup = {}) {
  const dir = tmpDir();
  const folder = path.join(dir, 'discord');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ bot: BOT, guild: GUILD, users: [USER, USER2] }));
  const threads = o.bound ? { [THREAD]: { chat: 'c9', channel: CHANNEL, ...o.binding } } : {};
  fs.writeFileSync(path.join(folder, 'links.json'), JSON.stringify({ v: 1, channels: { [CHANNEL]: { cwd: CWD } }, threads }));

  const chats = new Map<string, ChannelChat>();
  const logs = new Map<string, LogRow[]>();
  const subs = new Set<(row: LogRow) => void>();
  const acts: Array<{ id: string; action: string; body: any }> = [];
  const items: Item[] = [];
  const chat = (id: string, over: Partial<ChannelChat> = {}) => {
    const c: ChannelChat = { id, cwd: CWD, title: '', status: 'idle', updatedAt: 0, provider: 'p', model: 'm', goal: '', spentUsd: 0, spentUnknown: false, ...chats.get(id), ...over };
    chats.set(id, c);
    return c;
  };
  const log = (id: string, type: string, data: Record<string, unknown>) => {
    const rows = logs.get(id) ?? [];
    logs.set(id, rows);
    const row: LogRow = { sessionId: id, seq: rows.length + 1, ts: 0, type, data };
    rows.push(row);
    for (const f of subs) f(row);
    return row.seq;
  };
  chat('c9', { title: 'Old name' });
  let made = 0;
  const host: ChannelHost = {
    dir, now: Date.now,
    key: (name) => (name === 'DISCORD_BOT_TOKEN' ? 'tok.token' : undefined),
    redact: (s) => s,
    autoApprove: () => false,
    chats: () => [...chats.values()],
    chat: (id) => chats.get(id),
    rows: (id, after = 0) => (logs.get(id) ?? []).filter((r) => r.seq > after),
    projects: () => [],
    open: (cwd, title) => { const id = `new${++made}`; chat(id, { cwd, title }); log(id, 'status', { status: 'idle' }); return { id }; },
    act: async (id, action, body) => {
      acts.push({ id, action, body });
      return { ok: true, seqs: action === 'message' ? [log(id, 'message', { role: 'user', text: body.text })] : [] };
    },
    commands: () => [{ name: 'goal', line: 'Set the goal', category: 'Chat', arg: 'text' }],
    items: () => items,
    suggest: () => [], questions: () => [],
    putMedia: async () => ({ error: 'no' }),
    readMedia: async () => Buffer.alloc(0),
    note: () => {},
    onRow: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
  };

  const fd = await startFakeDiscord({ user: { id: BOT } });
  fd.channel(CHANNEL, PRIVATE);
  fd.channel(THREAD, { type: 11, guild_id: GUILD, parent_id: CHANNEL });
  o.before?.(fd);
  stops.push(() => fd.stop());
  const start = () => {
    const ch = makeDiscord(host, { gateway: fd.gatewayUrl, api: fd.apiUrl, cdn: `http://127.0.0.1:${fd.port}`, wait: async () => {}, rand: () => 0, debounceMs: 20, pollMs: 40 });
    stops.push(() => ch.stop());
    ch.start();
    return ch;
  };
  const ch = start();
  const puts = () => fd.requestsFor('PUT', /\/commands$/);
  await until(() => puts().length > 0, 8000);
  await fd.waitRequest((r: RestRequest) => r.method === 'GET' && r.path === `/channels/${CHANNEL}`);
  await sleep(100);
  const made_ = () => fd.requestsFor('POST', /\/threads$/);
  return {
    fd, ch, start, chats, chat, log, acts, items, puts, folder,
    threads: made_,
    texts: () => acts.filter((a) => a.action === 'message').map((a) => a.body.text as string),
    send: (content: string, over: Record<string, unknown> = {}) => { const m = said(content, over); fd.dispatch('MESSAGE_CREATE', m); return m; },
    links: () => JSON.parse(fs.readFileSync(path.join(folder, 'links.json'), 'utf8')) as { threads: Record<string, { chat: string; name?: string; last?: string }> },
    acted: (k: number) => until(() => acts.length >= k, 8000),
  };
}

describe('1. a mention starts a chat', () => {
  it('a linked channel needs the mention; a bound thread does not', async () => {
    const w = await setup({ bound: true });
    w.send('lunch at noon?', { channel_id: CHANNEL });
    w.send(`see <@${BOT}0>`, { channel_id: CHANNEL });
    await sleep(200);
    expect(w.threads()).toEqual([]);
    expect(w.acts).toEqual([]);
    const a = w.send(`<@${BOT}> fix the bug`, { channel_id: CHANNEL });
    await w.acted(1);
    const b = w.send(`please <@!${BOT}> add tests`, { channel_id: CHANNEL, mentions: [{ id: BOT }] });
    await w.acted(2);
    expect(w.threads().map((r) => [r.path, r.body.name])).toEqual([
      [`/channels/${CHANNEL}/messages/${a.id}/threads`, 'fix the bug'],
      [`/channels/${CHANNEL}/messages/${b.id}/threads`, 'please add tests'],
    ]);
    w.send('no mention here');
    await w.acted(3);
    expect(w.texts()).toEqual(['[ann] fix the bug', '[ann] please add tests', '[ann] no mention here']);
    await sleep(150);
    expect(w.threads()).toHaveLength(2); // a chat Discord made never gets a second thread
  });
});

describe('2. a chat made in the app gets a thread', () => {
  it('with what is already there, once; not a task session, another folder or an older chat', async () => {
    const w = await setup();
    w.chat('task', { task: true });
    w.chat('elsewhere', { cwd: 'E:\\other' });
    w.log('old', 'message', { role: 'user', text: 'before' }); // said before the bridge knew the chat
    await sleep(50);
    w.chat('old');
    for (const id of ['task', 'elsewhere', 'old']) w.log(id, 'message', { role: 'user', text: 'x' });
    await sleep(200);
    expect(w.threads()).toEqual([]);

    w.chat('a1');
    w.log('a1', 'message', { role: 'user', text: 'Tidy the docs\nand more' });
    w.log('a1', 'status', { status: 'running' });
    await until(() => Object.keys(w.links().threads).length === 1, 8000);
    const [thread, b] = Object.entries(w.links().threads)[0]!;
    expect(w.threads().map((r) => [r.path, r.body])).toEqual([[`/channels/${CHANNEL}/threads`, expect.objectContaining({ type: 11, name: 'Tidy the docs' })]]);
    expect(b.chat).toBe('a1');
    expect(w.fd.requestsFor('PUT', /thread-members/).map((r) => r.path)).toEqual([`/channels/${thread}/thread-members/@me`]);
    await w.fd.waitRequest((r) => r.path === `/channels/${thread}/messages` && String(r.body?.content).startsWith('App: Tidy the docs'));

    // a scheduled playbook logs no message: its run is the start
    w.chat('a2', { title: 'Scheduled: nightly' });
    w.log('a2', 'status', { status: 'running' });
    await until(() => w.threads().length === 2, 8000);
    expect(w.threads()[1]!.body.name).toBe('Scheduled: nightly');
    w.log('a1', 'message', { role: 'user', text: 'again' });
    await sleep(150);
    expect(w.threads()).toHaveLength(2);
  });
});

describe('3 and 7. names', () => {
  const update = (w: Awaited<ReturnType<typeof setup>>, name: string) =>
    w.fd.dispatch('THREAD_UPDATE', { id: THREAD, guild_id: GUILD, parent_id: CHANNEL, name, type: 11 });

  it('a thread renamed in Discord renames the chat; an update that keeps the name does not', async () => {
    const w = await setup({ bound: true, binding: { name: 'Thread one' } });
    update(w, 'Thread one'); // an archive: the chat's own title differs and stays
    await sleep(100);
    expect(w.acts).toEqual([]);
    update(w, 'Better name');
    await w.acted(1);
    expect(w.acts).toEqual([{ id: 'c9', action: 'settings', body: { title: 'Better name' } }]);
    w.chat('c9', { title: 'Same already' });
    update(w, 'Same already');
    await until(() => w.links().threads[THREAD]!.name === 'Same already', 8000);
    await sleep(100);
    expect(w.acts).toHaveLength(1);
  });

  it('a chat renamed in the app leaves its thread as it is', async () => {
    const w = await setup({ bound: true });
    w.chat('c9', { title: 'New title' });
    w.log('c9', 'settings', { title: 'New title' });
    await sleep(300);
    expect(w.fd.requestsFor('PATCH', /^\/channels\/\d+$/)).toEqual([]);
  });
});

describe('4. what was said while Reins was off', () => {
  it('goes to the chat as one message, from the last one handled, once', async () => {
    const last = mid();
    const m1 = said('first thing');
    const m2 = said('by the bot', { author: { id: BOT, bot: true } });
    const m3 = said('not listed', { author: { id: STRANGER } });
    const m4 = said(`<@${BOT}> second thing`, { author: { id: USER2, username: 'bob', global_name: 'Bobby' } });
    const w = await setup({
      bound: true, binding: { last },
      before: (fd) => {
        fd.route('GET', `/channels/${THREAD}/messages`, { body: [m4, m3, m2, m1] }); // Discord answers newest first
        fd.route('GET', `/guilds/${GUILD}/members/${USER}`, { body: { nick: 'Ann [ops]' } });
      },
    });
    await w.acted(1);
    expect(w.texts()).toEqual([`${OFFLINE}\n[Ann ops] first thing\n[Bobby] second thing`]);
    expect(w.fd.requestsFor('GET', /\/messages\?/).map((r) => r.path)).toEqual([`/channels/${THREAD}/messages?after=${last}&limit=50`]);
    expect(w.links().threads[THREAD]!.last).toBe(m4.id);

    await w.ch.stop();
    w.start();
    await until(() => w.fd.requestsFor('GET', /\/messages\?/).length === 2, 8000);
    await sleep(200);
    expect(w.fd.requestsFor('GET', /\/messages\?/)[1]!.path).toContain(`after=${m4.id}`);
    expect(w.acts).toHaveLength(1);
  });

  it('a message handled live moves the mark', async () => {
    const w = await setup({ bound: true });
    const m = w.send('hello');
    await w.acted(1);
    expect(w.links().threads[THREAD]!.last).toBe(m.id);
  });
});

describe('5. playbooks and skills are commands', () => {
  const skill = (name: string): Item => ({ name, line: `Does ${name}`, category: 'Skills', chip: 'skills' });
  const names = (r: RestRequest) => (r.body as Array<{ name: string }>).map((c) => c.name);

  it('after the registry, playbooks then skills by name; registered again when they change; each runs', async () => {
    const w = await setup({ bound: true });
    w.items.push(skill('zeta'), skill('My Skill'), { name: 'Ship It', line: '', category: 'Playbooks', call: { action: 'run' } }, { name: 'goal', line: '', category: 'Skills', chip: 'skills' });
    await until(() => w.puts().length === 2, 8000);
    expect(names(w.puts()[1]!)).toEqual(['project', 'resume', 'use', 'approval', 'goal', 'ship-it', 'my-skill', 'zeta']);
    await sleep(200);
    expect(w.puts()).toHaveLength(2); // the same list is not sent again

    const run = (name: string, text?: string) => w.fd.interaction(2, {
      guild_id: GUILD, channel_id: THREAD, channel: { id: THREAD, parent_id: CHANNEL }, member: { user: { id: USER } },
      data: { name, options: text ? [{ name: 'text', type: 3, value: text }] : [] },
    });
    run('my-skill', 'do it');
    await w.acted(1);
    run('ship-it');
    await w.acted(2);
    expect(w.texts()).toEqual(['/My Skill do it', '/Ship It']);
    expect(w.fd.requestsFor('PUT', /\/commands$/)[0]!.path).toBe(`/applications/${APP_ID}/guilds/${GUILD}/commands`);

    for (let i = 0; i < 120; i++) w.items.push(skill(`s${String(i).padStart(3, '0')}`));
    await until(() => w.puts().length === 3, 8000);
    expect(names(w.puts()[2]!)).toHaveLength(100);
  });
});

describe('6. who said it', () => {
  it('nickname, then global name, then username, cleaned and cut; a command is left as typed', async () => {
    const w = await setup({ bound: true });
    w.send('a', { member: { nick: 'Ni[ck]\nname' }, author: { id: USER, username: 'ann', global_name: 'Ann G' } });
    w.send('b', { author: { id: USER2, username: 'bob', global_name: 'Bob G' } });
    w.send('c', { author: { id: USER2, username: 'x'.repeat(50) } });
    w.send('/goal ship it');
    w.send('/etc/hosts is wrong', { author: { id: USER2, username: 'bob' } });
    await w.acted(5);
    expect(w.texts()).toEqual(['[Nickname] a', '[Bob G] b', `[${'x'.repeat(40)}] c`, '/goal ship it', '[bob] /etc/hosts is wrong']);
  });
});
