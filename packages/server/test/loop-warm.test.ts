// The provider forgets a cached prompt 5 minutes after its last use: while a tool works longer, the loop sends the last request again for 0 tokens.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Usage, WireEvent } from '../src/loop/types.js';
import type { EngineHost, LoadedMod, ProviderManifest, Wire } from '../src/mods/types.js';
import { MISSING, rig, type Rig } from './loop-harness.js';

const rigs: Rig[] = [];
afterEach(async () => { vi.useRealTimers(); for (const r of rigs.splice(0)) await r.cleanup(); });

const realTimeout = setTimeout;
const MIN = 60_000;
const big: Usage = { input: 10, output: 5, cacheRead: 100_000, cacheWrite: 1000, reasoning: 0 };
const HIT: Usage = { input: 0, output: 0, cacheRead: 101_000, cacheWrite: 0, reasoning: 0 };

/** One turn: a tool that works for `minutes`, then the reply. `warm` answers each ping. */
async function turn(minutes: number, o: { usage?: Usage; keepWarm?: boolean; warm?: () => Promise<Usage>; tools?: number } = {}) {
  const calls: unknown[] = [];
  const pings: Array<{ req: unknown; at: number }> = [];
  const tools = o.tools ?? 1;
  const wire: Wire = {
    async *call(req): AsyncIterable<WireEvent> {
      calls.push(req.messages);
      if (calls.length <= tools) yield { type: 'tool_call', id: `c${calls.length}`, name: 'Read', args: JSON.stringify({ file_path: MISSING }) };
      else yield { type: 'text', text: 'done' };
      yield { type: 'usage', usage: o.usage ?? big };
      yield { type: 'done' };
    },
    warm: (req) => { pings.push({ req: req.messages, at: Date.now() }); return o.warm ? o.warm() : Promise.resolve(HIT); },
  };
  const r = await rig('anthropic-messages', {
    wire, manifest: { keepWarm: o.keepWarm ?? true },
    host: { preTool: () => new Promise<undefined>((ok) => { setTimeout(() => ok(undefined), minutes * MIN); }) },
  });
  rigs.push(r);
  const s = await r.open();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const t = s.turn('hi');
  let over = false;
  void t.finally(() => { over = true; });
  // Second by second, with room for the real file reads in between: the next tool's wait starts only after them.
  while (!over) { await vi.advanceTimersByTimeAsync(MIN / 4); await new Promise((ok) => realTimeout(ok, 5)); }
  const out = await t;
  const after = pings.length;
  await vi.advanceTimersByTimeAsync(30 * MIN);
  expect(pings.length, 'a ping after the turn').toBe(after);
  return { out, calls, pings };
}

describe('keeping the cache alive while a tool works', () => {
  it('sends the same request again every 4.5 minutes, and stops with the turn', async () => {
    const r = await turn(15);
    expect(r.out.text).toBe('done');
    expect(r.pings).toHaveLength(3);
    for (const p of r.pings) expect(p.req).toEqual(r.calls[0]);
    expect(r.calls).toHaveLength(2);
  });
  it('a quick tool, a small prompt and a provider without the flag send none', async () => {
    expect((await turn(4)).pings).toHaveLength(0);
    expect((await turn(15, { usage: { ...big, cacheRead: 5000 } })).pings).toHaveLength(0);
    expect((await turn(15, { keepWarm: false })).pings).toHaveLength(0);
  });
  it('gives up after 8 in one wait', async () => {
    expect((await turn(120)).pings).toHaveLength(8);
  });
  it('a refusal, or a cache that was gone, ends it for the chat, and the turn goes on', async () => {
    const no = await turn(15, { tools: 2, warm: () => Promise.reject(new Error('400')) });
    expect([no.pings.length, no.out.text]).toEqual([1, 'done']);
    expect((await turn(15, { tools: 2, warm: () => Promise.resolve({ ...HIT, cacheRead: 0, cacheWrite: 101_000 }) })).pings).toHaveLength(1);
  });

  it('on the wire: the same body for 0 tokens and no stream', async () => {
    const r = await rig('anthropic-messages', {});
    rigs.push(r);
    const bodies: Array<Record<string, unknown>> = [];
    const send = (async (_p: unknown, _u: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ usage: { input_tokens: 3, output_tokens: 0, cache_read_input_tokens: 900, cache_creation_input_tokens: 4 } })); }) as unknown as EngineHost['send'];
    const p = r.mods.registry.get<LoadedMod>('provider', 'claude-sub')!.manifest as ProviderManifest;
    expect(p.keepWarm).toBe(true);
    const req = { model: 'claude-opus-5-6', system: 'S', messages: [{ role: 'user' as const, blocks: [{ type: 'text' as const, text: 'hi' }] }] };
    expect(await r.wire.warm!(req as never, p, { send } as never, new AbortController().signal)).toEqual({ input: 3, output: 0, cacheRead: 900, cacheWrite: 4, reasoning: 0 });
    expect(bodies[0]).toMatchObject({ max_tokens: 0 });
    expect(bodies[0]).not.toHaveProperty('stream');
    expect(JSON.stringify(bodies[0])).toContain('cache_control');
  });
});
