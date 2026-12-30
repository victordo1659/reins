// W34 K0a: what the engine's final error carries for a fallback (cls, status, partial, why, resetMs) and the wires that feed it.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import { classify, fallbackWhy, resetMsOf } from '../src/loop/retry.js';
import type { ModelRequest, WireEvent } from '../src/loop/types.js';
import type { EngineHost, Mods, Protocol, ProviderManifest } from '../src/mods/types.js';
import { Redactor, redactCut, setKey } from '../src/secrets.js';
import { makeSend, ProviderError } from '../src/send.js';
import { startFakeProvider, type FakeReply } from './fake-provider.js';
import { loopTmp, rig, type Rig } from './loop-harness.js';
import { tempHome } from './mods-harness.js';

const rigs: Rig[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const r of rigs.splice(0)) await r.cleanup();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const make = async () => {
  const r = await rig('anthropic-messages');
  rigs.push(r);
  return r;
};
const tmp = () => {
  const d = loopTmp('reins-fbc-');
  dirs.push(d);
  return d;
};
const caught = (p: Promise<unknown>) => p.then(() => undefined, (e: unknown) => e as Error & Record<string, unknown>);
const pe = (status: number, body: string, retryAfter?: string) => new ProviderError(`Fake answered ${status}: ${body}`, status, retryAfter);
const stream = (...frames: string[]): FakeReply => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: frames.join('') });
const READ = { toolCalls: [{ id: 'c1', name: 'Read', args: JSON.stringify({ file_path: 'reins-no-such-file.txt' }) }] };

describe('fallbackWhy', () => {
  it('a plan limit is limit; 429 is rate; 529, 503 and a 500 that says Overloaded are overloaded; a plain 500 is none', () => {
    expect(fallbackWhy(pe(429, '{"error":{"type":"usage_limit_reached"}}'))).toBe('limit');
    expect(fallbackWhy(pe(429, 'slow down'))).toBe('rate');
    expect(fallbackWhy(pe(529, 'x'))).toBe('overloaded');
    expect(fallbackWhy(pe(503, 'x'))).toBe('overloaded');
    expect(fallbackWhy(pe(500, 'Overloaded'))).toBe('overloaded');
    expect(fallbackWhy(pe(500, 'boom'))).toBeUndefined();
  });
  it('auth, notFound, bad, context and network never fall back', () => {
    for (const e of [pe(401, 'x'), pe(404, 'x'), pe(400, 'x'), pe(400, 'prompt is too long'), new Error('socket hang up')]) expect(fallbackWhy(e), String(e.message)).toBeUndefined();
  });
});

describe('resetMsOf', () => {
  it('reads the body with no 60 s cap', () => {
    expect(resetMsOf(pe(429, JSON.stringify({ error: { type: 'usage_limit_reached', resets_in_seconds: 18000 } })))).toBe(18_000_000);
    expect(resetMsOf(Object.assign(new Error('x'), { resets_in_seconds: 18000 }))).toBe(18_000_000);
  });
  it('reads resets_at as seconds and as an ISO date, and retry_after', () => {
    expect(resetMsOf(pe(429, JSON.stringify({ resets_at: 1_000_000 + 7200 })), 1_000_000_000)).toBe(7_200_000);
    expect(resetMsOf(Object.assign(new Error('x'), { resets_at: '2026-01-01T02:00:00Z' }), Date.parse('2026-01-01T00:00:00Z'))).toBe(7_200_000);
    expect(resetMsOf(Object.assign(new Error('x'), { retry_after: 3600 }))).toBe(3_600_000);
  });
  it('the Retry-After header comes first, as seconds or a date, uncapped', () => {
    expect(resetMsOf(pe(429, '{"resets_in_seconds":5}', '7200'))).toBe(7_200_000);
    expect(resetMsOf(pe(429, 'x', 'Thu, 01 Jan 2026 02:00:00 GMT'), Date.parse('2026-01-01T00:00:00Z'))).toBe(7_200_000);
  });
  it('nothing readable is undefined', () => {
    expect(resetMsOf(pe(429, 'no json here'))).toBeUndefined();
    expect(resetMsOf(undefined)).toBeUndefined();
  });
});

