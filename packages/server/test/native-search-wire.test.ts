// W33 K2: native search on the wire. `native: 'search'` adds the provider's `nativeSearch.tool` to the request (both wires, and through the loop engine's
// open option), the price of each search counts in the cost, the result blocks come back as `sources`, and a `pause_turn` ends the call as an error.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModelRequest, WireEvent } from '../src/loop/types.js';
import { startMods } from '../src/engines.js';
import type { Mods, Protocol, ProviderManifest, Wire } from '../src/mods/types.js';
import { Redactor, redactCut, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startFakeProvider } from './fake-provider.js';
import { rig, type Rig } from './loop-harness.js';
import { tempHome } from './mods-harness.js';

const KEY = 'sk-test-0123456789abcdef';
const CLAUDE_TOOL = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
const GPT_TOOL = { type: 'web_search' };
const sse = (events: Array<[string, object]>) => events.map(([t, o]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...o })}\n\n`).join('');

const RESULT_BLOCK = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://a.test/x', title: 'A', encrypted_content: 'zz' }] };
/** A Messages stream with a search: server_tool_use, its result block, then the text; `stop` is the reason the message ends for. */
const messagesSearch = (stop = 'end_turn', searches = 2) => sse([
  ['message_start', { message: { id: 'm1', usage: { input_tokens: 10, output_tokens: 1 } } }],
  ['content_block_start', { index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} } }],
  ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":"node 24"}' } }],
  ['content_block_stop', { index: 0 }],
  ['content_block_start', { index: 1, content_block: RESULT_BLOCK }],
  ['content_block_stop', { index: 1 }],
  ['content_block_start', { index: 2, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { index: 2, delta: { type: 'text_delta', text: 'Node 24 | https://a.test/x | out' } }],
  ['content_block_stop', { index: 2 }],
  ['message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 5, server_tool_use: { web_search_requests: searches } } }],
  ['message_stop', {}],
]);

const CALL_ITEM = { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', query: 'node 24', sources: [{ type: 'url', url: 'https://a.test/x' }] } };
const responsesSearch = () => sse([
  ['response.output_item.done', { output_index: 0, item: CALL_ITEM }],
  ['response.output_text.delta', { output_index: 1, delta: 'Node 24 | https://a.test/x | out' }],
  ['response.completed', { response: { status: 'completed', usage: { input_tokens: 10, output_tokens: 5 } } }],
]);

type Fake = Awaited<ReturnType<typeof startFakeProvider>>;
let home: ReturnType<typeof tempHome>;
let fake: Fake;
let mods: Mods;
beforeEach(async () => {
  home = tempHome();
  fake = await startFakeProvider();
  setKey(home.home, 'p', KEY);
  mods = await startMods({ dir: home.home, env: {} });
});
afterEach(async () => {
  mods.dispose();
  await fake.close();
  home.cleanup();
});

const wireOf = (id: string) => (mods.registry.get<Protocol>('protocol-impl', id) as Protocol).wire;
const manifest = (protocol: string, over: Partial<ProviderManifest> = {}): ProviderManifest => ({
  reins: 1, id: 'p', kind: 'provider', version: '1', label: 'Fake', protocol, baseUrl: fake.url,
  auth: { style: 'header', header: 'x-api-key', keyEnv: ['P_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm' }], ...over,
} as ProviderManifest);
function host() {
  const redactor = new Redactor({ home: home.home, env: {}, keyEnvNames: () => ['P_API_KEY'] });
  const send = makeSend({ secrets: () => new Map([['p', KEY]]), env: {}, redactor, consent: () => true });
  return { env: {}, home: home.home, onApprove: async () => ({ behavior: 'allow' as const }), onLive: () => {}, send, redact: (t: string, max?: number) => redactCut(redactor, t, max) };
}
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({ model: 'm', system: 'be brief', messages: [{ role: 'user', blocks: [{ type: 'text', text: 'hi' }] }], ...over });
async function run(wire: Wire, r: ModelRequest, p: ProviderManifest): Promise<WireEvent[]> {
  const out: WireEvent[] = [];
  for await (const e of wire.call(r, p, host(), new AbortController().signal)) out.push(e);
  return out;
}
const tool = { name: 'T', description: 'd', schema: { type: 'object' } };

describe.each([
  ['anthropic-messages', CLAUDE_TOOL, () => messagesSearch()],
  ['openai-responses', GPT_TOOL, () => responsesSearch()],
] as const)('%s', (protocol, nativeTool, reply) => {
  const p = (over: Partial<ProviderManifest> = {}) => manifest(protocol, { nativeSearch: { tool: nativeTool, usdPerCall: 0.01 }, ...over } as Partial<ProviderManifest>);

  it('native: "search" appends the provider\'s tool, after the request\'s own tools', async () => {
    fake.push({ body: reply() });
    await run(wireOf(protocol), req({ native: 'search', tools: [tool] }), p());
    const tools = fake.requests[0]!.body.tools;
    expect(tools).toHaveLength(2);
    expect(tools[1]).toEqual(nativeTool);
    expect(tools[0].name).toBe('T');
  });

  it('without native the tool is not sent, even when the manifest has it', async () => {
    fake.push({ body: reply() });
    await run(wireOf(protocol), req({ tools: [tool] }), p());
    expect(fake.requests[0]!.body.tools).toHaveLength(1);
    fake.push({ body: reply() });
    await run(wireOf(protocol), req(), p());
    expect(fake.requests[1]!.body.tools).toBeUndefined();
  });

  it('a provider with no nativeSearch refuses with its words and sends nothing', async () => {
    await expect(run(wireOf(protocol), req({ native: 'search' }), manifest(protocol))).rejects.toThrow('This provider has no native search.');
    expect(fake.requests).toHaveLength(0);
  });

  it('the price of each search is on the usage event, and the result blocks are on done', async () => {
    fake.push({ body: reply() });
    const ev = await run(wireOf(protocol), req({ native: 'search' }), p());
    const usage = ev.find((e) => e.type === 'usage') as Extract<WireEvent, { type: 'usage' }>;
    expect(usage.extraUsd).toBeCloseTo(protocol === 'anthropic-messages' ? 0.02 : 0.01);
    const done = ev.find((e) => e.type === 'done') as Extract<WireEvent, { type: 'done' }>;
    expect(done.sources).toHaveLength(1);
    expect(JSON.stringify(done.sources)).toContain('https://a.test/x');
    expect(ev.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('')).toBe('Node 24 | https://a.test/x | out');
  });

  it('a free search (usdPerCall 0) adds no price', async () => {
    fake.push({ body: reply() });
    const ev = await run(wireOf(protocol), req({ native: 'search' }), p({ nativeSearch: { tool: nativeTool, usdPerCall: 0 } } as Partial<ProviderManifest>));
    expect((ev.find((e) => e.type === 'usage') as Extract<WireEvent, { type: 'usage' }>).extraUsd).toBeUndefined();
  });
});

describe('Messages: pause_turn', () => {
  it('ends a native call as an error with the words, and sends nothing after', async () => {
    fake.push({ body: messagesSearch('pause_turn') });
    await expect(run(wireOf('anthropic-messages'), req({ native: 'search' }), manifest('anthropic-messages', { nativeSearch: { tool: CLAUDE_TOOL } } as Partial<ProviderManifest>))).rejects.toThrow('The search did not finish.');
  });

  it('is an ordinary stop for a call that did not ask for native search', async () => {
    fake.push({ body: messagesSearch('pause_turn') });
    const ev = await run(wireOf('anthropic-messages'), req(), manifest('anthropic-messages'));
    expect((ev.find((e) => e.type === 'done') as Extract<WireEvent, { type: 'done' }>).stop).toBe('pause_turn');
  });
});

describe('the loop engine', () => {
  let r: Rig;
  afterEach(async () => { await r.cleanup(); });

  it('copies the open option to every request, adds the search price to the cost, and returns the sources', async () => {
    r = await rig('anthropic-messages', { manifest: { nativeSearch: { tool: CLAUDE_TOOL, usdPerCall: 0.01 } } as Partial<ProviderManifest> });
    r.push({ body: messagesSearch() });
    const s = await r.open({ native: 'search' } as never);
    const out = await s.turn('search node 24');
    expect(r.fake.requests[0]!.body.tools).toContainEqual(CLAUDE_TOOL);
    // 10 input at 1, 5 output at 2 (USD per million), and 2 searches at 0.01
    expect(out.cost).toBeCloseTo((10 * 1 + 5 * 2) / 1e6 + 0.02, 9);
    expect((out as { sources?: unknown[] }).sources).toHaveLength(1);
  });

  it('without the option no tool is sent and the result has no sources', async () => {
    r = await rig('anthropic-messages', { manifest: { nativeSearch: { tool: CLAUDE_TOOL, usdPerCall: 0.01 } } as Partial<ProviderManifest> });
    r.push({ text: 'plain' });
    const out = await (await r.open()).turn('hi');
    expect(r.fake.requests[0]!.body.tools).not.toContainEqual(CLAUDE_TOOL);
    expect((out as { sources?: unknown[] }).sources).toBeUndefined();
  });
});
