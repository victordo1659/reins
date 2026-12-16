// Slash commands, autocomplete, buttons and registration (W39 D4, D5, D8, D12): a scripted InteractionCtx, the real sender and the loopback fake.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Command } from '../src/palette.js';
import type { ChannelAck, ChannelChat, ChannelHost } from '../src/mods/types.js';
import { handleInteraction, registerCommands, type InteractionCtx } from '../src/mods/discord/interactions.js';
import { Links } from '../src/mods/discord/links.js';
import { createSender, type Sender } from '../src/mods/discord/rest.js';
import { APP_ID, startFakeDiscord, type FakeDiscord, type RestRequest } from './fake-discord.js';

const GUILD = '100000000000000001';
const USER = '100000000000000002';
const OTHER = '100000000000000003';
const CHANNEL = '200000000000000001';
const THREAD = '200000000000000002';
const FREE = '200000000000000003'; // a thread of CHANNEL with no chat
const ELSE = '200000000000000004'; // a channel that is not linked
const CHAT = 'aaaaaaaaaaaa';
const CHAT2 = 'bbbbbbbbbbbb';
const CWD = 'C:\\work\\proj';
const QID = 'cccccccccccc';

const USE = 'Use this in a thread of a linked channel. Link a channel with /project.';
const PRIVATE = 'Reins links only a private channel: deny View Channel to @everyone, then run /project again.';

const REGISTRY: Command[] = [
  { name: 'run', line: 'Run a playbook file', category: 'Chat', arg: 'path', argRequired: true, playbook: true },
  { name: 'model', line: 'Switch', category: 'Chat', arg: 'model', argRequired: true },
  { name: 'new', line: 'New chat', category: 'App', open: 'new-chat' },
  { name: 'mods', line: 'Marketplace', category: 'App', open: 'marketplace' },
  { name: 'help', line: 'Help', category: 'App', open: 'help' },
];

const chat = (id: string, cwd: string, title: string): ChannelChat =>
  ({ id, cwd, title, status: 'idle', updatedAt: 0, provider: 'p', model: 'm', goal: '', spentUsd: 0, spentUnknown: false });

let fake: FakeDiscord;
let sender: Sender;
let dir: string;
let links: Links;
let acts: Array<[string, string, Record<string, unknown>]>;
let seen: string[]; // the callbacks the fake had when act was called
let ack: ChannelAck | (() => ChannelAck);
let open: Array<Record<string, unknown>>;
let rows: Array<(row: any) => void>;
let ctx: InteractionCtx;
let ours: Array<[string, number[]]>;
let statuses: string[];
let sha: string | undefined;
let threads: Array<[string, string]>;
let priv: { ok: true; who: string } | { ok: false };

