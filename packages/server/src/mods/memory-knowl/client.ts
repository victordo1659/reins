// The typed client of the Knowl MCP server. Newline-delimited JSON-RPC over the child's pipes; imports nothing outside `node:` modules.
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

export class ToolError extends Error {}
export interface Tool { name: string; description?: string; inputSchema: Record<string, unknown> }
export type Answer = { content: Array<{ type: string; text?: string }>; isError?: boolean };
export interface Client { tools: Tool[]; serverVersion: string; call(name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Answer>; close(): void; exited: Promise<void> }
export interface QueryRow { id: string; category: string; title: string; content: string; truncated?: boolean; tags?: string[]; affectedPaths?: string[]; namespace?: string; score?: number | string }
export interface FullRow { id: string; category: string; title: string; content: string; status: string; provenance?: string; tags?: string[]; source?: string; affectedPaths?: string[]; conflictKey?: string; createdAt?: string; updatedAt?: string }
export interface StoreInput { category: string; title: string; content: string; tags: string[]; source: string; affectedPaths?: string[]; provenance: string; conflictKey?: string; conflictExclusive?: boolean; supersedes?: string; local?: boolean }

const MAX_LINE = 4 * 1024 * 1024;
const STOPPED = 'Memory stopped while answering.';

export function openClient(child: ChildProcessWithoutNullStreams, signal: AbortSignal): Promise<Client> {
  let next = 0;
  let over = false;
  const pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  const exited = new Promise<void>((resolve) => child.on('close', () => { over = true; for (const p of pending.values()) p.no(new Error(STOPPED)); pending.clear(); resolve(); }));
  child.on('error', () => { /* the close event settles every call */ });
  child.stderr.resume();
  child.stdin.on('error', () => { /* a dead child is reported by close */ });
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      const p = typeof m?.id === 'number' ? pending.get(m.id) : undefined;
      if (!p) continue;
      pending.delete(m.id);
      if (m.error) p.no(new ToolError(String(m.error.message ?? 'Memory refused the request.').split('\n')[0].slice(0, 200)));
      else p.ok(m.result);
    }
    if (buf.length > MAX_LINE) { buf = ''; child.kill(); }
  });
  const write = (m: unknown) => { if (!over) child.stdin.write(JSON.stringify(m) + '\n'); };
  const rpc = (method: string, params: unknown, sig: AbortSignal): Promise<any> => new Promise((ok, no) => {
    if (over) return no(new Error(STOPPED));
    if (sig.aborted) return no(sig.reason instanceof Error ? sig.reason : new Error('Cancelled.'));
    const id = ++next;
    const onAbort = () => {
      if (!pending.delete(id)) return;
      write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'cancelled' } });
      no(sig.reason instanceof Error ? sig.reason : new Error('Cancelled.'));
    };
    pending.set(id, { ok: (v) => { sig.removeEventListener('abort', onAbort); ok(v); }, no: (e) => { sig.removeEventListener('abort', onAbort); no(e); } });
    sig.addEventListener('abort', onAbort, { once: true });
    write({ jsonrpc: '2.0', id, method, params });
  });
  return (async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'reins', version: '0.1.0' } }, signal);
    write({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const list = await rpc('tools/list', {}, signal);
    return {
      tools: (list?.tools ?? []) as Tool[],
      serverVersion: String(init?.serverInfo?.version ?? ''),
      call: (name, input, sig) => rpc('tools/call', { name, arguments: input }, sig ?? signal) as Promise<Answer>,
      close: () => { try { child.stdin.end(); } catch { /* already closed */ } },
      exited,
    };
  })();
}

// A JSON Schema subset: type, required, enum, minimum, maximum, minLength, maxLength, maxItems. A field the schema does not list is refused too, so a renamed field fails loudly.
interface Rule { type?: string; enum?: unknown[]; minimum?: number; maximum?: number; minLength?: number; maxLength?: number; maxItems?: number; items?: Rule }
const refuse = (field: string, why: string): never => { throw new ToolError(`Memory call refused: ${field} ${why}.`); };
function checkValue(field: string, rule: Rule, v: unknown): void {
  const t = rule.type;
  if (t === 'string' && typeof v !== 'string') refuse(field, 'must be text');
  if (t === 'boolean' && typeof v !== 'boolean') refuse(field, 'must be true or false');
  if (t === 'integer' && !Number.isInteger(v)) refuse(field, 'must be a whole number');
  if (t === 'number' && !(typeof v === 'number' && Number.isFinite(v))) refuse(field, 'must be a number');
  if (t === 'array' && !Array.isArray(v)) refuse(field, 'must be a list');
  if (t === 'object' && (typeof v !== 'object' || v === null || Array.isArray(v))) refuse(field, 'must be an object');
  if (rule.enum && !rule.enum.includes(v)) refuse(field, `must be one of ${rule.enum.join(', ')}`);
  if (typeof v === 'number') {
    if (rule.minimum !== undefined && v < rule.minimum) refuse(field, `must be at least ${rule.minimum}`);
    if (rule.maximum !== undefined && v > rule.maximum) refuse(field, `must be at most ${rule.maximum}`);
  }
  if (typeof v === 'string') {
    if (rule.minLength !== undefined && v.length < rule.minLength) refuse(field, `must be at least ${rule.minLength} characters`);
    if (rule.maxLength !== undefined && v.length > rule.maxLength) refuse(field, `must be at most ${rule.maxLength} characters`);
  }
  if (Array.isArray(v)) {
    if (rule.maxItems !== undefined && v.length > rule.maxItems) refuse(field, `must hold at most ${rule.maxItems} items`);
    if (rule.items) v.forEach((x, i) => checkValue(`${field}[${i}]`, rule.items!, x));
  }
}
/** Throws ToolError naming the field when `input` does not fit the live schema of `name`. */
export function checkCall(tools: Tool[], name: string, input: Record<string, unknown>): void {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new ToolError(`Memory call refused: this Knowl has no tool ${name}.`);
  const schema = tool.inputSchema as { properties?: Record<string, Rule>; required?: string[] };
  for (const f of schema.required ?? []) if (input[f] === undefined) refuse(f, 'is required');
  for (const [f, v] of Object.entries(input)) {
    if (v === undefined) continue;
    const rule = schema.properties?.[f];
    if (!rule) refuse(f, `is not a field of ${name}`);
    else checkValue(f, rule, v);
  }
}
export function enumOf(tools: Tool[], tool: string, field: string): string[] {
  const rule = (tools.find((t) => t.name === tool)?.inputSchema as { properties?: Record<string, Rule> } | undefined)?.properties?.[field];
  return (rule?.enum ?? []).map(String);
}

