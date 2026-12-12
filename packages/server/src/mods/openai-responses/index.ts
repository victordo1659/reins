import { createHash, randomUUID } from 'node:crypto';
import { resetFields } from '../../loop/retry.js';
import { parseSse } from '../../loop/sse.js';
import { nativeImageOf, nativeSearchOf, type Msg, type ModelRequest, type WireEvent, type WireMedia } from '../../loop/types.js';
import { MAX_ARGS, MAX_CALLS, MAX_EXTRA, failures, given, isObj, listModelIds, mergeBodies, setOwn, usageOf, type Obj } from '../../loop/wire-util.js';
import type { EngineHost, ModApi, ProviderManifest, Wire } from '../types.js';

/** What an error code inside a 200 stream means as an HTTP status, so the loop classes it as it does the same answer over HTTP. An unknown code has none. */
const CODE_STATUS: Record<string, number> = {
  context_length_exceeded: 400,
  invalid_prompt: 400,
  rate_limit_exceeded: 429,
  usage_limit_reached: 429,
  usage_not_included: 429,
  insufficient_quota: 429,
  server_error: 500,
  server_is_overloaded: 503,
};

const argsOf = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? {}));

/** The neutral conversation as Responses items. Within a user message the results come before the text; reasoning goes back only in the turn being continued. */
function toInput(req: ModelRequest): Obj[] {
  // The turn being continued starts at the last user message that holds no tool result.
  const turn = req.messages.reduce((at, m, i) => (m.role === 'user' && !m.blocks.some((b) => b.type === 'tool_result') ? i : at), -1);
  const out: Obj[] = [];
  req.messages.forEach((m, i) => out.push(...(m.role === 'assistant' ? assistant(m, i > turn) : user(m))));
  return out;
}

/** A media with its bytes (data, set at send time) as an input image or file; a media the wire has no shape for gives nothing (core made a note of it). */
function mediaPart(m: WireMedia): Obj | undefined {
  if (m.data === undefined) return undefined;
  const url = `data:${m.mime};base64,${m.data}`;
  if (m.mime.startsWith('image/')) return { type: 'input_image', image_url: url };
  if (m.mime === 'application/pdf') return { type: 'input_file', filename: m.name, file_data: url };
  return undefined;
}

/** Text alone stays a string; with media it is a list, and the text goes in only when it is not empty. */
function withMedia(text: string, media: WireMedia[] | undefined): string | Obj[] {
  const parts = (media ?? []).flatMap<Obj>((x) => mediaPart(x) ?? []);
  return parts.length ? [...(text !== '' ? [{ type: 'input_text', text }] : []), ...parts] : text;
}

function user(m: Msg): Obj[] {
  const out: Obj[] = [];
  for (const b of m.blocks) if (b.type === 'tool_result') out.push({ type: 'function_call_output', call_id: b.id, output: withMedia(b.content, b.media) });
  const text = m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n');
  const content = withMedia(text, m.blocks.flatMap((b) => (b.type === 'media' ? [b.media] : [])));
  if (content.length || !out.length) out.push({ type: 'message', role: 'user', content });
  return out;
}

/** No item `id` is sent: with `store: false` the server keeps no items, so an id would point at nothing. */
function assistant(m: Msg, reasoning: boolean): Obj[] {
  const phase = typeof m.extra?.phase === 'string' ? { phase: m.extra.phase } : {};
  const out: Obj[] = [];
  for (const b of m.blocks) {
    if (b.type === 'thinking') {
      if (reasoning && typeof b.signature === 'string' && b.signature !== '') {
        out.push({ type: 'reasoning', summary: b.text !== '' ? [{ type: 'summary_text', text: b.text }] : [], encrypted_content: b.signature });
      }
    } else if (b.type === 'text') {
      if (b.text !== '') out.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: b.text }], ...phase });
    } else if (b.type === 'tool_call') out.push({ type: 'function_call', call_id: b.id, name: b.name, arguments: argsOf(b.args) });
  }
  return out;
}

/** The first 32 hex of the system text and its tail (which holds the session nonce): stable across the turns of one session. */
const cacheKey = (req: ModelRequest) => createHash('sha256').update(`${req.system}\0${req.systemTail ?? ''}`).digest('hex').slice(0, 32);

