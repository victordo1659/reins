// W39 T9: real Reins HTTP, SSE and runner, with Discord and the model provider on loopback.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { makeDiscord } from '../src/mods/discord/index.js';
import type { ChannelHost } from '../src/mods/types.js';
import { setKey } from '../src/secrets.js';
import { shellToolName } from '../src/loop/tools.js';
import { APP_ID, startFakeDiscord, type FakeDiscord, type RestRequest } from './fake-discord.js';
import { askedQuestion, bootLoop, cleanup, openQuestions, openStream, tmpDir } from './http-helpers.js';
import { FAKE_PROVIDER, until } from './helpers.js';

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods', 'discord-loopback');
const SHELL = shellToolName(process.platform);
const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const CHANNEL = '300000000000000003';
const THREAD = '300000000000000004';
const USER = '400000000000000004';
const OTHER = '400000000000000005';
const APP_ONLY = 'Answer this in the Reins app.';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const fakes: FakeDiscord[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  try { await cleanup(); } finally {
    for (const fd of fakes.splice(0)) await fd.stop();
    delete (globalThis as { __discordLoopback?: unknown }).__discordLoopback;
  }
});

let nextMessage = 0;
const msg = (content: string, channel_id = THREAD) => ({
  id: String(600000000000000000n + BigInt(++nextMessage)), channel_id, guild_id: GUILD,
  type: 0, content, author: { id: USER, global_name: 'Alice' }, attachments: [],
});

const shell = (command: string, background = false) => ({
  name: SHELL, input: { command, ...(background ? { background } : {}) },
});

type AppSession = { id: string; cwd: string; model?: string; title?: string };
type AppState = { sessions: AppSession[]; autoApprove: boolean };
type Bindings = Record<string, { chat: string; name?: string }>;

