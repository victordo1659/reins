// W35 K0b2: native image on the Responses wire. `native: 'image'` adds the provider's `nativeImage.tool` and forces it, the
// image_generation_call items come back whole in `sources` (not counted in the extra cap), partial images are skipped, usdPerCall is extraUsd.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModelRequest, WireEvent } from '../src/loop/types.js';
import { startMods } from '../src/engines.js';
import type { Mods, Protocol, ProviderManifest, Wire } from '../src/mods/types.js';
import { Redactor, redactCut, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startFakeProvider } from './fake-provider.js';
import { tempHome } from './mods-harness.js';

const KEY = 'sk-test-0123456789abcdef';
const IMG = { type: 'image_generation' };
const sse = (events: Array<[string, object]>) => events.map(([t, o]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...o })}\n\n`).join('');
/** A reply with a 3 MB picture (as base64) and, before it, a partial image event. */
const B64 = 'A'.repeat(3 * 1024 * 1024);
const reply = (items = 1) => sse([
  ['response.image_generation_call.partial_image', { output_index: 0, partial_image_b64: 'PARTIAL' }],
  ...Array.from({ length: items }, (_, i): [string, object] => ['response.output_item.done', { output_index: i, item: { type: 'image_generation_call', id: `ig_${i}`, status: 'completed', result: B64 } }]),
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

const wire = () => (mods.registry.get<Protocol>('protocol-impl', 'openai-responses') as Protocol).wire as Wire;
const manifest = (over: Partial<ProviderManifest> = {}): ProviderManifest => ({
  reins: 1, id: 'p', kind: 'provider', version: '1', label: 'Fake', protocol: 'openai-responses', baseUrl: fake.url,
  auth: { style: 'header', header: 'x-api-key', keyEnv: ['P_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm' }], ...over,
} as ProviderManifest);
function host() {
  const redactor = new Redactor({ home: home.home, env: {}, keyEnvNames: () => ['P_API_KEY'] });
  const send = makeSend({ secrets: () => new Map([['p', KEY]]), env: {}, redactor, consent: () => true });
  return { env: {}, home: home.home, onApprove: async () => ({ behavior: 'allow' as const }), onLive: () => {}, send, redact: (t: string, max?: number) => redactCut(redactor, t, max) };
}
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({ model: 'm', system: 'be brief', messages: [{ role: 'user', blocks: [{ type: 'text', text: 'a bike' }] }], ...over });
async function run(r: ModelRequest, p: ProviderManifest): Promise<WireEvent[]> {
  const out: WireEvent[] = [];
  for await (const e of wire().call(r, p, host(), new AbortController().signal)) out.push(e);
  return out;
}

describe('native image on the Responses wire', () => {
  it('adds the tool and forces it', async () => {
    fake.push({ body: reply() });
    await run(req({ native: 'image' }), manifest({ nativeImage: { tool: IMG } } as Partial<ProviderManifest>));
    const b = fake.requests[0]!.body;
    expect(b.tools).toEqual([IMG]);
    expect(b.tool_choice).toEqual({ type: 'image_generation' });
  });

  it('a provider with no nativeImage is refused with words', async () => {
    await expect(run(req({ native: 'image' }), manifest())).rejects.toThrow('This provider has no native image tool.');
  });

  it('a 3 MB result comes back whole in sources, partial images are skipped, usdPerCall is extraUsd', async () => {
    fake.push({ body: reply(2) });
    const ev = await run(req({ native: 'image' }), manifest({ nativeImage: { tool: IMG, usdPerCall: 0.04 } } as Partial<ProviderManifest>));
    const done = ev.find((e) => e.type === 'done') as { sources?: Array<{ result: string }> };
    expect(done.sources).toHaveLength(2);
    expect(done.sources![0]!.result).toBe(B64);
    expect(ev.find((e) => e.type === 'usage')).toMatchObject({ extraUsd: 0.08 });
  });

  it('a search body is the same with a nativeImage on the manifest, and an image tool is never sent without native', async () => {
    const p = manifest({ nativeImage: { tool: IMG }, nativeSearch: { tool: { type: 'web_search' } } } as Partial<ProviderManifest>);
    fake.push({ body: reply() });
    await run(req({ native: 'search' }), p);
    fake.push({ body: reply() });
    await run(req(), p);
    expect(fake.requests[0]!.body.tools).toEqual([{ type: 'web_search' }]);
    expect(fake.requests[0]!.body.include).toEqual(['reasoning.encrypted_content', 'web_search_call.action.sources']);
    expect(fake.requests[0]!.body).not.toHaveProperty('tool_choice');
    expect(fake.requests[1]!.body.tools).toBeUndefined();
  });
});