function requestBody(req: ModelRequest, p: ProviderManifest): Obj {
  const base: Obj = { model: req.model, instructions: [req.system, req.systemTail].filter(Boolean).join('\n\n'), input: toInput(req) };
  const tools: Obj[] = (req.tools ?? []).map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.schema, strict: false }));
  if (req.native === 'search') {
    const ns = nativeSearchOf(p);
    if (!ns) throw new Error('This provider has no native search.');
    tools.push(ns.tool);
  }
  const ni = req.native === 'image' ? nativeImageOf(p) : undefined;
  if (req.native === 'image') {
    if (!ni) throw new Error('This provider has no native image tool.');
    tools.push(ni.tool);
  }
  if (tools.length) base.tools = tools;
  const body = mergeBodies(base, p, req.model, req.effort);
  // Reins keeps the conversation, so the server stores nothing and the encrypted reasoning must come back in the stream: a manifest cannot change these.
  setOwn(body, 'store', false);
  // A native search also needs the call's sources: without them the call holds no urls and every line the model writes is dropped.
  setOwn(body, 'include', req.native === 'search' ? ['reasoning.encrypted_content', 'web_search_call.action.sources'] : ['reasoning.encrypted_content']);
  setOwn(body, 'prompt_cache_key', cacheKey(req));
  if (req.tools?.length) {
    setOwn(body, 'tool_choice', 'auto');
    setOwn(body, 'parallel_tool_calls', true);
  }
  // An image ask forces the image tool: the call is for the picture, not for talk.
  if (ni) setOwn(body, 'tool_choice', { type: ni.tool.type });
  return setOwn(body, 'stream', true);
}

interface Call { id?: string; name: string; args: string }

