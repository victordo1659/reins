import fs from 'node:fs';
import path from 'node:path';
import type { OpenOptions } from '@reins/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import activate from '../src/mods/discord/index.js';
import { makeDiscord } from '../src/mods/discord/bridge.js';
import { loadMods } from '../src/mods/loader.js';
import type { ChannelFactory, ChannelHost, ModApi, RegisteredTool, ToolDef, ToolRunCtx } from '../src/mods/types.js';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { startFakeDiscord } from './fake-discord.js';
import { cleanup, tmpDir } from './http-helpers.js';

const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const CHANNEL = '300000000000000003';
const THREAD = '310000000000000003';
const OTHER = '320000000000000003';
const USER = '400000000000000004';
const MESSAGE = '500000000000000005';
const TIMESTAMP = '2026-12-13T10:00:00.000Z';
const UNLINKED = 'That channel is not linked to Reins.';
const OFFLINE = 'Discord is not connected.';
const messages = (channel: string) => `/channels/${channel}/messages`;
const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await cleanup();
});

async function setup(bound = false) {
  const home = tmpDir();
  const cwd = tmpDir();
  const folder = path.join(home, 'discord');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ bot: BOT, guild: GUILD, users: [USER] }));
  const threads = bound ? { [THREAD]: { chat: 'chat', channel: CHANNEL, name: 'A thread' } } : {};
  fs.writeFileSync(path.join(folder, 'links.json'), JSON.stringify({ v: 1, channels: { [CHANNEL]: { cwd } }, threads }));
  const fd = await startFakeDiscord({ user: { id: BOT } });
  stops.push(() => fd.stop());
  const parent = { type: 0, guild_id: GUILD, permission_overwrites: [{ id: GUILD, type: 0, deny: '1024' }] };
  fd.channel(CHANNEL, parent);
  fd.route('GET', `/channels/${CHANNEL}`, { body: { ...parent, name: 'Project room' } });
  fd.route('GET', `/channels/${CHANNEL}/threads/archived/public`, { body: { threads: [] } });
  fd.channel(THREAD, { type: 11, guild_id: GUILD, parent_id: CHANNEL });
  const redact = (s: string) => s.replaceAll('private-value', '[redacted]');
  const chat = { id: 'chat', title: 'A chat private-value', cwd, provider: 'p', model: 'm', status: 'idle', goal: '', spentUsd: 0 };
  const notes: string[] = [];
  const host = {
    dir: home, now: Date.now, key: () => 'fake', redact, autoApprove: () => false,
    chats: () => [chat], chat: () => chat, rows: () => [], commands: () => [], items: () => [], questions: () => [],
    onRow: () => () => {}, note: (_id: string, words: string) => { notes.push(words); },
  } as unknown as ChannelHost;
  const defs = new Map<string, ToolDef>();
  let factory!: ChannelFactory;
  activate({
    registerDelivery: () => () => undefined,
    registerTool: (t: ToolDef) => { defs.set(t.spec.name, t); },
    registerChannel: (f: ChannelFactory) => { factory = f; },
  } as unknown as ModApi, (h) => makeDiscord(h, { gateway: fd.gatewayUrl, api: fd.apiUrl }));
  const bridge = factory(host);
  stops.push(() => bridge.stop());
  const call = async (name: string, input: Record<string, unknown> = {}, settings: Partial<ToolRunCtx> = {}) => {
    const def = defs.get(`discord_${name}`);
    expect(def, `discord_${name} is registered`).toBeDefined();
    return await def!.run(input, { home, cwd, redact, has: (s: string) => s.includes('private-value'), signal: new AbortController().signal, ...settings } as ToolRunCtx) as string;
  };
  const connect = async () => {
    bridge.start();
    await fd.waitFrame(2);
    await vi.waitFor(async () => { expect(await call('channels')).toContain('Project room'); }, { timeout: 8000 });
  };
  return { fd, call, connect, bridge, defs, cwd, home, notes };
}