async function boot(turns: Parameters<typeof bootLoop>[0] = [], { legacy = false, efforts = false, tool = '' } = {}) {
  const fd = await startFakeDiscord({ user: { id: BOT } });
  fakes.push(fd);
  fd.channel(CHANNEL, { type: 0, guild_id: GUILD, permission_overwrites: [{ id: GUILD, type: 0, deny: '1024' }] });
  fd.channel(THREAD, { type: 11, guild_id: GUILD, parent_id: CHANNEL });

  let host: ChannelHost;
  let bridge: ReturnType<typeof makeDiscord>;
  (globalThis as { __discordLoopback?: unknown }).__discordLoopback = {
    makeDiscord: (h: ChannelHost, overrides: Parameters<typeof makeDiscord>[1]) => {
      host = h;
      bridge = makeDiscord(h, overrides);
      return bridge;
    },
    overrides: { gateway: fd.gatewayUrl, api: fd.apiUrl, cdn: `http://127.0.0.1:${fd.port}`, rand: () => 0 },
  };

  const dir = tmpDir();
  const data = path.join(dir, 'discord-loopback');
  const folder = path.join(dir, 'mods', 'discord-loopback');
  fs.cpSync(FIX, folder, { recursive: true });
  const own = path.join(dir, 'mods', 'toy-card');
  if (tool) { // `tool`: the code of a tool mod of the user's own, with the one tool toy_card
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, 'mod.json'), JSON.stringify({ reins: 1, id: 'toy-card', kind: 'tool', version: '1.0.0', label: 'Toy card', description: 'One tool for a test.', main: 'index.js', order: 100, provides: { tools: ['toy_card'] } }));
    fs.writeFileSync(path.join(own, 'index.js'), tool);
  }
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({
    'discord-loopback': hashFiles(readFolder(folder, 'discord-loopback')), ...(tool ? { 'toy-card': hashFiles(readFolder(own, 'toy-card')) } : {}),
  }));
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({
    bot: BOT, guild: GUILD, users: [USER], ...(legacy ? { thread: THREAD, cwd: dir } : {}),
  }));
  // An arbitrary fixture value. The fake accepts any credentials.
  setKey(dir, 'discord-loopback:DISCORD_BOT_TOKEN', 'loopback-fixture-value');

  if (efforts) {
    const temporary = path.join(dir, 'mods', 'test-reload');
    fs.mkdirSync(temporary, { recursive: true });
    fs.writeFileSync(path.join(temporary, 'mod.json'), JSON.stringify({
      reins: 1, id: 'test-reload', kind: 'command', version: '1', label: 'Test reload', commands: [],
    }));
  }

  const w = await bootLoop(turns, { dir, models: ['fake-model', 'm2'] });
  if (efforts) {
    const manifest = path.join(dir, 'mods', FAKE_PROVIDER, 'mod.json');
    fs.writeFileSync(manifest, JSON.stringify({
      ...JSON.parse(fs.readFileSync(manifest, 'utf8')), efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }],
    }));
    const removed = await fetch(`http://127.0.0.1:${w.srv.port}/api/mods/test-reload`, {
      method: 'DELETE', headers: { authorization: `Bearer ${w.srv.token}` },
    });
    expect(removed.status).toBe(200);
  }

  const status = () => {
    const file = path.join(data, 'status.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as { state: string; why: string } : undefined;
  };
  await until(() => status()?.state === 'ready');
  await fd.waitRequest((r) => r.method === 'PUT' && r.path === `/applications/${APP_ID}/guilds/${GUILD}/commands`);
  const bindings = () => {
    const file = path.join(data, 'links.json');
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as { threads: Bindings }).threads : {};
  };
  const state = async () => {
    const response = await w.api('GET', '/api/state');
    expect(response.status).toBe(200);
    return response.json as AppState;
  };

  const interact = (type: number, channel_id: string, data: object) =>
    fd.interaction(type, { channel_id, guild_id: GUILD, member: { user: { id: USER } }, data });
  const callback = (event: ReturnType<typeof interact>) =>
    fd.waitRequest((r) => r.path === `/interactions/${event.id}/${event.token}/callback`);
  const command = async (channel: string, name: string, option: string, value: string) => {
    const event = interact(2, channel, { name, options: [{ name: option, type: 3, value }] });
    expect((await callback(event)).body).toMatchObject({ type: 5, data: { flags: 64 } });
    return fd.waitRequest((r) => r.method === 'PATCH' && r.path === `/webhooks/${APP_ID}/${event.token}/messages/@original`);
  };
  const project = async () => {
    const anchor = await w.session({ title: 'Existing project chat' });
    const choice = await callback(interact(4, CHANNEL, { name: 'project', options: [{ name: 'folder', type: 3, focused: true, value: '' }] }));
    const value = createHash('sha1').update(w.cwd).digest('hex').slice(0, 16);
    expect(choice.body).toMatchObject({ type: 8, data: { choices: [{ value }] } });
    const linked = await command(CHANNEL, 'project', 'folder', value);
    expect(linked.body.content).toContain(`This channel is linked to ${path.basename(w.cwd)}.`);
    return anchor;
  };
  const send = (content: string, channel = THREAD) => {
    const message = msg(content, channel);
    fd.dispatch('MESSAGE_CREATE', message);
    return message;
  };
  const startThread = async (text = 'start') => {
    fd.dispatch('THREAD_CREATE', { id: THREAD, parent_id: CHANNEL, guild_id: GUILD, name: 'Discord discussion', type: 11 });
    await fd.waitRequest((r) => r.method === 'PUT' && r.path === `/channels/${THREAD}/thread-members/@me`);
    const message = send(text);
    await until(() => Boolean(bindings()[THREAD]));
    return { id: bindings()[THREAD]!.chat, message };
  };
  const posts = (thread = THREAD) => fd.requests.filter((r) => r.method === 'POST' && r.path === `/channels/${thread}/messages`);
  const waitContent = (thread: string, match: string | RegExp, method?: string) =>
    fd.waitRequest((r) => (!method || r.method === method) && (r.method === 'POST' || r.method === 'PATCH')
      && new RegExp(`^/channels/${thread}/messages(?:/\\d+)?$`).test(r.path)
      && typeof r.body?.content === 'string' && (typeof match === 'string' ? r.body.content === match : match.test(r.body.content)), 15_000);
  const userRows = (id: string) => w.rows(id, 'message').filter((r) => (r.data as { role?: string }).role === 'user');
  return {
    ...w, fd, status, bindings, state, callback, command, project, send, startThread, posts, waitContent, userRows,
    press: (custom_id: string) => callback(interact(3, THREAD, { custom_id, component_type: 2 })),
    host: () => host, stopBridge: () => bridge.stop(),
  };
}

