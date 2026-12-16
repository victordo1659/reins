// The Discord send queue against the loopback fake (spec D7). No network beyond 127.0.0.1, no real token.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSender, type SenderOpts } from '../src/mods/discord/rest.js';
import { APP_ID, startFakeDiscord, type FakeDiscord } from './fake-discord.js';

const TOKEN = 'tok-0123456789';
const CH = '123456789012345678';
const POST = `/channels/${CH}/messages`;
const TEMP = 'A reply could not be sent to Discord. It is in this chat.';

let fake: FakeDiscord;
let sender: ReturnType<typeof createSender>;
let waits: number[];
let drops: string[];
let forbidden: Array<[string, number | undefined]>;
let dropped: string[]; // the channel of each drop note
let fatals: string[];

beforeEach(async () => {
  fake = await startFakeDiscord();
  waits = []; drops = []; dropped = []; forbidden = []; fatals = [];
});
afterEach(async () => { await sender?.stop(); await fake.stop(); });

const make = (after?: (ms: number) => Promise<void>, extra: Partial<SenderOpts> = {}) => {
  sender = createSender({
    token: TOKEN, api: fake.apiUrl,
    after: after ?? ((ms) => { waits.push(ms); return Promise.resolve(); }),
    redact: (s) => s.split('SECRET').join('[hidden]'),
    onDrop: (w, ch) => { drops.push(w); dropped.push(ch); }, onFatal: (w) => fatals.push(w), onForbidden: (ch, code) => forbidden.push([ch, code]),
    ...extra,
  });
  return sender;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const posts = () => fake.requestsFor('POST', /\/messages$/);
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await sleep(10); } };

describe('discord send queue', () => {
  it('every POST carries the auth, no mentions, no embeds and an enforced nonce, one at a time and in order', async () => {
    fake.route('POST', POST, { delayMs: 150, body: { id: '1' } }, { body: { id: '2' } });
    void make().post(CH, { content: 'one', nonce: 'n1' });
    void sender.post(CH, { content: 'two', nonce: 'n2' });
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
    void make().post(CH, { content: 'one', nonce: 'n1' });
    void sender.post(CH, { content: 'two', nonce: 'n2' });
    await until(() => posts().length === 2);
    expect(waits).toEqual([2500]);
  });

  it('a 429 waits retry_after (capped), then tries again; three 429s drop the item', async () => {
    fake.route('POST', POST, { status: 429, body: { retry_after: 1.5, global: false } }, {});
    void make().post(CH, { content: 'one', nonce: 'n1' });
    await until(() => posts().length === 2);
    expect(waits).toEqual([1500]);
    expect(drops).toEqual([]);

    fake.requests.length = 0; waits.length = 0;
    fake.route('POST', POST, { status: 429, body: { retry_after: 500 } });
    void sender.post(CH, { content: 'two', nonce: 'n2' });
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
    void make(() => { holding = true; return held; }).post(CH, { content: 'one', nonce: 'n1' });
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
    void make().post(CH, { content: 'one', nonce: 'n1' });
    await until(() => posts().length === 2);
    expect(posts().map((r) => r.body.nonce)).toEqual(['n1', 'n1']);
    expect(waits).toEqual([1000]);
    expect(drops).toEqual([]);

    fake.requests.length = 0; waits.length = 0;
    fake.route('POST', POST, { status: 500 });
    void sender.post(CH, { content: 'two', nonce: 'n2' });
    await until(() => drops.length === 1);
    expect(posts()).toHaveLength(3);
    expect(waits).toEqual([1000, 4000]);
    expect(drops).toEqual([TEMP]);
  });

  it('403 and 404 report once and drop what waits', async () => {
    for (const status of [403, 404]) {
      fake.requests.length = 0; forbidden.length = 0;
      fake.route('POST', POST, { status, delayMs: 100, body: { message: 'Missing Access' } });
      void make().post(CH, { content: 'one', nonce: 'n1' });
      void sender.post(CH, { content: 'two', nonce: 'n2' });
      void sender.post(CH, { content: 'three', nonce: 'n3' });
      await until(() => forbidden.length === 1);
      await sleep(100);
      expect(posts()).toHaveLength(1);
      expect(forbidden[0]).toEqual([CH, undefined]);
      expect(drops).toEqual([]);
      await sender.stop();
    }
  });

  it('a 401 is fatal and the queue stops', async () => {
    fake.route('POST', POST, { status: 401, delayMs: 100, body: { message: '401: Unauthorized' } });
    void make().post(CH, { content: 'one', nonce: 'n1' });
    void sender.post(CH, { content: 'two', nonce: 'n2' });
    await until(() => fatals.length === 1);
    void sender.post(CH, { content: 'three', nonce: 'n3' });
    await sleep(100);
    expect(posts()).toHaveLength(1);
    expect(fatals).toEqual(['Discord refused the bot token.']);
    expect(drops).toEqual([]);
  });

  it('a 400 drops the item with redacted words', async () => {
    fake.route('POST', POST, { status: 400, body: { message: 'bad SECRET value' } });
    void make().post(CH, { content: 'one', nonce: 'n1' });
    await until(() => drops.length === 1);
    expect(drops[0]).toContain('400');
    expect(drops[0]).toContain('[hidden]');
    expect(drops[0]).not.toContain('SECRET');
    expect(posts()).toHaveLength(1);
  });

  it('more than 50 waiting drops the oldest with a note', async () => {
    fake.route('POST', POST, { delayMs: 300 }, {});
    void make().post(CH, { content: 'first', nonce: 'n0' }); // in flight
    for (let i = 1; i <= 51; i++) void sender.post(CH, { content: `m${i}`, nonce: `n${i}` });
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
    void make().post(CH, { content: 'one', nonce: 'n1' });
    void sender.post(CH, { content: 'two', nonce: 'n2' });
    void sender.post(CH, { content: 'three', nonce: 'n3' });
    await until(() => posts().length === 1);
    await sender.stop();
    expect(drops).toEqual(['Some replies were not sent to Discord because Reins stopped.']);
    void sender.post(CH, { content: 'four', nonce: 'n4' });
    await sleep(350);
    expect(posts()).toHaveLength(1);
    expect(drops).toHaveLength(1);
    await sender.stop();
    expect(drops).toHaveLength(1);
  });
});