describe('Discord agent tools', () => {
  it('lets a channel mod load declared tools and refuses undeclared tools', async () => {
    const home = tmpDir();
    const bundledDir = path.join(home, 'bundled');
    const userDir = path.join(home, 'mods');
    for (const id of ['tool-channel', 'bad-channel']) {
      const folder = path.join(bundledDir, id);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'mod.json'), JSON.stringify({
        reins: 1, id, kind: 'channel', version: '1.0.0', label: id, main: 'index.js', order: 100,
        provides: { tools: [id === 'tool-channel' ? 'channel_tool' : 'other_tool'] },
      }));
      fs.writeFileSync(path.join(folder, 'index.js'), `export default (api) => {
        api.registerChannel(() => ({ start() {}, async stop() {} }));
        api.registerTool({ spec: { name: 'channel_tool', description: 'Test tool.', schema: { type: 'object' } }, run: async () => 'ok' });
      };`);
    }
    const mods = await loadMods({ home, bundledDir, userDir, disabled: new Set(), trusted: () => true, env: {} });
    expect(mods.mods.find((m) => m.id === 'tool-channel')?.problems).toEqual([]);
    expect(mods.registry.ids('tool-impl')).toEqual(['channel_tool']);
    expect(mods.registry.ids('channel-impl')).toEqual(['tool-channel']);
    expect(mods.mods.find((m) => m.id === 'bad-channel')?.problems.join(' ')).toContain('does not list the tool');
  });

  it('reads the newest messages, with a display name, timestamp, id and redacted text and filenames', async () => {
    const w = await setup();
    await w.connect();
    w.fd.route('GET', messages(THREAD), { body: [{ id: MESSAGE, timestamp: TIMESTAMP, content: 'a private-value', author: { id: USER, username: 'ann', global_name: 'Ann' }, attachments: [{ filename: 'private-value.txt' }] }] });
    w.fd.route('GET', `/guilds/${GUILD}/members/${USER}`, { body: { nick: 'Room Ann' } });
    expect(JSON.parse(await w.call('read', { channel_id: THREAD, limit: 2 }))).toEqual([
      { id: MESSAGE, author: 'Room Ann', time: TIMESTAMP, text: 'a [redacted]', attachments: ['[redacted].txt'] },
    ]);
    expect(w.fd.requests).toContainEqual(expect.objectContaining({ method: 'GET', path: `${messages(THREAD)}?limit=2` }));
  });

  it('sends redacted text in at most ten parts, with an optional file and no mentions', async () => {
    const w = await setup();
    await w.connect();
    fs.writeFileSync(path.join(w.cwd, 'private-value.txt'), 'example file');
    const text = '@everyone private-value ' + 'x'.repeat(21_000);
    expect(await w.call('send', { channel_id: CHANNEL, text, files: ['private-value.txt'] })).toMatch(/Sent 10/);
    const posts = w.fd.requests.filter((r) => r.method === 'POST' && r.path === messages(CHANNEL));
    expect(posts).toHaveLength(10);
    expect(posts[0].body.files).toEqual([{ name: '[redacted].txt', size: 12 }]);
    expect(posts[0].body.payload.content).toContain('@everyone [redacted]');
    for (const post of posts) {
      const body = post.body.payload ?? post.body;
      expect(body.content.length).toBeLessThanOrEqual(1900);
      expect(body.allowed_mentions).toEqual({ parse: [] });
      expect(post.raw).not.toContain('private-value');
    }
    expect(posts.at(-1)!.body.content).toContain('The rest is in the Reins app.');
  });

  it('creates an unbound public thread and posts its redacted first message', async () => {
    const w = await setup();
    await w.connect();
    const result = JSON.parse(await w.call('thread', { channel_id: CHANNEL, name: 'private-value room', text: '@here private-value' }));
    expect(result.id).toMatch(/^\d+$/);
    expect(w.fd.requests).toContainEqual(expect.objectContaining({ method: 'POST', path: `/channels/${CHANNEL}/threads`, body: expect.objectContaining({ name: '[redacted] room', type: 11 }) }));
    expect(w.fd.requests).toContainEqual(expect.objectContaining({ method: 'POST', path: messages(result.id), body: expect.objectContaining({ content: '@here [redacted]', allowed_mentions: { parse: [] } }) }));
    expect(JSON.parse(await w.call('channels'))[0].threads).toContainEqual({ id: result.id, name: '[redacted] room' });
    expect(await w.call('thread', { channel_id: THREAD, name: 'Nested', text: 'hello' })).toBe(UNLINKED);
  });

  it('uses the reaction route for one encoded Unicode emoji', async () => {
    const w = await setup();
    await w.connect();
    const emoji = '👩🏽‍💻';
    const route = `${messages(THREAD)}/${MESSAGE}/reactions/${encodeURIComponent(emoji)}/@me`;
    w.fd.route('PUT', route, { status: 204 });
    expect(await w.call('react', { channel_id: THREAD, message_id: MESSAGE, emoji })).toBe('Reaction added.');
    expect(w.fd.requests).toContainEqual(expect.objectContaining({ method: 'PUT', path: route }));
  });

  it('returns a reaction 403 without blocking later posts or writing a refusal note', async () => {
    const w = await setup(true);
    await w.connect();
    const emoji = '👍';
    const route = `${messages(CHANNEL)}/${MESSAGE}/reactions/${encodeURIComponent(emoji)}/@me`;
    w.fd.route('PUT', route, { status: 403, code: 50013, body: { message: 'Missing Permissions' } });
    expect(await w.call('react', { channel_id: CHANNEL, message_id: MESSAGE, emoji })).toBe('Missing Permissions');
    await w.call('send', { channel_id: CHANNEL, text: 'still posting' });
    expect.soft(w.notes).toEqual([]);
    expect(w.fd.requestsFor('POST', new RegExp(`^${messages(CHANNEL)}$`))).toContainEqual(expect.objectContaining({ body: expect.objectContaining({ content: 'still posting' }) }));
  });

  it('lists names, folders, and recent thread ids with their bound chat titles', async () => {
    const w = await setup(true);
    await w.connect();
    w.fd.route('GET', `/channels/${CHANNEL}/threads/archived/public`, { body: { threads: [
      { id: OTHER, parent_id: CHANNEL, name: 'Archived thread' },
      { id: MESSAGE, parent_id: OTHER, name: 'Outside the linked channel' },
    ] } });
    expect(JSON.parse(await w.call('channels'))).toEqual([{ id: CHANNEL, name: 'Project room', folder: w.cwd, threads: [
      { id: OTHER, name: 'Archived thread' },
      { id: THREAD, name: 'A thread', chat_title: 'A chat [redacted]' },
    ] }]);
  });

  it('declares read-only tools and uses the ordinary per-call approval settings for every write', async () => {
    const w = await setup();
    expect([...w.defs.values()].filter((t) => t.spec.readOnly).map((t) => t.spec.name).sort()).toEqual(['discord_channels', 'discord_read']);
    for (const name of ['discord_send', 'discord_thread', 'discord_react']) {
      expect(w.defs.get(name)).toMatchObject({ spec: { name } });
      expect(w.defs.get(name)?.askKey).toBeUndefined();
      expect(w.defs.get(name)?.quiet).toBeUndefined();
    }
  });

  it.each([false, true])('discovers and calls tools through Reins with auto-approve %s', async (auto) => {
    const w = await setup();
    await w.connect();
    const store = openStore(':memory:');
    const tools: RegisteredTool[] = [...w.defs.values()].map((def) => ({ ...def, mod: 'discord' }));
    const row = store.createSession({ id: 's1', cwd: w.cwd, engine: 'claude-sub' });
    const questions = () => store.readLog(row.id).filter((r) => r.type === 'question');
    const posts = () => w.fd.requestsFor('POST', /\/messages$/);
    if (auto) store.putSetting('autoApprove', true);
    const output: unknown[] = [];
    let options!: OpenOptions;
    const makeEngine: MakeEngine = (engine) => ({
      id: 'fake', probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        options = opts;
        const call = async (name: string, input: unknown) => {
          const approval = await engine.onApprove({ tool: name, input, agent: name });
          output.push(approval.behavior === 'allow' ? await opts.onAgentTool!(name, input) : 'Denied');
        };
        return {
          sessionId: 'e1', compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async () => {
            await call('reins_find', { query: 'discord' });
            await call('reins_call', { id: 'tool:discord_read', input: { channel_id: CHANNEL, limit: 1 } });
            await call('reins_call', { id: 'tool:discord_send', input: { channel_id: CHANNEL, text: 'hello' } });
            return { text: 'ok', events: [], cost: 0 };
          },
        };
      },
    });
    const deps: SessionDeps = {
      store, makeEngine, dir: w.home, env: () => ({}),
      agentTools: {
        repoOf: async (cwd) => cwd, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
        stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
        templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
        skills: () => [], mcpLabels: () => [], blocks: () => [], tools: () => tools,
      },
      toolWords: (_p, name) => ({ text: `Run ${name}`, more: 0 }),
    };
    const session = openSession(deps, row, true);
    expect(session.message('use Discord')).toEqual({ ok: true });
    if (!auto) {
      await vi.waitFor(() => { expect(questions()).toHaveLength(1); });
      expect(questions()[0].data).toMatchObject({ kind: 'tool', prompt: expect.stringContaining('discord_send') });
      expect(posts()).toHaveLength(0);
      session.answer((questions()[0].data as { id: string }).id, 'y');
    }
    await session.idle();
    expect(options.agentTools?.map((t) => t.name).filter((name) => name.startsWith('discord_'))).toEqual([]);
    const out = output.map((v) => typeof v === 'string' ? v : (v as { text?: string })?.text);
    expect(out).toEqual([expect.stringContaining('tool:discord_send'), '[]', 'Sent 1 message.']);
    expect(questions()).toHaveLength(auto ? 0 : 1);
    expect(posts()).toHaveLength(1);
  });

  it('refuses every tool until connected and after stop', async () => {
    const w = await setup();
    for (const [name, input] of Object.entries({ read: { channel_id: CHANNEL, limit: 1 }, send: { channel_id: CHANNEL, text: 'hi' }, thread: { channel_id: CHANNEL, name: 'test', text: 'hi' }, react: { channel_id: CHANNEL, message_id: MESSAGE, emoji: '👍' }, channels: {} })) {
      expect(await w.call(name, input)).toBe(OFFLINE);
    }
    await w.connect();
    await w.bridge.stop();
    expect(await w.call('channels')).toBe(OFFLINE);
  });

  it('refuses calls during gateway reconnect backoff', async () => {
    const w = await setup();
    await w.connect();
    w.fd.drop();
    await vi.waitFor(async () => { expect(await w.call('channels')).toBe(OFFLINE); }, { timeout: 600 });
  });

  it('refuses operations outside the linked tree and checks input before sending', async () => {
    const w = await setup();
    await w.connect();
    w.fd.channel(OTHER, { type: 11, parent_id: CHANNEL, guild_id: '600000000000000006' });
    for (const [name, input] of Object.entries({ read: { limit: 1 }, send: { text: 'hi' }, thread: { name: 'test', text: 'hi' }, react: { message_id: MESSAGE, emoji: '👍' } })) {
      expect(await w.call(name, { channel_id: OTHER, ...input })).toBe(UNLINKED);
    }
    for (const limit of [0, 51, 1.5, '1']) expect(await w.call('read', { channel_id: CHANNEL, limit })).toMatch(/limit/);
    for (const emoji of ['custom:123', '👍👍', '™text', 'a']) expect(await w.call('react', { channel_id: CHANNEL, message_id: MESSAGE, emoji })).toMatch(/emoji/);
    expect(await w.call('react', { channel_id: CHANNEL, message_id: '../123', emoji: '👍' })).toMatch(/message_id/);
    expect(await w.call('send', { channel_id: `${CHANNEL}/messages`, text: 'hi' })).toMatch(/channel_id/);
    expect(await w.call('send', { channel_id: CHANNEL, text: ' ' })).toMatch(/text/);
    expect(await w.call('thread', { channel_id: CHANNEL, name: 'x'.repeat(101), text: 'hi' })).toMatch(/name/);
    expect(await w.call('channels', { extra: 1 })).toMatch(/input/);
    expect(await w.call('send', { channel_id: CHANNEL, text: 'hi' }, { fenced: true })).toMatch(/tool approvals/);
    expect(w.fd.requests.some((r) => r.path.startsWith(messages(OTHER)) || r.method === 'POST')).toBe(false);
  });

  it('queues reads and writes behind the sender and rechecks the channel before sending', async () => {
    const w = await setup();
    await w.connect();
    w.fd.route('GET', messages(CHANNEL), { body: [], delayMs: 300 });
    const pendingRead = w.call('read', { channel_id: CHANNEL, limit: 1 });
    await w.fd.waitRequest((r) => r.path === `${messages(CHANNEL)}?limit=1`);
    const queued = w.call('send', { channel_id: CHANNEL, text: 'queued' });
    w.fd.route('GET', `/channels/${CHANNEL}`, { body: { type: 5, guild_id: GUILD, permission_overwrites: [] } });
    w.fd.dispatch('CHANNEL_UPDATE', { id: CHANNEL, type: 5, guild_id: GUILD, permission_overwrites: [] });
    await w.fd.waitRequest((r) => r.path === `/channels/${CHANNEL}` && w.fd.requestsFor('GET', new RegExp(`/channels/${CHANNEL}$`)).length >= 2);
    expect(await queued).toBe(UNLINKED);
    expect(await pendingRead).toBe(UNLINKED);
    expect(w.fd.requestsFor('POST', /\/messages$/)).toHaveLength(0);
  });

  it('refuses files outside the chat folder and files over 20 MiB before posting', async () => {
    const w = await setup();
    await w.connect();
    const outside = path.join(tmpDir(), 'example.txt');
    fs.writeFileSync(outside, 'example');
    const big = path.join(w.cwd, 'big.dat');
    fs.closeSync(fs.openSync(big, 'w'));
    fs.truncateSync(big, 20 * 1024 * 1024 + 1);
    expect(await w.call('send', { channel_id: CHANNEL, text: 'hi', files: [path.relative(w.cwd, outside)] })).toMatch(/chat folder/);
    expect(await w.call('send', { channel_id: CHANNEL, text: 'hi', files: ['big.dat'] })).toMatch(/20 MiB/);
    expect(w.fd.requests.some((r) => r.method === 'POST')).toBe(false);
  });
});
