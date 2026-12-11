// The Discord send queue against the loopback fake (spec D7). No network beyond 127.0.0.1, no real token.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSender } from '../src/mods/discord/rest.js';
import { startFakeDiscord, type FakeDiscord } from './fake-discord.js';

const TOKEN = 'tok-0123456789';
const CH = '123456789012345678';
const POST = `/channels/${CH}/messages`;
const TEMP = 'A reply could not be sent to Discord. It is in this chat.';

let fake: FakeDiscord;
let sender: ReturnType<typeof createSender>;
let waits: number[];
let drops: string[];
let forbidden: string[];
let fatals: string[];

beforeEach(async () => {
  fake = await startFakeDiscord();
  waits = []; drops = []; forbidden = []; fatals = [];
});
afterEach(async () => { await sender?.stop(); await fake.stop(); });

const make = (after?: (ms: number) => Promise<void>) => {
  sender = createSender({
    token: TOKEN, api: fake.apiUrl,
    after: after ?? ((ms) => { waits.push(ms); return Promise.resolve(); }),
    redact: (s) => s.split('SECRET').join('[hidden]'),
    onDrop: (w) => drops.push(w), onFatal: (w) => fatals.push(w), onForbidden: (w) => forbidden.push(w),
  });
  return sender;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const posts = () => fake.requestsFor('POST', /\/messages$/);
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await sleep(10); } };