const textOf = (a: Answer, i = 0): string => a.content[i]?.text ?? '';
/** The words of a refusal: the first line of the answer, cut to 200 characters. */
const firstLine = (a: Answer): string => textOf(a).split('\n')[0].slice(0, 200);
const send = async (c: Client, tool: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Answer> => {
  checkCall(c.tools, tool, input);
  const a = await c.call(tool, input, signal);
  if (a.isError && !/KNOWLEDGE_CONFLICT/.test(textOf(a))) throw new ToolError(firstLine(a));
  return a;
};
const jsonOf = (a: Answer): any => {
  try { return JSON.parse(textOf(a)); } catch { throw new ToolError('Memory answered in a form Reins cannot read.'); }
};

/** One tool call for an engine with no MCP client: the text of the answer, an error answer and a refused field too. Nothing throws but a stop. */
export async function callText(c: Client, name: string, input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  try {
    checkCall(c.tools, name, input);
    const a = await c.call(name, input, signal);
    return a.content.map((b) => b.text ?? '').filter(Boolean).join('\n') || (a.isError ? 'Memory refused the call.' : 'Done.');
  } catch (e) {
    if (signal.aborted) throw e;
    return e instanceof Error ? e.message.split('\n')[0]!.slice(0, 200) : 'Memory refused the call.';
  }
}

export async function query(c: Client, q: { query?: string; id?: string; status?: string; tags?: string[]; limit?: number }, signal?: AbortSignal): Promise<QueryRow[]> {
  // explain:true is the single-store read: without it Knowl layers the owner's GLOBAL store into every answer and labels no row
  // (probed on 5.28.1: both the text-less and the text query returned a global note with no namespace key). Project-only reads are a rule of memory.scope.
  // scope:'local' keeps a linked workspace (peer repos, the team cloud) out of it: federation runs whatever `explain` is.
  const v = jsonOf(await send(c, 'knowl_query', q.id ? q : { ...q, explain: true, scope: 'local' }, signal));
  if (!Array.isArray(v)) throw new ToolError('Memory answered in a form Reins cannot read.');
  return v as QueryRow[];
}
/** One item whole; undefined when the answer holds no item. */
export async function queryOne(c: Client, id: string, signal?: AbortSignal): Promise<FullRow | undefined> {
  return (await query(c, { id }, signal))[0] as unknown as FullRow | undefined;
}
export async function store(c: Client, s: StoreInput, signal?: AbortSignal): Promise<{ id: string; duplicate?: true } | { conflict: true }> {
  const a = await send(c, 'knowl_store', { ...s }, signal);
  const text = textOf(a);
  if (a.isError) return { conflict: true };
  const made = /^Successfully stored \S+ ([A-Za-z0-9_-]+)/.exec(text);
  if (made) return { id: made[1] };
  const held = /^NOT STORED\b[\s\S]*?\bas item ([A-Za-z0-9_-]+)/.exec(text);
  if (held) return { id: held[1], duplicate: true };
  throw new ToolError(firstLine(a));
}
export async function update(c: Client, u: { id: string; title?: string; content?: string; category?: string; status?: string }, signal?: AbortSignal): Promise<{ id: string }> {
  const a = await send(c, 'knowl_update', u, signal);
  const m = /^Successfully updated item ([A-Za-z0-9_-]+)/.exec(textOf(a));
  if (!m) throw new ToolError(firstLine(a));
  return { id: m[1] };
}
export async function context(c: Client, tokenBudget: number, signal?: AbortSignal): Promise<{ sections: Array<{ name: string; items: Array<{ category: string; title: string; content: string }> }> }> {
  const v = jsonOf(await send(c, 'knowl_context', { tokenBudget }, signal));
  if (!Array.isArray(v?.sections)) throw new ToolError('Memory answered in a form Reins cannot read.');
  return { sections: v.sections.map((s: any) => ({ name: String(s.name), items: (s.items ?? []).map((i: any) => ({ category: String(i.category), title: String(i.title), content: String(i.content) })) })) };
}
export async function feedback(c: Client, itemId: string, useful: boolean, signal?: AbortSignal): Promise<void> {
  await send(c, 'knowl_feedback', { itemId, useful }, signal);
}
export async function timeline(c: Client, itemId: string, signal?: AbortSignal): Promise<{ entries: Array<{ at: string; text: string }>; more: boolean }> {
  const a = await send(c, 'knowl_timeline', { itemId }, signal);
  const v = jsonOf(a);
  if (!Array.isArray(v)) throw new ToolError('Memory answered in a form Reins cannot read.');
  return {
    entries: v.map((e: any) => ({ at: String(e.recordedAt ?? e.validFrom ?? ''), text: String(e.content ?? '') })),
    more: a.content.slice(1).some((b) => /^TIMELINE TRUNCATED/.test(b.text ?? '')),
  };
}