describe('the engine final error', () => {
  it('a 429 usage limit carries cls, status, why and the reset, and the words say when', async () => {
    const r = await make();
    r.push({ status: 429, body: JSON.stringify({ error: { type: 'usage_limit_reached', message: 'plan limit', resets_in_seconds: 18000 } }) });
    const s = await r.open({ cwd: tmp() });
    const e = (await caught(s.turn('go')))!;
    expect(e.message).toMatch(/^Fake says your plan's usage limit is reached\. It resets /);
    expect([e.cls, e.status, e.why, e.resetMs, e.partial]).toEqual(['limit', 429, 'limit', 18_000_000, false]);
  });

  it('a Messages stream that ends in overloaded_error is a 529 server error, not the network', async () => {
    const r = await make();
    const frame = 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n';
    r.push(stream(frame), stream(frame), stream(frame), stream(frame));
    const s = await r.open({ cwd: tmp() });
    const e = (await caught(s.turn('go')))!;
    expect([e.cls, e.status, e.why]).toEqual(['server', 529, 'overloaded']);
    expect(r.fake.requests).toHaveLength(4);
  });

  it('the error of a turn that spent before it failed carries that spend once (P2)', async () => {
    const r = await make();
    const frame = 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n';
    r.push(READ, stream(frame), stream(frame), stream(frame), stream(frame));
    const s = await r.open({ cwd: tmp() });
    const e = (await caught(s.turn('go')))!;
    const paid = e.paid as { cost?: number; unknownCost?: boolean };
    expect(e.partial).toBe(true);
    expect(paid.cost).toBeGreaterThan(0); // the finished Read call; the dropped one is unknown
    expect(paid.unknownCost).toBe(true);
    // the same engine goes on: the next turn does not charge the Read call again
    r.push({ text: 'done' });
    expect((await s.turn('go on')).cost ?? 0).toBeLessThanOrEqual(paid.cost!);
  });

  it('an in-stream rate_limit_error is a 429 and keeps its reset field: an hour away is the plan limit, tried once', async () => {
    const r = await make();
    const frame = 'event: error\ndata: {"type":"error","error":{"type":"rate_limit_error","message":"slow","retry_after":3600}}\n\n';
    r.push(stream(frame), stream(frame), stream(frame), stream(frame));
    const e = (await caught((await r.open({ cwd: tmp() })).turn('go')))!;
    expect([e.cls, e.status, e.resetMs]).toEqual(['limit', 429, 3_600_000]);
    expect(r.fake.requests).toHaveLength(1);
  });

  it('partial is true once a call of the turn finished, false before', async () => {
    const r = await make();
    const dir = tmp();
    const bad = { status: 400, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'nope' } }) };
    r.push(bad);
    const first = (await caught((await r.open({ cwd: dir })).turn('go')))!;
    expect([first.cls, first.partial]).toEqual(['bad', false]);
    r.push(READ, bad);
    const second = (await caught((await r.open({ cwd: dir })).turn('go')))!;
    expect([second.cls, second.partial]).toEqual(['bad', true]);
  });
});

describe('the Responses wire keeps the reset fields of a failed response', () => {
  let home: ReturnType<typeof tempHome>;
  let fake: Awaited<ReturnType<typeof startFakeProvider>>;
  let mods: Mods;
  beforeEach(async () => {
    home = tempHome();
    fake = await startFakeProvider();
    setKey(home.home, 'p', 'sk-test-0123456789abcdef');
    mods = await startMods({ dir: home.home, env: {} });
  });
  afterEach(async () => {
    mods.dispose();
    await fake.close();
    home.cleanup();
  });
  const sse = (type: string, o: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`;

  it('resets_in_seconds on response.failed is 18,000,000 ms on the thrown error', async () => {
    const p: ProviderManifest = { reins: 1, id: 'p', kind: 'provider', version: '1', label: 'Fake', protocol: 'openai-responses', baseUrl: `${fake.url}/codex`, auth: { style: 'bearer', keyEnv: ['P_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm' }] };
    const redactor = new Redactor({ home: home.home, env: {}, keyEnvNames: () => ['P_API_KEY'] });
    const send = makeSend({ secrets: () => new Map([['p', 'sk-test-0123456789abcdef']]), env: {}, redactor, consent: () => true, fetch });
    const h: EngineHost = { env: {}, home: home.home, onApprove: async () => ({ behavior: 'allow' }), onLive: () => {}, send, redact: (t: string, max?: number) => redactCut(redactor, t, max) };
    fake.push(stream(sse('response.failed', { response: { status: 'failed', error: { code: 'usage_limit_reached', message: 'limit', resets_in_seconds: 18000 } } })));
    const wire = (mods.registry.get<Protocol>('protocol-impl', 'openai-responses') as Protocol).wire;
    const req: ModelRequest = { model: 'm', system: 's', messages: [{ role: 'user', blocks: [{ type: 'text', text: 'hi' }] }] };
    const out: WireEvent[] = [];
    const e = await caught((async () => { for await (const x of wire.call(req, p, h, new AbortController().signal)) out.push(x); })());
    expect(classify(e)).toBe('limit');
    expect(resetMsOf(e)).toBe(18_000_000);
    expect(fallbackWhy(e)).toBe('limit');
  });
});

describe('the answers P0 recorded', () => {
  const dir = path.join(import.meta.dirname, 'fixtures', 'limits');
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/).filter((l) => !l.startsWith('#')).join('\n').trim();
  /** A saved HTTP answer: status line, headers, a blank line, the body. */
  const http = (f: string) => {
    const [head = '', ...rest] = read(f).split(/\n\n/);
    const lines = head.split('\n');
    return { status: Number(/ (\d{3})/.exec(lines[0]!)![1]), retryAfter: lines.find((l) => l.startsWith('retry-after:'))?.slice(12).trim(), body: rest.join('\n\n') };
  };
  it('the Anthropic 429 is a rate limit with Retry-After 30 s', () => {
    const a = http('anthropic-429.txt');
    const e = pe(a.status, a.body, a.retryAfter);
    expect([fallbackWhy(e), resetMsOf(e)]).toEqual(['rate', 30_000]);
  });
  it('the Anthropic 529 is overloaded', () => {
    const a = http('anthropic-529.txt');
    expect(fallbackWhy(pe(a.status, a.body))).toBe('overloaded');
  });
  it('the ChatGPT 429 is a plan limit that resets in 18,000 s', () => {
    const a = http('chatgpt-429-usage-limit.txt');
    const e = pe(a.status, a.body);
    expect([classify(e), fallbackWhy(e), resetMsOf(e, 1_796_828_400_000 - 18_000_000)]).toEqual(['limit', 'limit', 18_000_000]);
  });
  it('the Anthropic stream error ends as a 529 through the engine', async () => {
    const r = await make();
    const frame = `${read('anthropic-stream-overloaded.sse')}\n\n`;
    r.push(stream(frame), stream(frame), stream(frame), stream(frame));
    const e = (await caught((await r.open({ cwd: tmp() })).turn('go')))!;
    expect([e.cls, e.status, e.why]).toEqual(['server', 529, 'overloaded']);
  });
});