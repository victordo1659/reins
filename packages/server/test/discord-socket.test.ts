// The no-credentials protocol probe: Node's global WebSocket against the loopback fake. Pins the facts the gateway client rests on.
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeDiscord, type FakeDiscord } from './fake-discord.js';

let fake: FakeDiscord | undefined;
afterEach(async () => { await fake?.stop(); fake = undefined; });

const open = (url: string) => new Promise<WebSocket>((resolve, reject) => {
  const ws = new WebSocket(url);
  ws.addEventListener('open', () => resolve(ws));
  ws.addEventListener('error', () => reject(new Error('socket failed to open')));
});
const next = <T>(ws: WebSocket, type: string) => new Promise<T>((resolve) => ws.addEventListener(type, (e) => resolve(e as T), { once: true }));

describe('discord socket probe (loopback only)', () => {
  it('a text frame arrives as a string', async () => {
    fake = await startFakeDiscord({ autoHello: false });
    const ws = await open(fake.gatewayUrl);
    const msg = next<MessageEvent>(ws, 'message');
    fake.hello(41250);
    const e = await msg;
    expect(typeof e.data).toBe('string');
    expect(JSON.parse(e.data)).toEqual({ op: 10, d: { heartbeat_interval: 41250 } });
    ws.close();
  });

  it('send(string) arrives masked and whole', async () => {
    fake = await startFakeDiscord();
    const ws = await open(fake.gatewayUrl);
    ws.send(JSON.stringify({ op: 1, d: null }));
    const f = await fake.waitFrame(1);
    expect(f.masked).toBe(true);
    expect(f.json).toEqual({ op: 1, d: null });
    const big = 'x'.repeat(70000); // the 64-bit length path
    ws.send(JSON.stringify({ op: 2, d: big }));
    expect((await fake.waitFrame(2)).json.d).toBe(big);
    ws.close();
  });

  it('a server close 4004 with a reason reaches close with that code and reason', async () => {
    fake = await startFakeDiscord();
    const ws = await open(fake.gatewayUrl);
    const closed = next<{ code: number; reason: string }>(ws, 'close');
    fake.close(4004, 'Authentication failed.');
    const e = await closed;
    expect(e.code).toBe(4004);
    expect(e.reason).toBe('Authentication failed.');
  });

  it('a dropped TCP socket gives code 1006', async () => {
    fake = await startFakeDiscord();
    const ws = await open(fake.gatewayUrl);
    const closed = next<{ code: number; reason: string }>(ws, 'close');
    fake.drop();
    expect((await closed).code).toBe(1006);
  });

  it('REST: records the request and answers the scripted channel', async () => {
    fake = await startFakeDiscord();
    fake.channel('123456789012345678', { type: 12, guild_id: '223456789012345678' });
    fake.route('POST', '/channels/1/messages', { status: 429, headers: { 'retry-after': '1' }, body: { retry_after: 1, global: false } });
    const r = await fetch(`${fake.apiUrl}/channels/123456789012345678`, { headers: { authorization: 'Bot t' } });
    expect(await r.json()).toMatchObject({ type: 12, guild_id: '223456789012345678' });
    const p = await fetch(`${fake.apiUrl}/channels/1/messages`, { method: 'POST', body: JSON.stringify({ content: 'hi' }) });
    expect(p.status).toBe(429);
    expect(fake.requests.map((q) => [q.method, q.path])).toEqual([['GET', '/channels/123456789012345678'], ['POST', '/channels/1/messages']]);
    expect(fake.requests[0].headers.authorization).toBe('Bot t');
    expect(fake.requests[1].body).toEqual({ content: 'hi' });
  });

  it('Resume replays what was missed, then RESUMED', async () => {
    fake = await startFakeDiscord();
    const ws = await open(fake.gatewayUrl);
    fake.dispatch('MESSAGE_CREATE', { id: '1' }); // s 1, seen
    fake.miss('MESSAGE_CREATE', { id: '2' }); // s 2, missed
    const got: any[] = [];
    ws.addEventListener('message', (e) => got.push(JSON.parse(e.data)));
    ws.send(JSON.stringify({ op: 6, d: { token: 't', session_id: 'fake-session', seq: 1 } }));
    await fake.waitFrame(6);
    await new Promise((r) => setTimeout(r, 100));
    // s 1 came live; the replay is only s 2, then RESUMED
    expect(got.filter((g) => g.op === 0).map((g) => g.t + (g.d.id ?? ''))).toEqual(['MESSAGE_CREATE1', 'MESSAGE_CREATE2', 'RESUMED']);
    ws.close();
  });
});
