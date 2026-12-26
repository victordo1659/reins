// W36 T3: the gateway client against fake-discord on 127.0.0.1, with an injected clock. Nothing reaches the network.
import { afterEach, describe, expect, it } from 'vitest';
import { connectGateway, type GatewaySocket } from '../src/mods/discord/gateway.js';
import { startFakeDiscord, type FakeDiscord, type FakeDiscordOpts } from './fake-discord.js';

const TOKEN = 'tok-SECRET-0123456789abcdef';

const clock = () => {
  let now = 0;
  const q: Array<{ at: number; fn: () => void }> = [];
  const delays: number[] = [];
  return {
    delays,
    get pending() { return q.length; },
    after(fn: () => void, ms: number) {
      delays.push(ms);
      const t = { at: now + ms, fn };
      q.push(t);
      return () => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); };
    },
    tick(ms: number) {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        const t = q[0];
        if (!t || t.at > end) break;
        q.shift(); now = t.at; t.fn();
      }
      now = end;
    },
  };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => unknown, ms = 3000) {
  const t0 = Date.now();
  while (!f()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await sleep(10); }
}

class FakeWs extends EventTarget {
  sent: any[] = [];
  closed: number[] = [];
  readyState = 1;
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close(c?: number) { this.closed.push(c ?? 1005); this.readyState = 3; queueMicrotask(() => this.emit('close', { code: c })); }
  emit(type: string, init: object) { const e = new Event(type); Object.assign(e, init); this.dispatchEvent(e); }
  msg(o: object) { this.emit('message', { data: JSON.stringify(o) }); }
}

function harness(extra: Partial<Parameters<typeof connectGateway>[0]> = {}, goNow = true) {
  const clk = clock();
  const ready: any[] = [];
  const got: Array<[string, any]> = [];
  const states: Array<[string, string]> = [];
  const gos: Array<() => void> = [];
  const gw = connectGateway({
    token: TOKEN, url: 'ws://unused', after: clk.after, rand: () => 0.5,
    onReady: (u, go) => { ready.push(u); if (goNow) go(); else gos.push(go); },
    onDispatch: (t, d) => got.push([t, d]),
    onState: (s, w) => states.push([s, w]),
    ...extra,
  });
  return { clk, ready, got, states, gos, gw };
}

let fake: FakeDiscord | undefined;
let stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const s of stops) await s();
  stops = [];
  await fake?.stop();
  fake = undefined;
});

async function boot(fo: FakeDiscordOpts = {}, goNow = true) {
  fake = await startFakeDiscord({ user: { id: '42' }, heartbeatInterval: 1000, ...fo });
  const h = harness({ url: fake.gatewayUrl }, goNow);
  stops.push(() => h.gw.stop());
  return { fake, ...h };
}

