// W36 T5: the Discord bridge in a real server: the `discord-loopback` fixture (a user mod that reads makeDiscord and the loopback URLs from a test global)
// against the fake Discord on 127.0.0.1, with a real chat on the fake provider. The bundled `discord` mod sits in the same home and must stay inert.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { hashFiles, readFolder } from '../src/mods/loader.js';
import { makeDiscord } from '../src/mods/discord/index.js';
import { Redactor, setKey } from '../src/secrets.js';
import { readSetting } from '../src/settings.js';
import { shellToolName } from '../src/loop/tools.js';
import { startFakeDiscord, type FakeDiscord } from './fake-discord.js';
import { askedQuestion, bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const FIX = path.join(import.meta.dirname, 'fixtures', 'mods', 'discord-loopback');
const SHELL = shellToolName(process.platform);
const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const THREAD = '300000000000000003';
const USER = '400000000000000004';
const TOKEN = 'tok.BOTTOKEN0123456789abcdefXYZ';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fakes: FakeDiscord[] = [];
afterEach(async () => {
  await cleanup();
  for (const f of fakes.splice(0)) await f.stop();
  delete (globalThis as { __discordLoopback?: unknown }).__discordLoopback;
});

let n = 0;
const msg = (content: string) => ({ id: '6' + String(++n).padStart(17, '0'), channel_id: THREAD, guild_id: GUILD, type: 0, content, author: { id: USER }, attachments: [] });

async function boot(turns: Parameters<typeof bootLoop>[0] = []) {
  const fd = await startFakeDiscord({ user: { id: BOT } });
  fakes.push(fd);
  fd.channel(THREAD, { type: 12, guild_id: GUILD });
  const closes: number[] = [];
  (globalThis as { __discordLoopback?: unknown }).__discordLoopback = {
    makeDiscord,
    overrides: {
      gateway: fd.gatewayUrl, api: fd.apiUrl, wait: async () => {}, rand: () => 0,
      open: (url: string) => {
        const ws = new WebSocket(url);
        const close = ws.close.bind(ws);
        ws.close = (code?: number, reason?: string) => { closes.push(code ?? 0); close(code, reason); };
        return ws;
      },
    },
  };
  const dir = tmpDir();
  const work = tmpDir();
  const folder = path.join(dir, 'mods', 'discord-loopback');
  fs.cpSync(FIX, folder, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod-trust.json'), JSON.stringify({ 'discord-loopback': hashFiles(readFolder(folder, 'discord-loopback')) }));
  fs.mkdirSync(path.join(dir, 'discord-loopback'));
  fs.writeFileSync(path.join(dir, 'discord-loopback', 'config.json'), JSON.stringify({ bot: BOT, guild: GUILD, thread: THREAD, cwd: work, users: [USER] }));
  setKey(dir, 'discord-loopback:DISCORD_BOT_TOKEN', TOKEN);
  const redactor = new Redactor({ home: dir, env: {}, keyEnvNames: () => [] });
  const w = await bootLoop(turns, { dir, redactor });
  const status = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'discord-loopback', 'status.json'), 'utf8')) as { state: string }; } catch { return undefined; } };
  await until(() => status()?.state === 'ready', 15_000);
  const posts = () => fd.requestsFor('POST', /\/messages$/).map((r) => r.body.content as string);
  const owned = () => (JSON.parse(fs.readFileSync(path.join(dir, 'channel-chats.json'), 'utf8')) as Record<string, string>)['discord-loopback']!;
  return { ...w, fd, dir, work, closes, status, posts, owned };
}

