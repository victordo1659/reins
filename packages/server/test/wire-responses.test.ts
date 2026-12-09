import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUNDLED_MODS, startMods } from '../src/engines.js';
import { classify, WORDS } from '../src/loop/retry.js';
import type { Block, ModelRequest, Msg, WireEvent } from '../src/loop/types.js';
import { mergeBodies } from '../src/loop/wire-util.js';
import type { EngineHost, Mods, Protocol, ProviderManifest, Wire } from '../src/mods/types.js';
import { Redactor, redactCut, setKey } from '../src/secrets.js';
import { makeSend } from '../src/send.js';
import { startFakeProvider, type FakeReply } from './fake-provider.js';
import { tempHome } from './mods-harness.js';

const KEY = 'sk-test-0123456789abcdef';
const enc = new TextEncoder();

type Fake = Awaited<ReturnType<typeof startFakeProvider>>;
let home: ReturnType<typeof tempHome>;
let a: Fake;
let mods: Mods;
let wire: Wire;

beforeEach(async () => {
  home = tempHome();
  a = await startFakeProvider();
  setKey(home.home, 'p', KEY);
  mods = await startMods({ dir: home.home, env: {} });
  wire = (mods.registry.get<Protocol>('protocol-impl', 'openai-responses') as Protocol).wire;
});
afterEach(async () => {
  mods.dispose();
  await a.close();
  home.cleanup();
});

const manifest = (over: Partial<ProviderManifest> = {}): ProviderManifest => ({
  reins: 1, id: 'p', kind: 'provider', version: '1', label: 'Fake', protocol: 'openai-responses', baseUrl: `${a.url}/codex`,
  auth: { style: 'bearer', keyEnv: ['P_API_KEY'] }, defaultModel: 'm', models: [{ id: 'm' }], ...over,
});

function host(): EngineHost {
  const redactor = new Redactor({ home: home.home, env: {}, keyEnvNames: () => ['P_API_KEY'] });
  const send = makeSend({ secrets: () => new Map([['p', KEY]]), env: {}, redactor, consent: () => true, fetch });
  return { env: {}, home: home.home, onApprove: async () => ({ behavior: 'allow' }), onLive: () => {}, send, redact: (t: string, max?: number) => redactCut(redactor, t, max) };
}

const user = (text: string): Msg => ({ role: 'user', blocks: [{ type: 'text', text }] });
const asst = (...blocks: Block[]): Msg => ({ role: 'assistant', blocks });
const result = (id: string, content: string): Msg => ({ role: 'user', blocks: [{ type: 'tool_result', id, content }] });
const call = (id: string, name = 'read_file', args: unknown = '{"path":"a"}'): Block => ({ type: 'tool_call', id, name, args });
const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({ model: 'm', system: 'be brief', messages: [user('hi')], ...over });
const tool = { name: 'read_file', description: 'Read a file.', schema: { type: 'object', properties: { path: { type: 'string' } } } };

async function run(r: ModelRequest = req(), p = manifest(), h = host(), signal = new AbortController().signal): Promise<WireEvent[]> {
  const out: WireEvent[] = [];
  for await (const e of wire.call(r, p, h, signal)) out.push(e);
  return out;
}
const failure = (r: ModelRequest = req()) => run(r).then(() => undefined, (e: Error) => e);
const types = (ev: WireEvent[]) => ev.map((e) => e.type);
const calls = (ev: WireEvent[]) => ev.filter((e): e is Extract<WireEvent, { type: 'tool_call' }> => e.type === 'tool_call');
const lastBody = () => a.requests.at(-1)!.body;