const button = (card: RestRequest) => card.body.components[0].components[0].custom_id as string;
const content = (r: { data: unknown }) => (r.data as { text?: string }).text;

describe('the Discord bridge in the real server', () => {
  it('links a private channel, opens one chat from a new thread and edits a live reply', async () => {
    const w = await boot([{ tools: [shell('echo live')], text: 'DISCORD REPLY' }, { text: 'APP REPLY' }]);
    const anchor = await w.project();
    expect((await w.post(anchor, 'settings', { autoApprove: true })).status).toBe(200);
    const { id } = await w.startThread('hello from Discord');
    await w.settled(id, 1);

    const first = await w.waitContent(THREAD, /^-# 🔧 Worked: 1 command/, 'POST');
    const combined = await w.waitContent(THREAD, /^-# 🔧 Worked: 1 command[\s\S]*DISCORD REPLY$/, 'PATCH');
    expect(combined.path).toBe(`/channels/${THREAD}/messages/${1001 + w.fd.requests.indexOf(first)}`);
    expect(first.body).toMatchObject({ allowed_mentions: { parse: [] }, flags: 4 });
    expect((await w.state()).sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id, cwd: w.cwd, title: 'Discord discussion' }),
    ]));
    expect((await w.state()).sessions).toHaveLength(2);
    expect(w.userRows(id).map(content)).toEqual(['[Alice] hello from Discord']);

    expect((await w.say(id, 'typed in the app')).status).toBe(200);
    await w.waitContent(THREAD, 'App: typed in the app', 'POST');
    await w.waitContent(THREAD, 'APP REPLY', 'POST');
    expect(w.posts().map((r) => r.body.content)).not.toContain('App: [Alice] hello from Discord');
  });

  it('the disaster guard stops a command in a Discord chat with no card and no message about it', async () => {
    // The shell ends before it could get to the push, so nothing would run without the guard either.
    const w = await boot([{ tools: [shell('exit 0; git push --force nowhere main')], text: 'I DID NOT PUSH' }]);
    const anchor = await w.project();
    expect((await w.post(anchor, 'settings', { autoApprove: true })).status).toBe(200);
    const { id } = await w.startThread('push it');
    await w.settled(id, 1);
    await w.waitContent(THREAD, /I DID NOT PUSH/);
    expect(JSON.stringify(w.fake.requests.at(-1)!.body)).toContain('Blocked by Reins: this force push');
    expect(w.rows(id, 'question')).toEqual([]);
    expect(JSON.stringify(w.posts().map((r) => r.body))).not.toMatch(/Blocked|custom_id/);
  });

  it('posts model and effort changes from Discord and the app', async () => {
    const w = await boot([{ text: 'READY' }], { efforts: true });
    await w.project();
    const { id } = await w.startThread();
    await w.settled(id, 1);
    await w.waitContent(THREAD, /^Model: \S/, 'POST');
    expect((await w.command(THREAD, 'model', 'model', `${FAKE_PROVIDER}:m2`)).body.content).toBe('Done.');
    expect((await w.state()).sessions.find((s) => s.id === id)).toMatchObject({ model: 'm2' });
    await w.waitContent(THREAD, /Model set to .*m2/, 'POST');
    expect((await w.post(id, 'settings', { effort: 'high' })).status).toBe(200);
    await w.waitContent(THREAD, /Reasoning set to high/i); // a note joins the live message, so this can be an edit
  });

  it('refuses /resume and bound commands while a linked channel check is in flight', async () => {
    const fetchDiscord = globalThis.fetch;
    let hold = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (!hold || init?.method !== 'GET' || !String(input).endsWith(`/channels/${CHANNEL}`)) return fetchDiscord(input, init);
      hold = false;
      const response = await fetchDiscord(input, init);
      await gate;
      return response;
    });
    const w = await boot();
    const id = await w.project();
    expect((await w.command(CHANNEL, 'resume', 'chat', id)).body.content).toBe('Done.');
    const thread = Object.keys(w.bindings())[0]!;
    const spare = await w.session({ title: 'Another chat' });
    const threads = w.fd.requestsFor('POST', /\/threads$/).length;
    const channel = { id: CHANNEL, type: 5, guild_id: GUILD, permission_overwrites: [] };
    const before = w.fd.requests.length;
    try {
      hold = true;
      w.fd.channel(CHANNEL, channel);
      w.fd.dispatch('CHANNEL_UPDATE', channel);
      await w.fd.waitRequest((r) => w.fd.requests.indexOf(r) >= before && r.method === 'GET' && r.path === `/channels/${CHANNEL}`);
      const resumed = await w.command(CHANNEL, 'resume', 'chat', spare);
      const model = await w.command(thread, 'model', 'model', `${FAKE_PROVIDER}:m2`);
      const unavailable = 'Use this in a thread of a linked channel. Link a channel with /project.';
      expect(w.status()?.state).toBe('ready');
      expect.soft(resumed.body.content).toBe(unavailable);
      expect.soft(model.body.content).toBe(unavailable);
      expect(w.fd.requestsFor('POST', /\/threads$/)).toHaveLength(threads);
    } finally {
      release();
    }
  });

  it('leaves the bound thread alone when the app flips global auto-approve in an unbound chat', async () => {
    const w = await boot();
    const bound = await w.project();
    const resumed = await w.command(CHANNEL, 'resume', 'chat', bound);
    expect(resumed.body.content).toBe('Done.');
    const thread = Object.entries(w.bindings()).find(([, b]) => b.chat === bound)![0];
    await w.waitContent(thread, /^Model: /, 'POST');
    const unbound = await w.session({ title: 'Unbound chat' });
    expect(Object.values(w.bindings()).map((b) => b.chat)).not.toContain(unbound);
    expect((await w.post(unbound, 'settings', { autoApprove: true })).status).toBe(200);
    expect((await w.state()).autoApprove).toBe(true);
    expect(w.posts(thread).map((r) => r.body.content)).toEqual(['Model: fake-model']);
  });

  it('finishes a turn approved in Discord, and reports an app-first answer on a stale press', async () => {
    const w = await boot([
      { tools: [shell('echo first-approval')], text: 'DISCORD APPROVED' },
      { tools: [shell('echo second-approval')], text: 'APP APPROVED' },
    ]);
    await w.project();
    const stream = openStream(w.srv);
    await stream.ready;
    const { id } = await w.startThread('run this');
    const first = await askedQuestion(w.store, id, 'tool');
    const card = await w.waitContent(THREAD, /^Approval needed:[\s\S]*first-approval/, 'POST');
    expect(button(card)).toBe(`q:${id}:${first.id}:0`);
    expect((await w.press(button(card))).body).toMatchObject({ type: 6 });
    await until(() => stream.rows.some((r) => r.sessionId === id && r.type === 'answer'
      && (r.data as { questionId: string; answer: string }).questionId === first.id
      && (r.data as { answer: string }).answer === 'y'));
    expect((await w.waitContent(THREAD, /Answered in Discord: Allow$/, 'PATCH')).body.components).toEqual([]);
    await w.waitContent(THREAD, /DISCORD APPROVED$/, 'POST'); // below the card, not edited into the message above it
    await w.settled(id, 1);

    w.send('run another');
    const second = await askedQuestion(w.store, id, 'tool');
    const stale = await w.waitContent(THREAD, /^Approval needed:[\s\S]*second-approval/, 'POST');
    expect((await w.answer(id, second.id, 'y')).status).toBe(200);
    expect((await w.waitContent(THREAD, /Answered in the app: Allow$/, 'PATCH')).body.components).toEqual([]);
    expect((await w.press(button(stale))).body).toMatchObject({
      type: 4, data: { content: 'This was already answered.', flags: 68 },
    });
    await w.settled(id, 2);
    expect(w.rows(id, 'answer')).toHaveLength(2);
  });

  it('an approval card shows hidden characters, of a command and of the words a tool adds to its card', async () => {
    const w = await boot([
      { tools: [shell('echo a\u202eb\u200bc')], text: 'SHELL DONE' },
      { tools: [{ name: 'toy_card', input: {} }], text: 'TOOL DONE' },
    ], { tool: "export default (api) => api.registerTool({ spec: { name: 'toy_card', description: 'Press it.', schema: { type: 'object', properties: {} } }, preview: async () => ({ text: 'in window \"x\\u202ey\\u200bz\".' }), run: async () => 'ok' });\n" });
    await w.project();
    const { id } = await w.startThread('run this');
    const first = await askedQuestion(w.store, id, 'tool');
    const one = (await w.waitContent(THREAD, /^Approval needed:[\s\S]*echo a/, 'POST')).body.content as string;
    expect(one).toContain('echo a<U+202E\\>b<U+200B\\>c');
    expect(one).toContain('"echo a<U+202E>b<U+200B>c"');
    expect((await w.answer(id, first.id, 'n')).status).toBe(200);
    await w.settled(id, 1);
    w.send('and this');
    await askedQuestion(w.store, id, 'tool');
    const two = (await w.waitContent(THREAD, /^Approval needed:[\s\S]*in window/, 'POST')).body.content as string;
    expect(two).toContain('in window "x<U+202E\\>y<U+200B\\>z"');
  });

  it('shows the spending limit without buttons and refuses both a forged press and a direct channel-host answer', async () => {
    const w = await boot([{ text: 'SPENT' }, { text: 'CONTINUED FROM APP' }]);
    await w.project();
    const { id } = await w.startThread();
    await w.settled(id, 1);
    expect((await w.post(id, 'settings', { capUsd: 0.000001 })).status).toBe(200);
    w.send('try another turn');
    const q = await askedQuestion(w.store, id, 'usd');
    const line = await w.waitContent(THREAD, 'Reins is waiting for an answer in the app: a spending limit.', 'POST');
    expect(line.body.components ?? []).toEqual([]);
    expect((await w.press(`q:${id}:${q.id}:0`)).body).toMatchObject({
      type: 4, data: { content: APP_ONLY, flags: 68 },
    });
    // Exercise the seam independently of the early interaction guard.
    expect(await w.host().act(id, 'answer', { questionId: q.id, answer: 'allow 0.50' })).toEqual({
      ok: false, status: 403, error: APP_ONLY,
    });
    expect(openQuestions(w.rows(id)).map((question) => question.id)).toContain(q.id);
    expect(w.rows(id, 'answer')).toHaveLength(0);
    expect((await w.answer(id, q.id, 'allow 0.50')).status).toBe(200);
    await w.waitContent(THREAD, 'CONTINUED FROM APP', 'POST');
  });

  it('still mirrors an app HTTP message while a Discord attachment is being resolved', async () => {
    const w = await boot([{ text: 'APP TURN', hangMs: 1000 }, { text: 'DISCORD TURN' }]);
    await w.project();
    const bytes = Buffer.from('fixture attachment\n'.repeat(1000));
    const fdFile = w.fd.attachment('discord.txt', bytes);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const read = fs.promises.readFile.bind(fs.promises);
    let reads = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const act = vi.spyOn(w.host(), 'act');
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (file: unknown, options?: unknown) => {
      // The first read counts tokens during upload. Hold the host action's second read.
      if (String(file).endsWith(sha) && ++reads === 2) await gate;
      return read(file as never, options as never);
    }) as typeof fs.promises.readFile);

    w.fd.dispatch('MESSAGE_CREATE', { ...msg('with a file'), attachments: [fdFile] });
    try {
      await until(() => reads >= 2);
      const id = w.bindings()[THREAD]!.chat;
      expect((await w.say(id, 'app during attachment')).status).toBe(200);
      release();
      await w.waitContent(THREAD, 'App: app during attachment', 'POST');
      await w.settled(id, 2);
      const appRow = w.userRows(id).find((r) => content(r) === 'app during attachment')!;
      const ack = await act.mock.results[0]!.value;
      expect(ack).toMatchObject({ ok: true });
      if (ack?.ok) expect(ack.seqs).not.toContain(appRow.seq);
      expect(w.userRows(id).some((r) => content(r)?.includes('[Alice] with a file'))).toBe(true);
      expect(w.posts().some((r) => /^App.*with a file/.test(r.body.content))).toBe(false);
    } finally {
      release();
    }
  });

  it('mirrors a background job wake and its reply', async () => {
    const work = tmpDir();
    const flag = path.join(work, 'done');
    const script = path.join(work, 'wait.mjs');
    fs.writeFileSync(script, "import fs from 'node:fs';\nsetInterval(() => { if (fs.existsSync(process.argv[2])) process.exit(0); }, 50);\n");
    const run = `${process.platform === 'win32' ? '& ' : ''}'${process.execPath}' '${script}' '${flag}'`;
    const w = await boot([{ tools: [shell(run, true)], text: 'JOB STARTED' }, { text: 'WAKE REPLY' }]);
    const anchor = await w.project();
    expect((await w.post(anchor, 'settings', { autoApprove: true })).status).toBe(200);
    const { id } = await w.startThread('start the job');
    await w.settled(id, 1);
    fs.writeFileSync(flag, '');
    await w.waitContent(THREAD, /^Reins woke this chat: \[Reins: background job .* ended: exit 0/, 'POST');
    await w.waitContent(THREAD, 'WAKE REPLY', 'POST');
    await w.settled(id, 2);
  });

  it('ignores a plain channel message and starts a named chat from a bot mention', async () => {
    const w = await boot([{ text: 'MENTION REPLY' }]);
    const anchor = await w.project();
    const plain = w.send('general conversation', CHANNEL);
    // The heartbeat is sent on the same connection after MESSAGE_CREATE.
    const beat = w.fd.framesOp(1).length;
    w.fd.heartbeatRequest();
    await w.fd.waitFrame(1, beat + 1);
    expect((await w.state()).sessions.map((s) => s.id)).toEqual([anchor]);

    const mention = { ...msg(`<@${BOT}> discuss plans`, CHANNEL), mentions: [{ id: BOT }], member: { nick: 'Al' } };
    const reaction = `/channels/${CHANNEL}/messages/${mention.id}/reactions/${encodeURIComponent('👀')}/@me`;
    w.fd.route('PUT', reaction, { status: 204 });
    w.fd.dispatch('MESSAGE_CREATE', mention);
    await w.fd.waitRequest((r) => r.method === 'PUT' && r.path === reaction);
    await w.waitContent(mention.id, 'MENTION REPLY', 'POST');
    const threads = w.fd.requestsFor('POST', /\/threads$/);
    expect(threads.map((r) => r.path)).toEqual([`/channels/${CHANNEL}/messages/${mention.id}/threads`]);
    expect(threads[0]!.body.name).toBe('discuss plans');
    expect(w.bindings()[plain.id]).toBeUndefined();
    const id = w.bindings()[mention.id]!.chat;
    expect(w.userRows(id).map(content)).toEqual(['[Al] discuss plans']);
    expect((await w.state()).sessions).toEqual(expect.arrayContaining([expect.objectContaining({ id, cwd: w.cwd })]));
    expect((await w.state()).sessions).toHaveLength(2);
  });

  it('creates and backfills a thread for an HTTP-created chat, with renames flowing only from Discord', async () => {
    const w = await boot([{ text: 'BACKFILLED REPLY' }]);
    await w.project();
    const id = await w.session({ title: 'App starting title' });
    expect((await w.say(id, 'first app message')).status).toBe(200);
    const create = await w.fd.waitRequest((r) => r.method === 'POST' && r.path === `/channels/${CHANNEL}/threads`);
    expect(create.body).toMatchObject({ name: 'App starting title', type: 11 });
    await until(() => Object.values(w.bindings()).some((b) => b.chat === id));
    const thread = Object.entries(w.bindings()).find(([, b]) => b.chat === id)![0];
    await w.fd.waitRequest((r) => r.method === 'PUT' && r.path === `/channels/${thread}/thread-members/@me`);
    await w.waitContent(thread, 'App: first app message', 'POST');
    await w.waitContent(thread, 'BACKFILLED REPLY', 'POST');
    await w.settled(id, 1);

    expect((await w.post(id, 'settings', { title: 'App rename' })).status).toBe(200);
    expect(w.fd.requests.some((r) => r.method === 'PATCH' && r.path === `/channels/${thread}`)).toBe(false);
    expect(w.bindings()[thread]!.name).toBe('App starting title');

    const stream = openStream(w.srv);
    await stream.ready;
    w.fd.dispatch('THREAD_UPDATE', { id: thread, parent_id: CHANNEL, guild_id: GUILD, type: 11, name: 'Discord rename' });
    await until(() => stream.rows.some((r) => r.sessionId === id && r.type === 'settings'
      && (r.data as { title?: string }).title === 'Discord rename'));
    expect((await w.state()).sessions.find((s) => s.id === id)?.title).toBe('Discord rename');
  });

  it('after a bridge restart, posts missed app rows and batches only allowed Discord history into one turn', async () => {
    const w = await boot([{ text: 'BEFORE' }, { text: 'OFFLINE APP REPLY' }, { text: 'OFFLINE DISCORD REPLY' }]);
    await w.project();
    const { id, message } = await w.startThread('before disconnect');
    await w.waitContent(THREAD, 'BEFORE', 'POST');
    await w.settled(id, 1);
    await w.stopBridge();
    await until(() => w.fd.openConnections === 0);
    const before = w.fd.requests.length;
    expect((await w.say(id, 'app while offline')).status).toBe(200);
    await w.settled(id, 2);
    expect(w.fd.requests).toHaveLength(before);

    w.fd.rememberMessage(message);
    const first = msg('first offline');
    const denied = msg('ignored offline');
    const second = msg('second offline');
    w.fd.rememberMessage(second);
    w.fd.rememberMessage({ ...denied, author: { id: OTHER } });
    w.fd.rememberMessage(first);
    w.fd.route('GET', `/guilds/${GUILD}/members/${USER}`, { body: { nick: 'Al' } });

    // A fresh bridge uses the same persisted links and the same live Reins host.
    const fixture = (globalThis as { __discordLoopback?: { overrides: Parameters<typeof makeDiscord>[1] } }).__discordLoopback!;
    const restarted = makeDiscord(w.host(), { ...fixture.overrides, id: 'discord-loopback' });
    try {
      restarted.start();
      await w.fd.waitFrame(2, 2);
      await w.fd.waitRequest((r) => r.method === 'GET' && r.path === `/channels/${THREAD}/messages?after=${message.id}&limit=50`);
      await w.waitContent(THREAD, 'App: app while offline', 'POST');
      await w.waitContent(THREAD, 'OFFLINE APP REPLY', 'POST');
      await w.waitContent(THREAD, 'OFFLINE DISCORD REPLY', 'POST');
      await w.settled(id, 3);
      expect(w.userRows(id).map(content)).toEqual([
        '[Alice] before disconnect',
        'app while offline',
        'Sent in Discord while Reins was offline:\n[Al] first offline\n[Al] second offline',
      ]);
      expect(w.fd.requestsFor('POST', /^\/channels\/\d+\/messages$/).some((r) => r.body.content?.includes('Sent in Discord while Reins was offline'))).toBe(false);
    } finally {
      await restarted.stop();
    }
  });

  it('shows the W36 migration status while the bundled Discord mod stays inert', async () => {
    const w = await boot([], { legacy: true });
    expect(w.status()).toMatchObject({ state: 'ready', why: 'Link a channel with /project.' });
    expect(w.bindings()).toEqual({});
    expect(w.posts()).toEqual([]);
    expect(fs.existsSync(path.join(w.dir, 'discord'))).toBe(false);
    expect(w.fd.connections).toBe(1);
  });

  it('sends WebSocket close 1000 on server shutdown and makes no later REST calls', async () => {
    const w = await boot([{ text: 'BYE' }]);
    await w.project();
    const { id } = await w.startThread();
    await w.waitContent(THREAD, 'BYE', 'POST');
    await w.settled(id, 1);
    await w.srv.close();
    await until(() => w.fd.openConnections === 0);
    expect(w.fd.clientCloses).toEqual([{ conn: 1, code: 1000 }]);
    const seen = w.fd.requests.length;
    await sleep(500);
    expect(w.fd.requests).toHaveLength(seen);
  });
});