beforeEach(async () => {
  fake = await startFakeDiscord();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-int-'));
  links = Links.load(dir);
  links.link(CHANNEL, CWD);
  links.bind(THREAD, CHAT, CHANNEL);
  acts = []; seen = []; open = []; rows = []; ours = []; statuses = []; threads = []; sha = undefined;
  ack = { ok: true, seqs: [7] };
  priv = { ok: true, who: 'Devs and server admins' };
  sender = createSender({ token: 'tok', api: fake.apiUrl, redact: (s) => s, onDrop: () => {}, onFatal: () => {}, onForbidden: () => {} });
  const host = {
    now: () => 3 * 3_600_000,
    redact: (s: string) => s.split('SECRET').join('[hidden]'),
    chats: () => [chat(CHAT, CWD, 'Bound'), chat(CHAT2, CWD, 'Spare'), chat('dddddddddddd', 'C:\\work\\x', 'Other folder')],
    chat: (id: string) => host.chats().find((c) => c.id === id),
    projects: () => [{ cwd: CWD, name: 'proj', chats: 2, last: 0 }, { cwd: 'C:\\' + 'long\\'.repeat(40), name: 'n'.repeat(90), chats: 1, last: 0 }],
    commands: () => REGISTRY,
    items: () => [...Array.from({ length: 30 }, (_, i) => ({ name: `skill-${i}`, line: 'x'.repeat(200), category: 'Skills' })), { name: 'y'.repeat(101), line: '', category: 'Skills' }],
    suggest: (_: string, arg: string, typed: string) => [{ label: `${arg}:${typed}:${'z'.repeat(150)}`, value: `${arg}-value` }, { label: 'long', value: 'v'.repeat(101) }],
    questions: () => open,
    act: async (id: string, action: string, body: Record<string, unknown>) => {
      seen = fake.requestsFor('POST', /\/callback$/).map((r) => String(r.body.type));
      acts.push([id, action, body]);
      return typeof ack === 'function' ? ack() : ack;
    },
    onRow: (fn: (row: any) => void) => { rows.push(fn); return () => {}; },
  } as unknown as ChannelHost;
  ctx = {
    host, sender, links,
    cfg: { guild: GUILD, users: [USER] },
    appId: () => APP_ID,
    commandsSha: () => sha,
    saveCommandsSha: (s) => { sha = s; return true; },
    linkedCwd: (c) => links.cwdOf(c),
    boundChat: (t) => links.bindingOf(t)?.chat,
    typedAllowed: (c, parent) => links.cwdOf(parent ?? c) !== undefined,
    parentOf: async (t) => (t === THREAD || t === FREE ? CHANNEL : undefined),
    checkPrivate: async () => priv,
    makeThread: async (c, name) => { threads.push([c, name]); return `30000000000000000${threads.length}`; },
    bind: (t, id, c) => links.bind(t, id, c),
    link: (c, cwd) => { links.link(c, cwd); return true; },
    fromDiscord: (id, seqs) => { ours.push([id, seqs]); },
    setStatus: (w) => { statuses.push(w); },
  };
});
afterEach(async () => { await sender.stop(); await fake.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

let n = 0;
const make = (type: number, channel: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const id = String(400000000000000000n + BigInt(++n));
  return { id, token: `tk-${n}`, type, application_id: APP_ID, guild_id: GUILD, channel_id: channel, member: { user: { id: USER } },
    channel: channel === THREAD || channel === FREE ? { id: channel, type: 11, parent_id: CHANNEL } : { id: channel, type: 0 }, data, ...extra };
};
const opts = (o: Record<string, string>) => Object.entries(o).map(([name, value]) => ({ name, type: 3, value }));
const run = async (channel: string, name: string, o: Record<string, string> = {}, extra: Record<string, unknown> = {}) => {
  await handleInteraction(ctx, make(2, channel, { name, options: opts(o) }, extra));
};
const callbacks = () => fake.requestsFor('POST', /\/callback$/);
const edits = () => fake.requestsFor('PATCH', /\/messages\/@original$/);
const followups = () => fake.requestsFor('POST', /^\/webhooks\//);
const said = () => edits().at(-1)?.body.content as string;
const ephemeral = (r: RestRequest | undefined) => [r?.body.type, r?.body.data.flags & 64, r?.body.data.content];
const suggest = async (channel: string, name: string, option: string, typed = '', extra: Record<string, unknown> = {}) => {
  await handleInteraction(ctx, make(4, channel, { name, options: [{ name: option, type: 3, value: typed, focused: true }] }, extra));
  const r = callbacks().at(-1)!;
  expect(r.body.type).toBe(8);
  return r.body.data.choices as Array<{ name: string; value: string }>;
};
const press = (channel: string, custom_id: string, extra: Record<string, unknown> = {}) =>
  handleInteraction(ctx, make(3, channel, { custom_id, component_type: 2 }, extra));

describe('commands', () => {
  it('defers with flags 64 before act, then answers Done or the error words', async () => {
    await run(THREAD, 'model', { model: 'gpt-x' });
    expect(acts).toEqual([[CHAT, 'message', { text: '/model gpt-x' }]]);
    expect(seen).toEqual(['5']);
    expect(callbacks()[0]!.body.data.flags).toBe(64);
    expect(said()).toBe('Done.');
    expect(ours).toEqual([[CHAT, [7]]]);
    ack = { ok: false, status: 400, error: 'no SECRET' };
    await run(THREAD, 'model', { model: 'nope' });
    expect(said()).toBe('no [hidden]');
    expect(ours).toHaveLength(1);
  });

  it('answers on the direct lane, not behind a held message queue', async () => {
    fake.route('POST', `/channels/${THREAD}/messages`, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '30' }, body: { id: '1' } });
    await sender.post(THREAD, { content: 'one' }); // the gate is now set for 30 s
    await run(THREAD, 'model', { model: 'm' });
    expect(said()).toBe('Done.');
  });

  it('a callback Discord refused runs nothing', async () => {
    const d = make(2, THREAD, { name: 'model', options: opts({ model: 'm' }) });
    fake.route('POST', `/interactions/${d.id}/${d.token}/callback`, { status: 404, code: 10062 });
    await handleInteraction(ctx, d);
    expect(acts).toEqual([]);
    expect(edits()).toEqual([]);
  });

  it('another user, guild, application or a DM: no callback and no act', async () => {
    await run(THREAD, 'model', {}, { member: { user: { id: OTHER } } });
    await run(THREAD, 'model', {}, { guild_id: '999999999999999999' });
    await run(THREAD, 'model', {}, { application_id: '999999999999999999' });
    await run(THREAD, 'model', {}, { guild_id: undefined, member: undefined, user: { id: USER } });
    expect(fake.requests).toEqual([]);
    expect(acts).toEqual([]);
  });

  it('a command outside a bound thread gets the words', async () => {
    for (const [channel, name] of [[CHANNEL, 'model'], [FREE, 'model'], [ELSE, 'help'], [CHANNEL, 'approval'], [FREE, 'use'], [ELSE, 'resume'], [ELSE, 'new']] as const) {
      await run(channel, name, { mode: 'auto', chat: CHAT2, item: 'x' });
      expect(said(), `${name} in ${channel}`).toBe(USE);
    }
    expect(acts).toEqual([]);
    expect(threads).toEqual([]);
  });

  it('/project links a private channel and names who can see it', async () => {
    const value = crypto.createHash('sha1').update(CWD).digest('hex').slice(0, 16);
    await run(ELSE, 'project', { folder: value });
    expect(said()).toBe('This channel is linked to proj. Each new thread here is a new chat in that folder. Who can see it: Devs and server admins.');
    expect(links.cwdOf(ELSE)).toBe(CWD);
  });

  it('/project refuses a public channel and a value that is no project', async () => {
    priv = { ok: false };
    await run(ELSE, 'project', { folder: crypto.createHash('sha1').update(CWD).digest('hex').slice(0, 16) });
    expect(said()).toBe(PRIVATE);
    priv = { ok: true, who: 'x' };
    await run(ELSE, 'project', { folder: CWD }); // typed, not picked
    expect(said()).toBe('That project is not known to Reins any more. Pick again.');
    expect(links.cwdOf(ELSE)).toBeUndefined();
  });

  it('/resume makes a thread in the linked channel, binds an unbound thread, and refuses the rest', async () => {
    await run(CHANNEL, 'resume', { chat: CHAT2 });
    expect(said()).toBe('Done.');
    expect(threads).toEqual([[CHANNEL, 'Spare']]);
    expect(links.threadOf(CHAT2)).toBe('300000000000000001');
    await run(FREE, 'resume', { chat: CHAT2 });
    expect(said()).toBe('That chat is already in <#300000000000000001>.');
    await run(THREAD, 'resume', { chat: CHAT2 });
    expect(said()).toBe('This thread already has a chat. Start a new thread for another.');
    links.unbind('300000000000000001');
    const bind = ctx.bind;
    let joinsAtBind: number | undefined;
    ctx.bind = (thread, id, channel) => {
      joinsAtBind = fake.requestsFor('PUT', new RegExp(`^/channels/${FREE}/thread-members/@me$`)).length;
      return bind(thread, id, channel);
    };
    await run(FREE, 'resume', { chat: CHAT2 });
    expect(said()).toBe('Done.');
    expect(joinsAtBind).toBe(1);
    expect(links.bindingOf(FREE)).toMatchObject({ chat: CHAT2, channel: CHANNEL });
    links.unbind(FREE);
    await run(FREE, 'resume', { chat: 'dddddddddddd' }); // a chat of another folder
    expect(said()).toBe('This chat is no longer in Reins. Start a new thread for a new chat.');
    expect(links.bindingOf(FREE)).toBeUndefined();
    expect(threads).toHaveLength(1);
  });

  it('/new makes a thread; /help and /mods answer their words', async () => {
    await run(CHANNEL, 'new');
    await run(THREAD, 'new');
    expect(threads).toEqual([[CHANNEL, 'New chat'], [CHANNEL, 'New chat']]);
    await run(THREAD, 'help');
    expect(said()).toContain('/help');
    await run(THREAD, 'mods');
    expect(said()).toBe('Open Add-ons in the Reins app.');
    expect(acts).toEqual([]);
  });

  it('/use sends the item as text, /approval flips the global switch', async () => {
    await run(THREAD, 'use', { item: 'skill-1', text: 'fix it' });
    await run(THREAD, 'use', { item: '/skill-2' });
    await run(THREAD, 'approval', { mode: 'auto' });
    expect(said()).toBe('Auto-approve is on for every Reins chat.');
    await run(THREAD, 'approval', { mode: 'ask' });
    expect(said()).toBe('Auto-approve is off for every Reins chat.');
    expect(acts).toEqual([
      [CHAT, 'message', { text: '/skill-1 fix it' }], [CHAT, 'message', { text: '/skill-2' }],
      [CHAT, 'settings', { autoApprove: true }], [CHAT, 'settings', { autoApprove: false }],
    ]);
  });
});

describe('autocomplete', () => {
  it('answers at most 25 choices with names and values of at most 100', async () => {
    const all = [
      await suggest(THREAD, 'model', 'model', 'gp'),
      await suggest(THREAD, 'run', 'path'),
      await suggest(CHANNEL, 'project', 'folder'),
      await suggest(CHANNEL, 'resume', 'chat'),
      await suggest(FREE, 'resume', 'chat'),
      await suggest(THREAD, 'use', 'item'),
    ];
    for (const list of all) {
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(25);
      for (const c of list) { expect(c.name.length).toBeLessThanOrEqual(100); expect(c.value.length).toBeLessThanOrEqual(100); }
    }
    expect(all[0]!.map((c) => c.value)).toEqual(['model-value']); // a value too long for Discord is left out, never cut
    expect(all[0]![0]!.name.startsWith('model:gp:')).toBe(true);
    expect(all[1]!.map((c) => c.value)).toEqual(['path-value']);
    expect(all[2]![0]).toEqual({ name: `proj (${CWD})`, value: crypto.createHash('sha1').update(CWD).digest('hex').slice(0, 16) });
    expect(all[3]).toEqual([{ name: 'Spare . idle . 3h', value: CHAT2 }]);
    expect(all[4]).toEqual(all[3]);
    expect(all[5]).toHaveLength(25);
    expect(await suggest(THREAD, 'use', 'item', 'skill-29')).toHaveLength(1);
    expect(await suggest(CHANNEL, 'model', 'model')).toEqual([]);
  });

  it('another user gets an empty list', async () => {
    expect(await suggest(CHANNEL, 'project', 'folder', '', { member: { user: { id: OTHER } } })).toEqual([]);
  });
});

describe('buttons', () => {
  const tool = { id: QID, kind: 'tool', prompt: 'Run it?' };
  const id = (index: number, chatId = CHAT) => `q:${chatId}:${QID}:${index}`;

  it('a press answers the card after callback type 6', async () => {
    open = [tool];
    await press(THREAD, id(0));
    expect(seen).toEqual(['6']);
    expect(acts).toEqual([[CHAT, 'answer', { questionId: QID, answer: 'y' }]]);
    expect(ours).toEqual([[CHAT, [7]]]);
    await press(THREAD, id(1));
    expect(acts[1]![2]).toEqual({ questionId: QID, answer: 'n' });
  });

  it('a press from another thread, user or guild, or for another chat, does nothing', async () => {
    open = [tool];
    await press(FREE, id(0));
    await press(THREAD, id(0, CHAT2));
    await press(THREAD, id(0), { member: { user: { id: OTHER } } });
    await press(THREAD, id(0), { guild_id: '999999999999999999' });
    await press(THREAD, id(9));
    await press(THREAD, 'q:junk');
    expect(fake.requests).toEqual([]);
    expect(acts).toEqual([]);
  });

  it('an app-only card is never answered; Request changes points at the app', async () => {
    for (const q of [{ id: QID, kind: 'usd' }, { id: QID, kind: 'gate', human: true }]) {
      open = [q];
      await press(THREAD, id(0));
      expect(ephemeral(callbacks().at(-1))).toEqual([4, 64, 'Answer this in the Reins app.']);
    }
    open = [{ id: QID, kind: 'gate' }];
    await press(THREAD, id(1));
    expect(ephemeral(callbacks().at(-1))).toEqual([4, 64, 'Request changes in the Reins app.']);
    expect(acts).toEqual([]);
  });

  it('a settled question says which way it went', async () => {
    await registerCommands(ctx, REGISTRY); // the bridge calls this at READY: rows are watched from here
    const emit = (type: string) => rows.forEach((f) => f({ sessionId: CHAT, type, data: { questionId: QID } }));
    open = [tool];
    ack = () => { emit('answer'); return { ok: false, status: 409, error: `Question ${QID} is not open.` }; };
    await press(THREAD, id(0));
    expect(followups().at(-1)!.body).toMatchObject({ content: 'This was already answered.', flags: 64 | 4 });
    open = [];
    await press(THREAD, id(0));
    expect(ephemeral(callbacks().at(-1))).toEqual([4, 64, 'This was already answered.']);
    rows = [];
    open = [{ ...tool, id: 'eeeeeeeeeeee' }];
    ack = { ok: false, status: 409, error: 'not open' };
    await press(THREAD, `q:${CHAT}:eeeeeeeeeeee:0`);
    expect(followups().at(-1)!.body.content).toBe('This question is no longer open.');
    ack = { ok: false, status: 400, error: 'bad SECRET' };
    await press(THREAD, `q:${CHAT}:eeeeeeeeeeee:0`);
    expect(followups().at(-1)!.body.content).toBe('bad [hidden]');
    expect(edits()).toEqual([]); // editOriginal would rewrite the card itself
    open = [];
    await press(THREAD, `q:${CHAT}:ffffffffffff:0`);
    expect(ephemeral(callbacks().at(-1))).toEqual([4, 64, 'This question is no longer open.']);
  });
});

describe('registration', () => {
  const puts = () => fake.requestsFor('PUT', /\/commands$/);

  it('PUTs once, not again with the same sha, again after a new command', async () => {
    await registerCommands(ctx, REGISTRY);
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.path).toBe(`/applications/${APP_ID}/guilds/${GUILD}/commands`);
    expect(sha).toBeDefined();
    await registerCommands(ctx, REGISTRY);
    expect(puts()).toHaveLength(1);
    await registerCommands(ctx, [...REGISTRY, { name: 'goal', line: 'Goal', category: 'Chat' }]);
    expect(puts()).toHaveLength(2);
    expect(statuses).toEqual([]);
  });

  it('a refusal keeps the old sha and writes the status line; skipped commands are named', async () => {
    fake.route('PUT', `/applications/${APP_ID}/guilds/${GUILD}/commands`, { status: 400, body: { message: 'Invalid SECRET', code: 50035 } });
    sha = 'old';
    await registerCommands(ctx, [{ name: 'Bad Name', line: '', category: 'Chat' }]);
    expect(sha).toBe('old');
    expect(statuses).toEqual(["The command /Bad Name is not in Discord: its name does not fit Discord's rules.", 'Discord refused the command list (400: Invalid [hidden]).']);
  });
});