async function* call(req: ModelRequest, p: ProviderManifest, h: EngineHost, signal: AbortSignal): AsyncGenerator<WireEvent> {
  if (!h.send) throw new Error('This host cannot send requests to a provider.');
  const res = await h.send(p, `${p.baseUrl.replace(/\/+$/, '')}/responses`, {
    method: 'POST',
    // `session-id` = the cache key: ChatGPT picks the cache by this header (Codex CLI sends it, codex-rs core/src/client.rs); the API ignores it.
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'session-id': cacheKey(req) },
    body: JSON.stringify(requestBody(req, p)),
    signal,
  }, 'chat');
  const { fail, foreign } = failures(h, p);
  if (!res.body) throw fail((who) => `${who} sent no reply.`);

  const calls = new Map<number, Call>(); // by the server's `output_index`: it may change item ids mid-stream
  const messageExtra: Obj = {};
  let usage: Obj | undefined;
  let stop: string | undefined;
  let extraSize = 0;
  let summary: string | undefined; // the summary part the latest thinking text belongs to
  const searchCalls: Obj[] = []; // the `web_search_call` items: the price counts them, the caller checks urls against their sources
  const imageCalls: Obj[] = []; // the `image_generation_call` items of an image ask (`partial_image` events are not listed in the switch, so they are skipped)

  const callAt = (at: unknown): Call | undefined => {
    if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) return undefined;
    let c = calls.get(at);
    if (!c) {
      if (calls.size >= MAX_CALLS) throw fail((who) => `${who} sent more than ${MAX_CALLS} tool calls in one reply.`);
      calls.set(at, (c = { name: '', args: '' }));
    }
    return c;
  };
  const setCall = (c: Call, item: Obj) => {
    if (typeof item.call_id === 'string' && item.call_id !== '') c.id = item.call_id;
    if (typeof item.name === 'string' && item.name !== '') c.name = item.name;
    if (typeof item.arguments === 'string') {
      if (item.arguments.length > MAX_ARGS) throw fail((who) => `${who} sent a tool call with more arguments than Reins accepts.`);
      c.args = item.arguments;
    }
  };
  /** The code and message of an error event: at the top, under `error`, or (response.failed) under `response.error`. The text keeps the code. */
  const failed = (j: Obj): Error => {
    const e = j.type === 'response.failed' ? (isObj(j.response) && isObj(j.response.error) ? j.response.error : {}) : isObj(j.error) ? j.error : j;
    const code = typeof e.code === 'string' && e.code !== '' ? e.code : undefined;
    const message = typeof e.message === 'string' && e.message !== '' ? e.message : undefined;
    const text = [code, message].filter(Boolean).join(': ') || 'no details';
    const status = code !== undefined && Object.hasOwn(CODE_STATUS, code) ? CODE_STATUS[code] : undefined;
    return Object.assign(fail((who) => `${who} reported an error`, text, status), resetFields(e));
  };

  let finished = false;
  try {
    for await (const ev of parseSse(res.body, signal, h.heartbeat)) {
      let j: unknown;
      try {
        j = JSON.parse(ev.data);
      } catch {
        continue; // one bad line does not end the reply
      }
      if (!isObj(j)) continue;
      const item = isObj(j.item) ? j.item : {};
      switch (j.type) {
        case 'response.output_text.delta':
        case 'response.refusal.delta':
          if (typeof j.delta === 'string' && j.delta !== '') yield { type: 'text', text: j.delta };
          break;
        case 'response.reasoning_summary_text.delta':
        case 'response.reasoning_text.delta': {
          if (typeof j.delta !== 'string' || j.delta === '') break;
          const part = `${j.output_index}:${j.type}:${j.summary_index ?? j.content_index ?? 0}`;
          yield { type: 'thinking', text: summary !== undefined && summary !== part ? `\n\n${j.delta}` : j.delta };
          summary = part;
          break;
        }
        case 'response.output_item.added':
          if (item.type === 'function_call') {
            const c = callAt(j.output_index);
            if (c) setCall(c, item);
          }
          break;
        case 'response.function_call_arguments.delta': {
          const c = typeof j.delta === 'string' ? callAt(j.output_index) : undefined;
          if (c) {
            if (c.args.length + (j.delta as string).length > MAX_ARGS) throw fail((who) => `${who} sent a tool call with more arguments than Reins accepts.`);
            c.args += j.delta;
          }
          break;
        }
        case 'response.output_item.done':
          if (item.type === 'function_call') {
            const c = callAt(j.output_index);
            if (c) setCall(c, item); // what the item says wins over the pieces
          } else if (item.type === 'reasoning') {
            if (typeof item.encrypted_content === 'string' && item.encrypted_content !== '') {
              extraSize += item.encrypted_content.length;
              if (extraSize > MAX_EXTRA) throw fail((who) => `${who} sent more extra fields than Reins keeps.`);
              yield { type: 'thinking', text: '', signature: item.encrypted_content };
            }
          } else if (item.type === 'web_search_call') {
            extraSize += JSON.stringify(item).length;
            if (extraSize > MAX_EXTRA) throw fail((who) => `${who} sent more extra fields than Reins keeps.`);
            searchCalls.push(item);
          } else if (item.type === 'image_generation_call') {
            imageCalls.push(item); // whole, not counted in extraSize: it holds the picture as base64 (2 to 3 MB)
          } else if (item.type === 'message' && typeof item.phase === 'string' && item.phase !== '') setOwn(messageExtra, 'phase', item.phase);
          break;
        case 'response.completed':
        case 'response.incomplete': {
          const r = isObj(j.response) ? j.response : {};
          if (isObj(r.usage)) usage = r.usage;
          const reason = isObj(r.incomplete_details) && typeof r.incomplete_details.reason === 'string' ? r.incomplete_details.reason : undefined;
          stop = reason ?? (typeof r.status === 'string' ? r.status : j.type === 'response.completed' ? 'completed' : 'incomplete');
          finished = true;
          break;
        }
        case 'response.failed':
        case 'error':
          throw failed(j);
        default:
          break; // created, in_progress, metadata, and what this wire has no use for
      }
      if (finished) break;
    }
  } catch (e) {
    if (signal.aborted) return;
    throw foreign(e);
  }
  if (signal.aborted) return; // the caller stopped it: no half calls, no done
  if (!finished) throw fail(() => 'The reply ended before it was complete.');

  for (const [, c] of [...calls].sort((a, b) => a[0] - b[0])) {
    yield { type: 'tool_call', id: c.id ?? `call_${randomUUID().slice(0, 8)}`, name: c.name, args: c.args === '' ? '{}' : c.args };
  }
  // No usage, or one without both counters, is not accounting: the cost is unknown, not 0. An explicit 0 is a count.
  const counted = usage !== undefined && given(usage.input_tokens) && given(usage.output_tokens);
  const image = req.native === 'image';
  const perCall = req.native ? (image ? nativeImageOf(p) : nativeSearchOf(p))?.usdPerCall ?? 0 : 0;
  const native = image ? imageCalls : searchCalls;
  yield { type: 'usage', usage: usageOf(usage), ...(counted ? {} : { unknown: true as const }), ...(native.length * perCall > 0 ? { extraUsd: native.length * perCall } : {}) };
  yield { type: 'done', ...(stop ? { stop } : {}), ...(Object.keys(messageExtra).length ? { extra: messageExtra } : {}), ...(req.native && native.length ? { sources: native } : {}) };
}

const listRequest = (p: ProviderManifest) => ({ manifest: p, url: p.modelsUrl ?? `${p.baseUrl.replace(/\/+$/, '')}/models`, headers: { accept: 'application/json' } });
const listModels = (p: ProviderManifest, h: EngineHost, signal: AbortSignal) => listModelIds(listRequest(p), h, signal);

const wire: Wire = { call, listRequest, listModels };

export default function activate(api: ModApi): void {
  api.registerProtocol({ id: 'openai-responses', wire });
}