describe('gateway protocol on fake-discord', () => {
  it('identifies at once with intents and properties; beats from interval * rand carry the last s; the token is only in Identify', async () => {
    const { fake, clk, ready } = await boot();
    const id = await fake.waitFrame(2);
    expect(fake.frames[0].json.op).toBe(2);
    expect(id.masked).toBe(true);
    expect(id.json.d.token).toBe(TOKEN);
    expect(id.json.d.intents).toBe(33281);
    expect(id.json.d.properties).toMatchObject({ browser: 'reins', device: 'reins' });
    expect(typeof id.json.d.properties.os).toBe('string');
    await until(() => ready.length === 1);
    expect(clk.delays).toContain(500); // 1000 * 0.5
    clk.tick(499);
    await sleep(50);
    expect(fake.framesOp(1)).toHaveLength(0);
    clk.tick(1);
    expect((await fake.waitFrame(1, 1)).json.d).toBe(1); // READY was s=1
    fake.dispatch('SOMETHING', {}); // s=2
    await sleep(50);
    clk.tick(1000);
    expect((await fake.waitFrame(1, 2)).json.d).toBe(2);
    for (const f of fake.frames) if (f.json.op !== 2) expect(f.raw).not.toContain(TOKEN);
    for (const u of fake.upgrades) expect(u.url).not.toContain(TOKEN);
  });

  it('an op 1 from Discord gets a beat at once', async () => {
    const { fake, ready } = await boot();
    await until(() => ready.length === 1);
    fake.heartbeatRequest();
    expect((await fake.waitFrame(1, 1)).json.d).toBe(1);
  });

  it('a missing ACK closes and resumes at resume_gateway_url with session_id and seq', async () => {
    const { fake, clk, ready, states } = await boot({ autoAck: false });
    await until(() => ready.length === 1);
    clk.tick(500); // first beat, never acked
    await fake.waitFrame(1, 1);
    expect(fake.connections).toBe(1);
    clk.tick(1000); // the next beat finds no ACK
    const r = await fake.waitFrame(6);
    expect(r.json.d).toEqual({ token: TOKEN, session_id: 'fake-session', seq: 1 });
    expect(fake.connections).toBe(2);
    expect(fake.upgrades[1].url).toContain('v=10');
    expect(ready).toHaveLength(1); // a resume is not a new READY
    expect(states.some(([s]) => s === 'connecting')).toBe(true);
  });

  it('op 7 resumes on a new socket', async () => {
    const { fake, ready } = await boot();
    await until(() => ready.length === 1);
    fake.op7();
    await fake.waitFrame(6);
    expect(fake.connections).toBe(2);
    expect(fake.framesOp(2)).toHaveLength(1);
  });

  it('op 9 true resumes', async () => {
    const { fake, ready } = await boot();
    await until(() => ready.length === 1);
    fake.op9(true);
    await fake.waitFrame(6);
    expect(fake.framesOp(2)).toHaveLength(1);
    expect(ready).toHaveLength(1);
  });

  it('a normal Resume: replayed events reach onDispatch in order, RESUMED, no new onReady', async () => {
    const { fake, clk, ready, got } = await boot();
    await until(() => ready.length === 1);
    fake.miss('MESSAGE_CREATE', { id: 'a' });
    fake.miss('MESSAGE_CREATE', { id: 'b' });
    fake.drop();
    await until(() => clk.delays.includes(1000));
    clk.tick(1000);
    await fake.waitFrame(6);
    await until(() => got.length === 2);
    expect(got.map(([, d]) => d.id)).toEqual(['a', 'b']);
    expect(ready).toHaveLength(1);
    expect(fake.framesOp(2)).toHaveLength(1);
  });

  it('op 9 false waits 1 to 5 s, Identifies, and onReady is called again', async () => {
    const { fake, clk, ready } = await boot({ heartbeatInterval: 100_000 }); // no beats while the clock runs
    await until(() => ready.length === 1);
    fake.op9(false);
    await until(() => clk.delays.includes(3000)); // 1000 + 0.5 * 4000
    clk.tick(2999);
    await sleep(80);
    expect(fake.framesOp(2)).toHaveLength(1);
    clk.tick(1);
    await fake.waitFrame(2, 2);
    await until(() => ready.length === 2);
    expect(fake.framesOp(6)).toHaveLength(0);
  });

  it.each([4000])('close %i resumes', async (code) => {
    const { fake, clk, ready } = await boot();
    await until(() => ready.length === 1);
    fake.close(code);
    await until(() => clk.delays.includes(1000));
    clk.tick(1000);
    await fake.waitFrame(6);
    expect(fake.framesOp(2)).toHaveLength(1);
  });

  it.each([4007, 4009])('close %i Identifies fresh', async (code) => {
    const { fake, clk, ready } = await boot();
    await until(() => ready.length === 1);
    fake.close(code);
    await until(() => clk.delays.includes(1000));
    clk.tick(1000);
    await fake.waitFrame(2, 2);
    await until(() => ready.length === 2);
    expect(fake.framesOp(6)).toHaveLength(0);
  });

  it.each([4004, 4010, 4011, 4012, 4013, 4014])('close %i stops for good with words and no new connection', async (code) => {
    const { fake, clk, ready, states } = await boot();
    await until(() => ready.length === 1);
    fake.close(code);
    await until(() => states.some(([s]) => s === 'stopped'));
    clk.tick(200_000);
    await sleep(100);
    expect(fake.connections).toBe(1);
    const words = states.find(([s]) => s === 'stopped')![1];
    expect(words.length).toBeGreaterThan(5);
    expect(JSON.stringify(states)).not.toContain(TOKEN);
  });

  it('a dispatch before go() is held and passed on after it, in order', async () => {
    const { fake, gos, got, ready } = await boot({}, false);
    await until(() => ready.length === 1);
    fake.dispatch('MESSAGE_CREATE', { id: 'a' });
    fake.dispatch('MESSAGE_CREATE', { id: 'b' });
    await sleep(100);
    expect(got).toEqual([]);
    gos[0]();
    expect(got.map(([, d]) => d.id)).toEqual(['a', 'b']);
    fake.dispatch('MESSAGE_CREATE', { id: 'c' });
    await until(() => got.length === 3);
    expect(got.map(([, d]) => d.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('gateway with a scripted socket', () => {
  const rig = (goNow = true) => {
    const socks: FakeWs[] = [];
    const urls: string[] = [];
    const h = harness({ open: (u) => { urls.push(u); const s = new FakeWs(); socks.push(s); return s as unknown as GatewaySocket; } }, goNow);
    stops.push(() => h.gw.stop());
    return { socks, urls, ...h };
  };
  const readyMsg = (s = 1) => ({ op: 0, s, t: 'READY', d: { user: { id: '42', bot: true }, session_id: 'sess', resume_gateway_url: 'wss://resume.invalid' } });

  it('events from a replaced socket are ignored', () => {
    const { socks, got, clk } = rig();
    const old = socks[0];
    old.msg({ op: 10, d: { heartbeat_interval: 1000 } });
    old.msg(readyMsg());
    old.msg({ op: 7 }); // replaced by a second socket
    expect(socks).toHaveLength(2);
    old.msg({ op: 0, s: 2, t: 'MESSAGE_CREATE', d: { id: 'late' } });
    old.emit('close', { code: 4004 });
    clk.tick(100_000);
    expect(got).toEqual([]);
    expect(socks).toHaveLength(2);
  });

  it('backs off 1, 2, 4 ... capped at 60 s, and after 10 failures in a row tries every 5 minutes until it connects', () => {
    const { socks, clk, states } = rig();
    for (let i = 0; i < 9; i++) {
      socks[i].emit('close', { code: 1006 });
      clk.tick(60_000);
      expect(socks).toHaveLength(i + 2);
    }
    expect(clk.delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
    socks[9].emit('close', { code: 1006 });
    expect(states.at(-1)).toEqual(['connecting', 'Discord cannot be reached. Trying again every 5 minutes.']);
    clk.tick(299_999);
    expect(socks).toHaveLength(10);
    clk.tick(1);
    expect(socks).toHaveLength(11);
    for (let i = 10; i < 40; i++) { socks[i].emit('close', { code: 1006 }); clk.tick(300_000); }
    expect(socks).toHaveLength(41);
    expect(states.some(([s]) => s === 'stopped')).toBe(false);
    socks[40].msg({ op: 10, d: { heartbeat_interval: 1000 } });
    socks[40].msg(readyMsg());
    expect(states.at(-1)![0]).toBe('ready');
    clk.delays.length = 0;
    socks[40].emit('close', { code: 1006 });
    expect(clk.delays).toEqual([1000]); // connected again: the quick tries come first once more
  });

  it('op 7 again and again slows to the 5 minute tries too, with one socket at a time', async () => {
    const { socks, clk } = rig();
    for (let i = 0; i < 9; i++) socks[i].msg({ op: 7 });
    expect(socks).toHaveLength(10);
    socks[9].msg({ op: 7 });
    await sleep(10); // the closed socket's own close event
    expect(clk.delays).toEqual([300_000]);
    clk.tick(300_000);
    expect(socks).toHaveLength(11);
  });

  it('READY resets the backoff', () => {
    const { socks, clk, urls } = rig();
    socks[0].emit('close', { code: 1006 });
    clk.tick(1000);
    socks[1].emit('close', { code: 1006 });
    clk.tick(2000);
    socks[2].msg({ op: 10, d: { heartbeat_interval: 1000 } });
    socks[2].msg(readyMsg());
    clk.delays.length = 0;
    socks[2].emit('close', { code: 1006 });
    expect(clk.delays).toEqual([1000]);
    clk.tick(1000);
    expect(urls[3]).toMatch(/^wss:\/\/resume\.invalid\/\?/);
    expect(urls[3]).toContain('v=10');
  });

  it('stop() sends close 1000, clears timers, and opens nothing again', async () => {
    const { socks, clk, gw } = rig();
    socks[0].msg({ op: 10, d: { heartbeat_interval: 1000 } });
    expect(clk.pending).toBeGreaterThan(0);
    const sentBefore = socks[0].sent.length;
    await gw.stop();
    expect(socks[0].closed).toEqual([1000]);
    expect(clk.pending).toBe(0);
    clk.tick(1_000_000);
    expect(socks[0].sent).toHaveLength(sentBefore);
    expect(socks).toHaveLength(1);
  });

  it('no thrown error or state word holds the token', async () => {
    const states: string[] = [];
    const clk = clock();
    connectGateway({
      token: TOKEN, url: 'wss://x.invalid', after: clk.after, rand: () => 0.5,
      open: (u) => { throw new Error(`cannot open ${u}`); },
      onReady: () => {}, onDispatch: () => {}, onState: (s, w) => states.push(`${s} ${w}`),
    });
    for (let i = 0; i < 12; i++) clk.tick(60_000);
    expect(states.join('|')).not.toContain(TOKEN);
    expect(states.join('|')).toContain('every 5 minutes');
  });
});