describe('discord send queue', () => {
  it('every POST carries the auth, no mentions, no embeds and an enforced nonce, one at a time and in order', async () => {
    fake.route('POST', POST, { delayMs: 150, body: { id: '1' } }, { body: { id: '2' } });
    make().send(CH, 'one', 'n1');
    sender.send(CH, 'two', 'n2');
    await until(() => posts().length >= 1);
    expect(posts()).toHaveLength(1); // the second waits for the first (the reply is held 150 ms)
    await until(() => posts().length === 2);
    const [a, b] = posts();
    for (const r of [a, b]) {
      expect(r.headers.authorization).toBe(`Bot ${TOKEN}`);
      expect(r.body.allowed_mentions).toEqual({ parse: [] });
      expect(r.body.flags).toBe(4);
      expect(r.body.enforce_nonce).toBe(true);
    }
    expect([a.body.content, a.body.nonce, b.body.content, b.body.nonce]).toEqual(['one', 'n1', 'two', 'n2']);
  });

  it('an empty bucket waits Reset-After before the next send', async () => {
    fake.route('POST', POST, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '2.5' } }, {});
    make().send(CH, 'one', 'n1');
    sender.send(CH, 'two', 'n2');
    await until(() => posts().length === 2);
    expect(waits).toEqual([2500]);
  });

  it('a 429 waits retry_after (capped), then tries again; three 429s drop the item', async () => {
    fake.route('POST', POST, { status: 429, body: { retry_after: 1.5, global: false } }, {});
    make().send(CH, 'one', 'n1');
    await until(() => posts().length === 2);
    expect(waits).toEqual([1500]);
    expect(drops).toEqual([]);

    fake.requests.length = 0; waits.length = 0;
    fake.route('POST', POST, { status: 429, body: { retry_after: 500 } });
    sender.send(CH, 'two', 'n2');
    await until(() => drops.length === 1);
    expect(posts()).toHaveLength(3);
    expect(waits).toEqual([60000, 60000]);
    expect(drops[0]).toBe(TEMP);
  });

  it('a global 429 holds the whole queue, getChannel included', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    fake.channel(CH, { type: 12, guild_id: '1' });
    fake.route('POST', POST, { status: 429, body: { retry_after: 2, global: true } }, {});
    let holding = false;
    make(() => { holding = true; return held; }).send(CH, 'one', 'n1');
    await until(() => holding); // the 429 reached the sender, not only the fake
    expect(posts()).toHaveLength(1);
    const info = sender.getChannel(CH);
    await sleep(120);
    expect(fake.requests).toHaveLength(1); // nothing else went out
    release();
    expect((await info).status).toBe(200);
    await until(() => posts().length === 2);
  });

  it('a 500 then a 200 sends again with the same nonce; three 500s drop with the temporary words', async () => {
    fake.route('POST', POST, { status: 500, body: { message: 'boom' } }, {});
    make().send(CH, 'one', 'n1');
    await until(() => posts().length === 2);
    expect(posts().map((r) => r.body.nonce)).toEqual(['n1', 'n1']);
    expect(waits).toEqual([1000]);
    expect(drops).toEqual([]);

    fake.requests.length = 0; waits.length = 0;
    fake.route('POST', POST, { status: 500 });
    sender.send(CH, 'two', 'n2');
    await until(() => drops.length === 1);
    expect(posts()).toHaveLength(3);
    expect(waits).toEqual([1000, 4000]);
    expect(drops).toEqual([TEMP]);
  });

  it('403 and 404 report once and drop what waits', async () => {
    for (const status of [403, 404]) {
      fake.requests.length = 0; forbidden.length = 0;
      fake.route('POST', POST, { status, delayMs: 100, body: { message: 'Missing Access' } });
      make().send(CH, 'one', 'n1');
      sender.send(CH, 'two', 'n2');
      sender.send(CH, 'three', 'n3');
      await until(() => forbidden.length === 1);
      await sleep(100);
      expect(posts()).toHaveLength(1);
      expect(forbidden[0]).toContain('Discord refused replies to this thread');
      expect(drops).toEqual([]);
      await sender.stop();
    }
  });

  it('a 401 is fatal and the queue stops', async () => {
    fake.route('POST', POST, { status: 401, delayMs: 100, body: { message: '401: Unauthorized' } });
    make().send(CH, 'one', 'n1');
    sender.send(CH, 'two', 'n2');
    await until(() => fatals.length === 1);
    sender.send(CH, 'three', 'n3');
    await sleep(100);
    expect(posts()).toHaveLength(1);
    expect(fatals).toEqual(['Discord refused the bot token.']);
    expect(drops).toEqual([]);
  });

  it('a 400 drops the item with redacted words', async () => {
    fake.route('POST', POST, { status: 400, body: { message: 'bad SECRET value' } });
    make().send(CH, 'one', 'n1');
    await until(() => drops.length === 1);
    expect(drops[0]).toContain('400');
    expect(drops[0]).toContain('[hidden]');
    expect(drops[0]).not.toContain('SECRET');
    expect(posts()).toHaveLength(1);
  });

  it('more than 50 waiting drops the oldest with a note', async () => {
    fake.route('POST', POST, { delayMs: 300 }, {});
    make().send(CH, 'first', 'n0'); // in flight
    for (let i = 1; i <= 51; i++) sender.send(CH, `m${i}`, `n${i}`);
    expect(drops).toEqual([TEMP]);
    await until(() => posts().length === 51, 6000);
    const nonces = posts().map((r) => r.body.nonce);
    expect(nonces).not.toContain('n1'); // the oldest waiting one
    expect(nonces[0]).toBe('n0');
    expect(nonces[1]).toBe('n2');
    expect(nonces.at(-1)).toBe('n51');
  });

  it('getChannel gives type and guild; a 5xx is tried again after 1 s and 4 s', async () => {
    fake.channel(CH, { type: 12, guild_id: '555555555555555555' });
    make();
    expect(await sender.getChannel(CH)).toEqual({ status: 200, type: 12, guild_id: '555555555555555555' });
    expect(fake.requests[0].headers.authorization).toBe(`Bot ${TOKEN}`);

    fake.route('GET', `/channels/${CH}`, { status: 500 }, { status: 502 }, { body: { type: 11, guild_id: '1' } });
    expect(await sender.getChannel(CH)).toEqual({ status: 200, type: 11, guild_id: '1' });
    expect(waits).toEqual([1000, 4000]);

    fake.route('GET', `/channels/${CH}`, { status: 404 });
    expect(await sender.getChannel(CH)).toEqual({ status: 404 });
  });

  it('after stop() nothing is sent and the waiting items give one note', async () => {
    fake.route('POST', POST, { delayMs: 200 });
    make().send(CH, 'one', 'n1');
    sender.send(CH, 'two', 'n2');
    sender.send(CH, 'three', 'n3');
    await until(() => posts().length === 1);
    await sender.stop();
    expect(drops).toEqual(['Some replies were not sent to Discord because Reins stopped.']);
    sender.send(CH, 'four', 'n4');
    await sleep(350);
    expect(posts()).toHaveLength(1);
    expect(drops).toHaveLength(1);
    await sender.stop();
    expect(drops).toHaveLength(1);
  });
});