const CH_B = '223456789012345678';
const MSG = '323456789012345678';
const IID = '423456789012345678';
const CALLBACK = `/interactions/${IID}/itok/callback`;
const ORIGINAL = `/webhooks/${APP_ID}/itok/messages/@original`;
const NONE = { parse: [] };

describe('discord interaction lane', () => {
  it('callback, editOriginal and followup go out while the pump sleeps on a 429 and the gate is set', async () => {
    fake.channel(CH, { type: 0, guild_id: '1' });
    fake.route('POST', POST, { status: 429, body: { retry_after: 5, global: false } }, {});
    fake.route('GET', `/channels/${CH}`, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '5' }, body: { type: 0 } });
    void make(undefined, { after: undefined }).post(CH, { content: 'one', nonce: 'n1' }); // real timers
    await until(() => posts().length === 1);
    await sender.getChannel(CH); // empties the bucket: the gate is set
    void sender.getChannel(CH);
    await sleep(100);
    expect(fake.requestsFor('GET', /^\/channels\//)).toHaveLength(1); // the gate does hold the others
    const t0 = Date.now();
    await sender.callback(IID, 'itok', { type: 5, data: { flags: 64 } });
    await sender.editOriginal(APP_ID, 'itok', { content: 'Done.' });
    await sender.followup(APP_ID, 'itok', { content: 'more', flags: 64 });
    expect(Date.now() - t0).toBeLessThan(1000);
    const [cb, edit, more] = fake.requests.filter((r) => /interactions|webhooks/.test(r.path));
    expect([cb.method, cb.path, edit.method, edit.path, more.method, more.path])
      .toEqual(['POST', CALLBACK, 'PATCH', ORIGINAL, 'POST', `/webhooks/${APP_ID}/itok`]);
    for (const r of [cb, edit, more]) expect(r.headers.authorization).toBe(`Bot ${TOKEN}`);
    expect(cb.body).toEqual({ type: 5, data: { flags: 64, allowed_mentions: NONE } });
    expect(edit.body).toEqual({ content: 'Done.', flags: 4, allowed_mentions: NONE });
    expect(more.body).toEqual({ content: 'more', flags: 68, allowed_mentions: NONE });
  });

  it('a callback message (type 4) gets flags 4 too, and a 204 is not a failure', async () => {
    const r = await make().callback(IID, 'itok', { type: 4, data: { content: 'no', flags: 64 } });
    expect(r).toEqual({ id: '' });
    expect(fake.requests[0].body).toEqual({ type: 4, data: { content: 'no', flags: 68, allowed_mentions: NONE } });
  });

  it('a 429 is retried once, and only when retry_after ends within 2.5 s of the interaction', async () => {
    let at = 1000;
    make(undefined, { now: () => at });
    fake.route('POST', CALLBACK, { status: 429, body: { retry_after: 3, message: 'slow' } }, {});
    expect(await sender.callback(IID, 'itok', { type: 6 })).toEqual({ status: 429, message: 'slow' });
    expect([fake.requests.length, waits]).toEqual([1, []]);

    fake.requests.length = 0;
    fake.route('POST', CALLBACK, { status: 429, body: { retry_after: 1 } });
    expect(await sender.callback(IID, 'itok', { type: 6 })).toMatchObject({ status: 429 });
    expect([fake.requests.length, waits]).toEqual([2, [1000]]); // once, not three times

    // editOriginal counts from the callback of its token, not from itself
    fake.requests.length = 0; waits.length = 0;
    fake.route('PATCH', ORIGINAL, { status: 429, body: { retry_after: 0.5 } }, {});
    at += 2100;
    expect(await sender.editOriginal(APP_ID, 'itok', { content: 'Done.' })).toMatchObject({ status: 429 });
    expect([fake.requests.length, waits]).toEqual([1, []]);
  });

  it('a 401 or 404 on the lane is returned and stops nothing', async () => {
    fake.route('POST', CALLBACK, { status: 401, code: 50027 });
    expect(await make().callback(IID, 'itok', { type: 6 })).toEqual({ status: 401, code: 50027, message: 'Error' });
    fake.route('POST', CALLBACK, { status: 404, code: 10062 });
    expect(await sender.callback(IID, 'itok', { type: 6 })).toMatchObject({ status: 404, code: 10062 });
    expect([fatals, forbidden, drops]).toEqual([[], [], []]);
    expect(await sender.post(CH, { content: 'still on' })).toMatchObject({ id: expect.any(String) });
  });
});

