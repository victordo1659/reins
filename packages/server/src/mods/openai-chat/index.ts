import { randomUUID } from 'node:crypto';
import { resetFields } from '../../loop/retry.js';
import { parseSse } from '../../loop/sse.js';
import type { Extra, Msg, ModelRequest, WireEvent, WireMedia } from '../../loop/types.js';
import { CODE_STATUS, MAX_ARGS, MAX_CALLS, MAX_EXTRA, accumulate, failures, given, isObj, listModelIds, mergeBodies, setOwn, usageOf, type Obj } from '../../loop/wire-util.js';
import type { EngineHost, ModApi, ProviderManifest, Wire } from '../types.js';

const reasoningField = (p: ProviderManifest) => p.reasoning?.field ?? 'reasoning_content';

/** The neutral conversation as chat messages. Every tool result is its own `tool` message, and comes before any text of the same turn. */
function toMessages(req: ModelRequest, p: ProviderManifest): Obj[] {
  const out: Obj[] = [];
  const system = [req.system, req.systemTail].filter(Boolean).join('\n\n');
  if (system) out.push({ role: 'system', content: system });
  for (const m of req.messages) out.push(...(m.role === 'assistant' ? [assistant(m, p)] : user(m)));
  return out;
}

/** Only an image with its bytes (data, set at send time) has a shape here; a tool message stays text, and anything else was made a note by core. */
const imagePart = (m: WireMedia): Obj[] =>
  m.data !== undefined && m.mime.startsWith('image/') ? [{ type: 'image_url', image_url: { url: `data:${m.mime};base64,${m.data}` } }] : [];

function user(m: Msg): Obj[] {
  const out: Obj[] = [];
  for (const b of m.blocks) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.id, content: b.content });
  const text = m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n');
  const images = m.blocks.flatMap((b) => (b.type === 'media' ? imagePart(b.media) : []));
  if (images.length) out.push({ ...m.extra, role: 'user', content: [...(text !== '' ? [{ type: 'text', text }] : []), ...images] });
  else if (text !== '' || !out.length) out.push({ ...m.extra, role: 'user', content: text });
  return out;
}

function assistant(m: Msg, p: ProviderManifest): Obj {
  const text = m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  const thinking = m.blocks.flatMap((b) => (b.type === 'thinking' ? [b.text] : [])).join('');
  const calls = m.blocks.flatMap((b) =>
    b.type === 'tool_call'
      ? [{ ...b.extra, id: b.id, type: 'function', function: { name: b.name, arguments: typeof b.args === 'string' ? b.args : JSON.stringify(b.args ?? {}) } }]
      : []);
  return {
    ...m.extra,
    role: 'assistant',
    content: text !== '' ? text : calls.length ? null : '',
    ...(p.reasoning?.echo && thinking !== '' ? { [reasoningField(p)]: thinking } : {}),
    ...(calls.length ? { tool_calls: calls } : {}),
  };
}

function requestBody(req: ModelRequest, p: ProviderManifest): Obj {
  const base: Obj = { model: req.model, messages: toMessages(req, p) };
  if (req.tools?.length) base.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } }));
  if (p.usage?.streamOptions !== false) base.stream_options = { include_usage: true };
  return setOwn(mergeBodies(base, p, req.model, req.effort), 'stream', true);
}

interface Call { at: number; id?: string; name: string; args: string; extra: Obj }

const TOOL_KNOWN = new Set(['index', 'id', 'type', 'function']);

/** The error types that many servers of this protocol send with no code. */
const TYPE_STATUS: Record<string, number> = { ...CODE_STATUS, invalid_request_error: 400, rate_limit_error: 429, overloaded_error: 529 };

/** The HTTP status an error object inside a 200 stream stands for: `code`, `status` or `type`, as a number (some servers put the status in `code`) or as a known word. */
function statusOf(e: Obj): number | undefined {
  for (const v of [e.code, e.status, e.type]) {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{3}$/.test(v) ? Number(v) : undefined;
    if (n !== undefined && Number.isInteger(n) && n >= 400 && n <= 599) return n;
    if (typeof v === 'string' && Object.hasOwn(TYPE_STATUS, v)) return TYPE_STATUS[v];
  }
  return undefined;
}