const sse = (type: string, o: object = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`;
const raw = (...frames: string[]): FakeReply => ({ body: frames.join(''), headers: { 'content-type': 'text/event-stream' } });
const completed = (usage: object = { input_tokens: 10, output_tokens: 5 }) => sse('response.completed', { response: { status: 'completed', usage } });

describe('the protocol is registered', () => {
  it('openai-responses is a bundled protocol with no problem, and its folder holds the file main names', () => {
    const m = mods.mods.find((x) => x.id === 'openai-responses')!;
    expect(m).toMatchObject({ kind: 'protocol', source: 'bundled', problems: [], hasCode: true });
    const dir = path.join(BUNDLED_MODS, 'openai-responses');
    const mj = JSON.parse(fs.readFileSync(path.join(dir, 'mod.json'), 'utf8')) as { main: string };
    expect(fs.existsSync(path.join(dir, mj.main.replace(/\.js$/, '.ts')))).toBe(true);
  });
});

describe('the request', () => {
  it('posts to {baseUrl}/responses with the key, instructions of system and tail, a plain user string, and a streamed body', async () => {
    a.push({ text: 'ok' });
    await run(req({ systemTail: 'nonce 1' }));
    const r = a.requests[0]!;
    expect(r.path).toBe('/codex/responses');
    expect(r.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(r.body).toMatchObject({ model: 'm', instructions: 'be brief\n\nnonce 1', input: [{ type: 'message', role: 'user', content: 'hi' }], stream: true, store: false, include: ['reasoning.encrypted_content'] });
    expect(r.body.tools).toBeUndefined();
    expect(r.body.tool_choice).toBeUndefined();
    expect(r.body.parallel_tool_calls).toBeUndefined();
  });

  it('items keep block order: results first, then the text; reasoning, text and calls of an assistant turn; no item ids', async () => {
    a.push({ text: 'ok' });
    await run(req({
      messages: [
        user('first'),
        asst({ type: 'thinking', text: 'plan', signature: 'ENC1' }, { type: 'text', text: 'looking' }, call('c1', 'read_file', { path: 'x' }), call('c2')),
        { role: 'user', blocks: [{ type: 'text', text: 'and' }, { type: 'tool_result', id: 'c1', content: 'out1' }, { type: 'tool_result', id: 'c2', content: 'out2' }] },
      ],
    }));
    expect(lastBody().input).toEqual([
      { type: 'message', role: 'user', content: 'first' },
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'plan' }], encrypted_content: 'ENC1' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'looking' }] },
      { type: 'function_call', call_id: 'c1', name: 'read_file', arguments: '{"path":"x"}' },
      { type: 'function_call', call_id: 'c2', name: 'read_file', arguments: '{"path":"a"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'out1' },
      { type: 'function_call_output', call_id: 'c2', output: 'out2' },
      { type: 'message', role: 'user', content: 'and' },
    ]);
  });

  it('reasoning goes back only in the turn being continued; an unsigned one never', async () => {
    a.push({ text: 'ok' });
    await run(req({
      messages: [
        user('old'), asst({ type: 'thinking', text: 'old plan', signature: 'ENC_OLD' }, { type: 'text', text: 'done' }),
        user('new'), asst({ type: 'thinking', text: 'new plan', signature: 'ENC_NEW' }, { type: 'thinking', text: 'no proof' }, call('c1')), result('c1', 'out'),
      ],
    }));
    const sent = lastBody().input.filter((i: { type: string }) => i.type === 'reasoning');
    expect(sent).toEqual([{ type: 'reasoning', summary: [{ type: 'summary_text', text: 'new plan' }], encrypted_content: 'ENC_NEW' }]);
  });

  it('a reasoning proof with no text goes back with an empty summary', async () => {
    a.push({ text: 'ok' });
    await run(req({ messages: [user('go'), asst({ type: 'thinking', text: '', signature: 'ENC' }, call('c1')), result('c1', 'out')] }));
    expect(lastBody().input[1]).toEqual({ type: 'reasoning', summary: [], encrypted_content: 'ENC' });
  });

  it('tools are function tools with strict: false, with tool_choice auto and parallel calls; neither without tools', async () => {
    a.push({ text: 'ok' }, { text: 'ok' });
    await run(req({ tools: [tool] }));
    expect(lastBody()).toMatchObject({ tools: [{ type: 'function', name: 'read_file', description: 'Read a file.', parameters: tool.schema, strict: false }], tool_choice: 'auto', parallel_tool_calls: true });
    await run(req({ tools: [] }));
    expect(lastBody()).not.toHaveProperty('tool_choice');
    expect(lastBody()).not.toHaveProperty('parallel_tool_calls');
  });

  it('a native search asks for the call sources, or the reply holds no urls to check', async () => {
    a.push({ text: 'ok' });
    await run(req({ native: 'search' }), manifest({ nativeSearch: { tool: { type: 'web_search' } } } as Partial<ProviderManifest>));
    expect(lastBody().include).toEqual(['reasoning.encrypted_content', 'web_search_call.action.sources']);
  });

  it('a manifest body cannot turn off store, include, the stream, or the conversation', async () => {
    a.push({ text: 'ok' });
    await run(req({ tools: [tool] }), manifest({ body: { store: true, include: [], stream: false, tool_choice: 'none', parallel_tool_calls: false, input: 'x', instructions: 'y' } }));
    expect(lastBody()).toMatchObject({ store: false, include: ['reasoning.encrypted_content'], stream: true, tool_choice: 'auto', parallel_tool_calls: true, instructions: 'be brief' });
    expect(Array.isArray(lastBody().input)).toBe(true);
  });

  it('input and instructions are reserved: a body layer cannot replace them', () => {
    const base = { input: [1], instructions: 'mine' };
    expect(mergeBodies(base, manifest({ body: { input: 'x', instructions: 'y' } }), 'm', undefined)).toMatchObject(base);
  });

  it('the manifest body and the effort merge into reasoning; max_output_tokens and temperature are never sent', async () => {
    a.push({ text: 'ok' });
    const p = manifest({ body: { reasoning: { summary: 'auto' } }, efforts: [{ id: 'high', label: 'High', body: { reasoning: { effort: 'high' } } }] });
    await run(req({ effort: 'high', maxOutput: 999 }), p);
    expect(lastBody().reasoning).toEqual({ summary: 'auto', effort: 'high' });
    expect(lastBody()).not.toHaveProperty('max_output_tokens');
    expect(lastBody()).not.toHaveProperty('temperature');
  });

  it('prompt_cache_key is 32 hex of the system and the tail: the same across the turns of a session, another for another session', async () => {
    a.push({ text: 'a' }, { text: 'b' }, { text: 'c' });
    await run(req({ systemTail: 'nonce 1' }));
    await run(req({ systemTail: 'nonce 1', messages: [user('hi'), asst({ type: 'text', text: 'a' }), user('more')] }));
    await run(req({ systemTail: 'nonce 2' }));
    const keys = a.requests.map((r) => r.body.prompt_cache_key);
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    // ChatGPT picks the cache by the session-id header, so it carries the same key (Codex CLI does the same)
    expect(a.requests.map((r) => r.headers['session-id'])).toEqual(keys);
  });
});

describe('the stream', () => {
  it('text, then usage and done; the cache reads are taken out of the input', async () => {
    a.push({ text: 'hello', split: 2, usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 30 }, output_tokens: 20, output_tokens_details: { reasoning_tokens: 7 } } });
    const ev = await run();
    expect(ev.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('')).toBe('hello');
    expect(ev.find((e) => e.type === 'usage')).toEqual({ type: 'usage', usage: { input: 70, output: 20, cacheRead: 30, cacheWrite: 0, reasoning: 7 } });
    expect(ev.at(-1)).toEqual({ type: 'done', stop: 'completed' });
  });

  it('a refusal streams as text', async () => {
    a.push(raw(sse('response.refusal.delta', { delta: 'no' }), completed()));
    expect((await run())[0]).toEqual({ type: 'text', text: 'no' });
  });

  it('reasoning summaries stream as thinking (a new summary starts after a blank line); the encrypted item is its proof', async () => {
    a.push(raw(
      sse('response.reasoning_summary_text.delta', { output_index: 0, summary_index: 0, delta: 'one' }),
      sse('response.reasoning_summary_text.delta', { output_index: 0, summary_index: 1, delta: 'two' }),
      sse('response.output_item.done', { output_index: 0, item: { type: 'reasoning', summary: [], encrypted_content: 'ENC' } }),
      completed(),
    ));
    const ev = await run();
    const thinking = ev.filter((e): e is Extract<WireEvent, { type: 'thinking' }> => e.type === 'thinking');
    expect(thinking.map((t) => t.text).join('')).toBe('one\n\ntwo');
    expect(thinking.at(-1)).toEqual({ type: 'thinking', text: '', signature: 'ENC' });
  });

  it('the fake reasoning with a proof is read the same way', async () => {
    a.push({ thinking: { text: 'plan', signature: 'ENC9' }, text: 'ok' });
    const ev = await run();
    expect(ev.filter((e) => e.type === 'thinking')).toEqual([{ type: 'thinking', text: 'plan' }, { type: 'thinking', text: '', signature: 'ENC9' }]);
  });

  it('a call comes from its pieces, with the id the server gave', async () => {
    a.push({ toolCalls: [{ id: 'call_a', name: 'read_file', args: '{"path":"a.txt"}' }], split: 4 });
    expect(calls(await run())).toEqual([{ type: 'tool_call', id: 'call_a', name: 'read_file', args: '{"path":"a.txt"}' }]);
  });

  it('a call that only comes in output_item.done is kept, and the done item wins over the pieces', async () => {
    a.push(raw(
      sse('response.output_item.done', { output_index: 0, item: { type: 'function_call', call_id: 'only', name: 'f', arguments: '{"a":1}' } }),
      sse('response.output_item.added', { output_index: 1, item: { type: 'function_call', call_id: 'both', name: 'g', arguments: '' } }),
      sse('response.function_call_arguments.delta', { output_index: 1, delta: '{"par' }),
      sse('response.output_item.done', { output_index: 1, item: { type: 'function_call', call_id: 'both', name: 'g', arguments: '{"whole":true}' } }),
      completed(),
    ));
    expect(calls(await run()).map((c) => [c.id, c.name, c.args])).toEqual([['only', 'f', '{"a":1}'], ['both', 'g', '{"whole":true}']]);
  });

  it('two calls come in index order, whatever order they arrived in; empty arguments are {}', async () => {
    a.push(raw(
      sse('response.output_item.added', { output_index: 2, item: { type: 'function_call', call_id: 'c2', name: 'second', arguments: '' } }),
      sse('response.output_item.added', { output_index: 1, item: { type: 'function_call', call_id: 'c1', name: 'first', arguments: '' } }),
      completed(),
    ));
    expect(calls(await run()).map((c) => [c.id, c.args])).toEqual([['c1', '{}'], ['c2', '{}']]);
  });

  it('response.incomplete ends the reply with its reason', async () => {
    a.push({ text: 'cut', incomplete: 'max_output_tokens' });
    expect((await run()).at(-1)).toEqual({ type: 'done', stop: 'max_output_tokens' });
  });

  it('a stream with no completed or incomplete event is a cut reply', async () => {
    a.push(raw(sse('response.output_text.delta', { delta: 'half' })));
    await expect(run()).rejects.toThrow('The reply ended before it was complete');
  });

  it('a usage object with no counters is not accounting: unknown, not 0', async () => {
    a.push(raw(sse('response.completed', { response: { status: 'completed' } })));
    expect(await run()).toContainEqual(expect.objectContaining({ type: 'usage', unknown: true }));
  });

  it('a line that is not json and an event it does not know are skipped', async () => {
    a.push({ text: 'ok', badLine: true });
    expect(types(await run())).toEqual(['text', 'usage', 'done']);
    a.push(raw(sse('response.metadata', { x: 1 }), sse('response.output_text.delta', { delta: 'ok' }), completed()));
    expect(types(await run())).toEqual(['text', 'usage', 'done']);
  });

  it('the recorded reply replays to one call and its usage', async () => {
    const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'responses-tool.sse'), 'utf8');
    a.push({ body: text, headers: { 'content-type': 'text/event-stream' } });
    const ev = await run(req({ tools: [tool] }));
    expect(calls(ev)).toEqual([{ type: 'tool_call', id: 'call_id_x', name: 'read_file', args: '{"path":"notes.txt"}' }]);
    expect(ev.find((e) => e.type === 'usage')).toMatchObject({ usage: { input: 73, output: 19 } });
    expect(ev.at(-1)).toEqual({ type: 'done', stop: 'completed' });
  });

  it('a message phase the server names is kept in the reply extra and sent back on the assistant message; none is invented', async () => {
    a.push(raw(sse('response.output_item.done', { output_index: 0, item: { type: 'message', phase: 'final_answer' } }), completed()));
    expect((await run()).at(-1)).toEqual({ type: 'done', stop: 'completed', extra: { phase: 'final_answer' } });
    a.push({ text: 'ok' });
    await run(req({ messages: [user('a'), { role: 'assistant', blocks: [{ type: 'text', text: 'one' }], extra: { phase: 'final_answer' } }, user('b'), asst({ type: 'text', text: 'two' }), user('c')] }));
    const said = lastBody().input.filter((i: { role: string }) => i.role === 'assistant');
    expect(said).toEqual([
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'one' }], phase: 'final_answer' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'two' }] },
    ]);
  });

  it('an abort mid-stream stops cleanly: no more events, no done, no error, and the read is let go', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(enc.encode(sse('response.output_text.delta', { delta: 'first' }))); },
      cancel() { cancelled = true; },
    });
    const h: EngineHost = { ...host(), send: (async () => new Response(body, { status: 200 })) as unknown as EngineHost['send'] };
    const ctl = new AbortController();
    const got: WireEvent[] = [];
    for await (const e of wire.call(req(), manifest(), h, ctl.signal)) {
      got.push(e);
      setTimeout(() => ctl.abort(), 10);
    }
    expect(got).toEqual([{ type: 'text', text: 'first' }]);
    expect(cancelled).toBe(true);
  });
});

describe('errors', () => {
  const inStream = (code: string, message = 'plain text', shape: 'failed' | 'error' | 'nested' = 'failed'): FakeReply => ({ streamError: { shape, code, message } });

  it('both shapes are read: under response.error, at the top, and under error', async () => {
    for (const shape of ['failed', 'error', 'nested'] as const) {
      a.push(inStream('server_error', 'it broke', shape));
      expect((await failure())?.message).toBe('Fake answered 500: server_error: it broke');
    }
  });

  it('an error with no code keeps the message, and one that says nothing says so', async () => {
    a.push({ streamError: { shape: 'error', message: 'odd' } }, raw(sse('error', {})));
    const e1 = await failure();
    expect(e1?.message).toBe('Fake reported an error: odd');
    expect(classify(e1)).toBe('network');
    expect((await failure())?.message).toMatch(/^Fake reported an error: no detail/); // the redactor drops a last letter that could start a key
  });

  it.each([
    ['context_length_exceeded', 400, 'context'],
    ['invalid_prompt', 400, 'bad'],
    ['rate_limit_exceeded', 429, 'rate'],
    ['usage_limit_reached', 429, 'limit'],
    ['usage_not_included', 429, 'limit'],
    ['insufficient_quota', 429, 'limit'],
    ['server_error', 500, 'server'],
    ['server_is_overloaded', 503, 'server'],
  ])('%s in the stream is %i and classes as %s, with the code kept in the text', async (code, status, cls) => {
    a.push(inStream(code, 'plain text'));
    const e = await failure();
    expect(e?.message).toBe(`Fake answered ${status}: ${code}: plain text`);
    expect(classify(e)).toBe(cls);
  });

  it('limit is not tried again, rate is', () => {
    expect(WORDS.limit.retry).toBe(false);
    expect(WORDS.rate.retry).toBe(true);
    expect(WORDS.server.retry).toBe(true);
  });

  it('a code it does not know stays a plain failure of the wire', async () => {
    a.push(inStream('brand_new_code', 'hm'));
    const e = await failure();
    expect(e?.message).toBe('Fake reported an error: brand_new_code: hm');
    expect(classify(e)).toBe('network');
  });

  it('an HTTP 429 with a limit body comes through send and classes as limit', async () => {
    a.push({ status: 429, body: JSON.stringify({ error: { type: 'usage_limit_reached', resets_in_seconds: 60 } }) });
    expect(classify(await failure())).toBe('limit');
  });
});

describe('the model list', () => {
  it('reads models[].slug from {baseUrl}/models, or the manifest modelsUrl', async () => {
    a.list.data = [{ id: 'gpt-b' }, { id: 'gpt-a' }];
    const ask = (p: ProviderManifest) => wire.listModels!(p, host(), new AbortController().signal);
    expect(await ask(manifest())).toEqual(['gpt-a', 'gpt-b']);
    expect(await ask(manifest({ modelsUrl: `${a.url}/codex/models?client_version=0.200.0` }))).toEqual(['gpt-a', 'gpt-b']);
    expect(a.listRequests().map((r) => r.path)).toEqual(['/codex/models', '/codex/models']);
  });
});