// W39 T9 rewrites this file against the wide host; the bridge is a stub until T7a.
describe.skip('the Discord bridge in a real server (W39 T9)', () => {
  it('one allowed message gets one reply in the thread, from a chat in the config folder', async () => {
    const w = await boot([{ text: 'HELLO FROM REINS' }]);
    w.fd.dispatch('MESSAGE_CREATE', msg('hi there'));
    await until(() => w.posts().length >= 1, 20_000);
    await sleep(300);
    expect(w.posts()).toEqual(['HELLO FROM REINS']);
    const id = w.owned();
    expect(w.store.getSession(id)).toMatchObject({ cwd: w.work, title: 'Discord' });
    expect(w.rows(id, 'message').map((r) => (r.data as { text?: string }).text)).toContain('hi there');
    expect(w.fd.requestsFor('POST', /\/messages$/)[0]!.body).toMatchObject({ allowed_mentions: { parse: [] }, flags: 4 });
  });

  it('a shell request with auto-approve off posts only the waiting line; the card is answered in the app and the reply follows', async () => {
    const w = await boot([{ tools: [{ name: SHELL, input: { command: 'echo hi' } }], text: 'ALL DONE' }]);
    expect(readSetting(w.store, 'autoApprove')).toBe(false);
    w.fd.dispatch('MESSAGE_CREATE', msg('run it'));
    await until(() => w.posts().length >= 1, 20_000);
    expect(w.posts()).toEqual(['Reins is waiting for an answer in the app.']);
    const id = w.owned();
    const q = await askedQuestion(w.store, id, 'tool');
    await sleep(200);
    expect(w.posts()).toEqual(['Reins is waiting for an answer in the app.']); // no card detail
    expect((await w.answer(id, q.id, 'y')).status).toBe(200);
    await until(() => w.posts().length >= 2, 20_000);
    expect(w.posts()).toEqual(['Reins is waiting for an answer in the app.', 'ALL DONE']);
    expect(JSON.stringify(w.fd.requests.map((r) => r.raw))).not.toContain('echo hi');
    expect(readSetting(w.store, 'autoApprove')).toBe(false);
  });

  it('with auto-approve on there is no waiting line, and the setting is still on', async () => {
    const w = await boot([{ tools: [{ name: SHELL, input: { command: 'echo hi' } }], text: 'RAN' }]);
    w.store.putSetting('autoApprove', true);
    w.fd.dispatch('MESSAGE_CREATE', msg('run it'));
    await until(() => w.posts().length >= 1, 20_000);
    await sleep(300);
    expect(w.posts()).toEqual(['RAN']);
    expect(readSetting(w.store, 'autoApprove')).toBe(true);
  });

  it('a message typed in the app gets no Discord post', async () => {
    const w = await boot([{ text: 'FIRST' }, { text: 'APP ANSWER' }]);
    w.fd.dispatch('MESSAGE_CREATE', msg('start'));
    await until(() => w.posts().length >= 1, 20_000);
    const id = w.owned();
    await w.settled(id, 1);
    expect((await w.say(id, 'typed in the app')).status).toBe(200);
    await w.settled(id, 2);
    await sleep(400);
    expect(w.posts()).toEqual(['FIRST']);
  });

  it('the bundled discord mod in the same home stays inert, and a slash command is not run', async () => {
    const w = await boot([{ text: 'NOPE' }]);
    expect(fs.existsSync(path.join(w.dir, 'discord'))).toBe(false);
    expect(w.fd.connections).toBe(1);
    w.fd.dispatch('MESSAGE_CREATE', msg('/model other'));
    await until(() => w.posts().length >= 1, 20_000);
    expect(w.posts()).toEqual(['Reins commands are not taken from Discord. Send plain text.']);
    expect(w.store.listSessions().filter((s) => s.title === 'Discord')).toEqual([]);
  });

  it('server close sends close 1000 and no later REST call', async () => {
    const w = await boot([{ text: 'BYE' }]);
    w.fd.dispatch('MESSAGE_CREATE', msg('hello'));
    await until(() => w.posts().length >= 1, 20_000);
    await w.srv.close();
    expect(w.closes).toContain(1000);
    const seen = w.fd.requests.length;
    await sleep(500);
    expect(w.fd.requests).toHaveLength(seen);
  });
});