async function* call(req: ModelRequest, p: ProviderManifest, h: EngineHost, signal: AbortSignal): AsyncGenerator<WireEvent> {
  if (!h.send) throw new Error('This host cannot send requests to a provider.');
  const res = await h.send(p, `${p.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(requestBody(req, p)),
    signal,
  }, 'chat');
  const { fail, foreign } = failures(h, p);
  if (!res.body) throw fail((who) => `${who} sent no reply.`);

  const known = new Set(['role', 'content', 'tool_calls', 'reasoning_content', 'reasoning', reasoningField(p)]);
  const reasoningFields = [...new Set([reasoningField(p), 'reasoning_content', 'reasoning'])];
  const calls: Call[] = []; // joined by the provider's `index`, not by arrival
  /** An error object in the stream: with a status it is classed as the same answer over HTTP. The text keeps the code word, which the loop looks for. */
  const failed = (e: Obj): Error => {
    const status = statusOf(e);
    const word = status === undefined ? undefined : [e.code, e.type].find((v) => typeof v === 'string' && Object.hasOwn(TYPE_STATUS, v));
    return Object.assign(fail((who) => `${who} reported an error`, `${word ? `${String(word)}: ` : ''}${String(e.message ?? 'no details')}`, status), resetFields(e));
  };
  const messageExtra: Obj = {};
  let extraSize = 0;
  const addExtra = (into: Obj, k: string, v: unknown) => {
    extraSize += k.length + (typeof v === 'string' ? v.length : (JSON.stringify(v) ?? '').length);
    if (extraSize > MAX_EXTRA) throw fail((who) => `${who} sent more extra fields than Reins keeps.`);
    accumulate(into, k, v);
  };
  let usage: Obj | undefined;
  let stop: string | undefined;
  let finished = false; // [DONE] was seen
  let last = -1; // the call the latest delta without an index belongs to

  try {
    for await (const ev of parseSse(res.body, signal, h.heartbeat)) {
      if (ev.data.trim() === '[DONE]') {
        finished = true;
        break;
      }
      let j: unknown;
      try {
        j = JSON.parse(ev.data);
      } catch {
        continue; // one bad line does not end the reply
      }
      if (!isObj(j)) continue;
      if (isObj(j.error)) throw failed(j.error);
      if (isObj(j.usage)) usage = j.usage;
      const choice = Array.isArray(j.choices) ? j.choices[0] : undefined;
      if (!isObj(choice)) continue;
      if (typeof choice.finish_reason === 'string') stop = choice.finish_reason;
      const delta = choice.delta;
      if (!isObj(delta)) continue;

      for (const f of reasoningFields) {
        const t = delta[f];
        if (typeof t === 'string' && t !== '') {
          yield { type: 'thinking', text: t };
          break;
        }
      }
      if (typeof delta.content === 'string' && delta.content !== '') yield { type: 'text', text: delta.content };

      for (const raw of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
        if (!isObj(raw)) continue;
        // A provider that sends no usable index: a new id starts the next call, anything else goes on with the latest.
        const at = typeof raw.index === 'number' && Number.isSafeInteger(raw.index) && raw.index >= 0
          ? raw.index
          : typeof raw.id === 'string' && raw.id !== '' ? last + 1 : Math.max(last, 0);
        last = at;
        const fn = isObj(raw.function) ? raw.function : {};
        const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : undefined;
        const here = calls.filter((x) => x.at === at);
        let c = (id !== undefined ? here.find((x) => x.id === id) : undefined) ?? here.at(-1);
        // Some providers give every call the index 0: another id WITH a name is the next call. Another id alone is not (some servers make a new id for each piece).
        if (c?.id !== undefined && id !== undefined && c.id !== id && typeof fn.name === 'string' && fn.name !== '') c = undefined;
        if (!c) {
          if (calls.length >= MAX_CALLS) throw fail((who) => `${who} sent more than ${MAX_CALLS} tool calls in one reply.`);
          calls.push((c = { at, name: '', args: '', extra: {} }));
        }
        if (id !== undefined && !c.id) c.id = id;
        if (typeof fn.name === 'string' && fn.name !== '' && !c.name) c.name = fn.name;
        if (typeof fn.arguments === 'string') {
          if (c.args.length + fn.arguments.length > MAX_ARGS) throw fail((who) => `${who} sent a tool call with more arguments than Reins accepts.`);
          c.args += fn.arguments;
        }
        for (const [k, v] of Object.entries(raw)) if (!TOOL_KNOWN.has(k) && v !== null && v !== undefined) addExtra(c.extra, k, v);
      }
      for (const [k, v] of Object.entries(delta)) if (!known.has(k) && v !== null && v !== undefined) addExtra(messageExtra, k, v);
    }
  } catch (e) {
    if (signal.aborted) return;
    throw foreign(e);
  }
  if (signal.aborted) return; // the caller stopped it: no half calls, no done
  // Neither [DONE] nor a finish_reason: a cut connection or a proxy, not a reply (the other wire needs message_stop for the same reason).
  if (!finished && stop === undefined) throw fail(() => 'The reply ended before it was complete.');

  for (const c of calls.sort((a, b) => a.at - b.at)) {
    const extra: Extra = c.extra;
    yield { type: 'tool_call', id: c.id ?? `call_${randomUUID().slice(0, 8)}`, name: c.name, args: c.args === '' ? '{}' : c.args, ...(Object.keys(extra).length ? { extra } : {}) };
  }
  // No usage chunk (a server that ignores stream_options, or `usage.streamOptions: false`): the cost is unknown, not 0.
  // A usage object without both counters (`{}` too) is not accounting either; an explicit 0 is.
  const counted = usage !== undefined && (given(usage.prompt_tokens) || given(usage.input_tokens)) && (given(usage.completion_tokens) || given(usage.output_tokens));
  yield { type: 'usage', usage: usageOf(usage), ...(counted ? {} : { unknown: true as const }) };
  yield { type: 'done', ...(stop ? { stop } : {}), ...(Object.keys(messageExtra).length ? { extra: messageExtra } : {}) };
}

const listRequest = (p: ProviderManifest) => ({ manifest: p, url: p.modelsUrl ?? `${p.baseUrl.replace(/\/+$/, '')}/models`, headers: { accept: 'application/json' } });
const listModels = (p: ProviderManifest, h: EngineHost, signal: AbortSignal) => listModelIds(listRequest(p), h, signal);

const wire: Wire = { call, listRequest, listModels };

export default function activate(api: ModApi): void {
  api.registerProtocol({ id: 'openai-chat', wire });
}
