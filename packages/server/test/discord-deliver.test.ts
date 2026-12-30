// A scheduled run's result in Discord: the real bridge, the real loader rule for a channel mod's delivery, a fake Discord on loopback.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { startMods } from '../src/engines.js';
import { makeDiscord } from '../src/mods/discord/index.js';
import { discordDelivery } from '../src/mods/discord/deliver.js';
import { deliver } from '../src/mods/scheduler/deliver.js';
import { readJobs, writeJobs, type Job, type Run } from '../src/mods/scheduler/jobs.js';
import type { ChannelHost, DeliveryFn } from '../src/mods/types.js';
import type { SchedulerHost } from '../src/scheduler-host.js';
import { startFakeDiscord } from './fake-discord.js';
import { cleanup, tmpDir } from './http-helpers.js';

vi.setConfig({ testTimeout: 30_000 });
const BOT = '100000000000000001';
const GUILD = '200000000000000002';
const CHANNEL = '300000000000000003';
const THREAD = '310000000000000003';
const STRAY = '330000000000000003';
const stops: Array<() => Promise<unknown> | unknown> = [];
afterEach(async () => { for (const s of stops.splice(0).reverse()) await s(); await cleanup(); });

async function setup(o: { start?: boolean } = {}) {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'discord'));
  fs.writeFileSync(path.join(dir, 'discord', 'config.json'), JSON.stringify({ bot: BOT, guild: GUILD, users: ['400000000000000004'] }));
  fs.writeFileSync(path.join(dir, 'discord', 'links.json'), JSON.stringify({ v: 1, channels: { [CHANNEL]: { cwd: dir } }, threads: {} }));
  const fd = await startFakeDiscord({ user: { id: BOT } });
  stops.push(() => fd.stop());
  fd.channel(CHANNEL, { type: 0, guild_id: GUILD });
  fd.channel(THREAD, { type: 11, guild_id: GUILD, parent_id: CHANNEL });
  fd.channel(STRAY, { type: 0, guild_id: GUILD });
  const host = {
    dir, now: Date.now, setting: () => undefined, key: () => 'made-up-token', redact: (s: string) => s.replaceAll('SECRET', '[hidden]'), autoApprove: () => false, chats: () => [], chat: () => undefined, rows: () => [],
    projects: () => [], commands: () => [], items: () => [], suggest: () => [], questions: () => [], note: () => undefined, onRow: () => () => undefined,
  } as unknown as ChannelHost;
  const bridge = makeDiscord(host, { gateway: fd.gatewayUrl, api: fd.apiUrl, wait: async () => {}, rand: () => 0 });
  stops.push(() => bridge.stop());
  if (o.start !== false) bridge.start();
  const send = discordDelivery(() => bridge.tools(), () => new Promise((r) => setTimeout(r, 20)));
  const posts = (to = CHANNEL) => fd.requestsFor('POST', /\/messages$/).filter((r) => r.path === `/channels/${to}/messages`);
  const go = (text: string, target: string | undefined = CHANNEL, run: Partial<Parameters<DeliveryFn>[1]> = {}, signal = new AbortController().signal) => send({ id: 'j1', name: 'Disk check', schedule: 'every 1h', cwd: dir }, { status: 'done', text, at: 1, ...run }, target, signal);
  return { dir, fd, bridge, posts, go, send };
}

describe('the Discord delivery', () => {
  it('posts the text as it is to a linked channel and to a thread under one, with no pings and keys hidden', async () => {
    const w = await setup();
    await w.go('@everyone disk is fine, SECRET\nsecond line'); // also: it waits for a bridge that is still connecting
    await w.go('to the thread', THREAD);
    expect(w.posts().map((r) => r.body)).toMatchObject([{ content: '@everyone disk is fine, [hidden]\nsecond line', allowed_mentions: { parse: [] } }]);
    expect(w.posts(THREAD).map((r) => r.body.content)).toEqual(['to the thread']);
  });

  it('splits a long text; a run that did not end well names the job and the reason', async () => {
    const w = await setup();
    await w.go(Array.from({ length: 80 }, (_, i) => `${i} ${'x'.repeat(50)}`).join('\n'));
    expect(w.posts().length).toBe(3);
    for (const p of w.posts()) expect(p.body.content.length).toBeLessThanOrEqual(1900);
    await w.go('no disk', CHANNEL, { status: 'failed', why: 'The script ended with exit code 2.' });
    expect(w.posts().at(-1)!.body.content).toBe('Scheduled job "Disk check" failed: The script ended with exit code 2.\nno disk');
    await w.go('its time passed', CHANNEL, { status: 'missed', count: 3, why: 'its time passed' });
    expect(w.posts().at(-1)!.body.content).toBe('Scheduled job "Disk check" missed (3 times): its time passed');
  });

  it('refuses a channel that is not linked, a bad id and a bridge that is off, and posts nothing', async () => {
    const w = await setup();
    await expect(w.go('x', STRAY)).rejects.toThrow('That channel is not linked to Reins.');
    await expect(w.go('x', 'general')).rejects.toThrow('it needs a channel or thread id, like discord:123456789012345678');
    await expect(w.go('x', '')).rejects.toThrow('it needs a channel or thread id');
    const off = await setup({ start: false });
    await expect(off.go('x')).rejects.toThrow('Discord is not connected.');
    expect(w.posts().concat(w.posts(STRAY), off.posts())).toEqual([]);
  });

  it('sends nothing more once it is told to stop', async () => {
    const w = await setup();
    const ac = new AbortController();
    ac.abort();
    await expect(w.go('x', CHANNEL, {}, ac.signal)).rejects.toThrow();
    expect(w.posts()).toEqual([]);
  });

  it('the bundled discord mod is found as the delivery `discord`; a job row says why nothing was sent, and a second call does not send again', async () => {
    const dir = tmpDir();
    const mods = await startMods({ dir, env: {} });
    stops.push(() => mods.dispose());
    expect(typeof mods.registry.get('delivery-impl', 'discord')).toBe('function');
    const host = { dir, now: () => 0, every: () => () => undefined, setting: () => undefined, stop: () => undefined, startChat: async () => ({ error: 'no' }), chatState: () => ({ status: 'idle', text: 'the answer' }), note: () => undefined } as SchedulerHost;
    const run: Run = { at: 5, endedAt: 6, status: 'done', sessionId: 's1' };
    const job: Job = { id: 'j1', name: 'p', schedule: 'every 1h', prompt: 'x', cwd: dir, deliver: ['discord:nope'], paused: false, by: 'user', nextAt: 0, runs: [run] };
    writeJobs(dir, [job]);
    await deliver(job, run, host, { mods });
    const row = () => readJobs(dir).jobs[0]!.runs[0]!;
    expect(row()).toMatchObject({ delivered: ['done:discord:nope'], why: 'delivery discord failed: it needs a channel or thread id, like discord:123456789012345678' });
    await deliver(readJobs(dir).jobs[0]!, run, host, { mods });
    expect(row().why).toBe('delivery discord failed: it needs a channel or thread id, like discord:123456789012345678');
    const m = mods.mods.find((x) => x.id === 'discord')!;
    m.enabled = false;
    writeJobs(dir, [{ ...job, runs: [run] }]);
    await deliver(job, run, host, { mods });
    expect(row().why).toBe('delivery discord is off');
  });
});