describe('discord verbs and outcomes', () => {
  it('post returns the id; post and edit carry no mentions and no embeds', async () => {
    fake.route('POST', POST, { body: { id: MSG } });
    expect(await make().post(CH, { content: 'hi', allowed_mentions: { parse: ['everyone'] } })).toEqual({ id: MSG });
    expect(sender).not.toHaveProperty('send');
    expect(await sender.edit(CH, MSG, { content: 'ho', components: [] })).toEqual({ id: MSG });
    const [p, e] = fake.requests;
    expect(p.body).toEqual({ content: 'hi', flags: 4, allowed_mentions: NONE, nonce: expect.any(String), enforce_nonce: true });
    expect([e.method, e.path]).toEqual(['PATCH', `${POST}/${MSG}`]);
    expect(e.body).toEqual({ content: 'ho', components: [], flags: 4, allowed_mentions: NONE });
  });

  it('a 403 drops only that channel: its waiting items fail, the others still go', async () => {
    fake.route('POST', POST, { status: 403, code: 50001, delayMs: 100 });
    make();
    const all = [sender.post(CH, { content: 'a1' }), sender.post(CH_B, { content: 'b1' }), sender.edit(CH, MSG, { content: 'a2' }), sender.post(CH_B, { content: 'b2' })];
    const [a1, b1, a2, b2] = await Promise.all(all);
    expect(a1).toEqual({ status: 403, code: 50001, message: 'Error' });
    expect(a2).toEqual(a1);
    expect([b1, b2]).toEqual([{ id: expect.any(String) }, { id: expect.any(String) }]);
    expect(forbidden).toEqual([[CH, 50001]]);
    expect(drops).toEqual([]);
    expect(fake.requests.map((r) => r.body.content)).toEqual(['a1', 'b1', 'b2']);
  });

  it('10003 is reported to onForbidden with its code', async () => {
    fake.route('POST', POST, { status: 404, code: 10003 });
    expect(await make().post(CH, { content: 'x' })).toMatchObject({ status: 404, code: 10003 });
    expect(forbidden).toEqual([[CH, 10003]]);
  });

  for (const [status, code] of [[404, 10008], [400, 50083]] as const) {
    it(`${code} on an edit returns the code and drops nothing`, async () => {
      fake.route('PATCH', `${POST}/${MSG}`, { status, code, delayMs: 50 });
      make();
      const edit = sender.edit(CH, MSG, { content: 'x' });
      const next = sender.post(CH, { content: 'after' });
      expect(await edit).toEqual({ status, code, message: 'Error' });
      expect(await next).toEqual({ id: expect.any(String) });
      expect([forbidden, drops]).toEqual([[], []]);
    });
  }

  it('thread sends type 11; threadFrom, join and putCommands use their routes', async () => {
    make();
    const made = await sender.thread(CH, 'x'.repeat(130));
    const from = await sender.threadFrom(CH, MSG, 'from a message');
    const joined = await sender.join(MSG);
    const put = await sender.putCommands(APP_ID, '555555555555555555', [{ name: 'a', description: 'A' }]);
    expect([made, from, joined, put]).toEqual([{ id: expect.stringMatching(/^\d{18}$/) }, { id: MSG }, { id: '' }, { id: '' }]);
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `POST /channels/${CH}/threads`, `POST /channels/${CH}/messages/${MSG}/threads`,
      `PUT /channels/${MSG}/thread-members/@me`, `PUT /applications/${APP_ID}/guilds/555555555555555555/commands`,
    ]);
    expect(fake.requests[0].body).toEqual({ name: 'x'.repeat(100), type: 11, allowed_mentions: NONE });
    expect(fake.requests[1].body).toEqual({ name: 'from a message', allowed_mentions: NONE });
    expect(fake.requests[3].body).toEqual([{ name: 'a', description: 'A' }]);
  });

  it('a refused thread or command list comes back with its code and words', async () => {
    fake.route('POST', `/channels/${CH}/threads`, { status: 403, code: 50013, body: { message: 'no SECRET' } });
    expect(await make().thread(CH, 't')).toEqual({ status: 403, code: 50013, message: 'no [hidden]' });
    fake.route('PUT', `/applications/${APP_ID}/guilds/1/commands`, { status: 400, code: 50035 });
    expect(await sender.putCommands(APP_ID, '1', [])).toEqual({ status: 400, code: 50035, message: 'Error' });
    expect([forbidden, drops]).toEqual([[], []]);
  });

  it('getChannel gives parent_id and permission_overwrites', async () => {
    const permission_overwrites = [{ id: '1', type: 0, deny: '1024' }];
    fake.channel(CH, { type: 11, guild_id: '1', parent_id: CH_B, permission_overwrites });
    expect(await make().getChannel(CH)).toEqual({ status: 200, type: 11, guild_id: '1', parent_id: CH_B, permission_overwrites });
  });

  it('upload sends one file with payload_json, and again whole after a 500', async () => {
    fake.route('POST', POST, { status: 500 }, { body: { id: MSG } });
    expect(await make().upload(CH, 'shot.png', Buffer.from([0, 255, 13, 10, 7]), 'shot.png')).toEqual({ id: MSG });
    expect(fake.requests).toHaveLength(2);
    for (const r of fake.requests) {
      expect(r.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
      expect(r.body).toEqual({ payload: { content: 'shot.png', flags: 4, allowed_mentions: NONE, nonce: fake.requests[0].body.payload.nonce, enforce_nonce: true }, files: [{ name: 'shot.png', size: 5 }] });
      expect(r.buf.includes(Buffer.from([0, 255, 13, 10, 7]))).toBe(true);
    }
  });

  it('a 413 returns the status and gives onDrop with the channel', async () => {
    fake.route('POST', POST, { status: 413, code: 40005 });
    expect(await make().upload(CH, 'big.bin', Buffer.alloc(8), 'big.bin')).toMatchObject({ status: 413, code: 40005 });
    expect(drops).toHaveLength(1);
    expect(drops[0]).toContain('413');
    expect(dropped).toEqual([CH]);
  });

  it('every waiting caller gets an answer on a 401, on stop() and after it', async () => {
    fake.route('POST', POST, { status: 401, delayMs: 100 });
    make();
    const a = await Promise.all([sender.post(CH, { content: '1' }), sender.post(CH_B, { content: '2' })]);
    expect(a.map((r) => 'status' in r && r.status)).toEqual([401, 401]);
    expect(await sender.post(CH, { content: '3' })).toMatchObject({ status: 0 });

    await sender.stop();
    fatals.length = 0;
    fake.route('POST', POST, { delayMs: 200 });
    make();
    const waiting = [sender.post(CH, { content: '1' }), sender.post(CH_B, { content: '2' }), sender.post(CH_B, { content: '3' })];
    await sleep(50);
    await sender.stop();
    expect((await Promise.all(waiting)).map((r) => 'status' in r && r.status)).toEqual([0, 0, 0]);
    expect(dropped).toEqual([CH, CH_B]); // one note per channel
    expect(await sender.callback(IID, 'itok', { type: 6 })).toMatchObject({ status: 0 });
  });
});
