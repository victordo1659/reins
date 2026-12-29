// A generic MCP client. Newline-delimited JSON-RPC over a child's pipes; imports nothing outside `node:` modules.
export class ToolError extends Error {}
export interface Tool { name: string; description?: string; inputSchema: Record<string, unknown> }
export interface Block { type: string; text?: string; data?: string; mimeType?: string; uri?: string; resource?: { uri?: string; mimeType?: string; text?: string; blob?: string } }
export type Answer = { content: Block[]; isError?: boolean; structuredContent?: unknown };
export interface Client {
  tools: Tool[];
  serverVersion: string;
  /** The last 2 KB the server wrote on stderr so far. */
  readonly stderrTail?: string;
  call(name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Answer>;
  close(): void;
  exited: Promise<void>;
}
/** The pipes of a child (a `ChildProcessWithoutNullStreams` fits). */
export interface Pipes {
  stdin: { write(s: string): unknown; end(): unknown; on(e: 'error', f: () => void): unknown };
  stdout: { setEncoding(e: 'utf8'): unknown; on(e: 'data', f: (d: string) => void): unknown };
  stderr: { setEncoding(e: 'utf8'): unknown; on(e: 'data', f: (d: string) => void): unknown };
  on(e: 'close' | 'error', f: () => void): unknown;
}
/** The words of the two failures a caller sees. A backend puts its own name in them. */
export interface Words { stopped: string; refused: string }

const MAX_LINE = 256 * 1024 * 1024;
const MAX_PAGES = 200; // of `tools/list`
const TAIL = 2048;
const NEUTRAL: Words = { stopped: 'The server stopped while answering.', refused: 'The server refused the request.' };
const FIRST_ID = /"id"\s*:\s*(\d+)/;

// ponytail: MAX_LINE is a memory bound (the size the conversation file allows), not a user cap; stream big results to a file if a server needs more.
/** `maxLine`: tests only (the real bound is MAX_LINE). */
export function openClient(io: Pipes, signal: AbortSignal, words: Partial<Words> = {}, maxLine = MAX_LINE): Promise<Client> {
  const w = { ...NEUTRAL, ...words };
  let next = 0;
  let over = false;
  let tail = '';
  const pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  const stopError = () => Object.assign(new ToolError(w.stopped), { stderrTail: tail });
  const exited = new Promise<void>((resolve) => io.on('close', () => { over = true; for (const p of pending.values()) p.no(stopError()); pending.clear(); resolve(); }));
  io.on('error', () => { /* the close event settles every call */ });
  io.stderr.setEncoding('utf8');
  io.stderr.on('data', (d: string) => { tail = (tail + d).slice(-TAIL); });
  io.stdin.on('error', () => { /* a dead child is reported by close */ });
  const write = (m: unknown) => { if (!over) io.stdin.write(JSON.stringify(m) + '\n'); };
  /** A line too long to keep: it fails only the call it belonged to (its id when the start shows it, else the oldest). The child lives on. */
  const tooLong = (head: string) => {
    const id = FIRST_ID.exec(head.slice(0, 200))?.[1];
    const key = id !== undefined && pending.has(Number(id)) ? Number(id) : pending.keys().next().value;
    const p = key === undefined ? undefined : pending.get(key);
    if (key !== undefined) pending.delete(key);
    p?.no(new ToolError('The answer was too long to read.'));
  };
  let buf = '';
  let skipping = false;
  io.stdout.setEncoding('utf8');
  io.stdout.on('data', (d: string) => {
    if (skipping) {
      const e = d.indexOf('\n');
      if (e < 0) return;
      d = d.slice(e + 1);
      skipping = false;
    }
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.length > maxLine) { tooLong(line); continue; }
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      if (typeof m?.method === 'string') {
        // A server request or notification is never an answer.
        if (m.id !== undefined) write(m.method === 'ping' ? { jsonrpc: '2.0', id: m.id, result: {} } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
        continue;
      }
      const p = typeof m?.id === 'number' ? pending.get(m.id) : undefined;
      if (!p) continue;
      pending.delete(m.id);
      if (m.error) p.no(new ToolError(String(m.error.message ?? w.refused).split('\n')[0].slice(0, 200)));
      else p.ok(m.result);
    }
    if (buf.length > maxLine) { tooLong(buf); buf = ''; skipping = true; }
  });
  const rpc = (method: string, params: unknown, sig: AbortSignal, cancel = true): Promise<any> => new Promise((ok, no) => {
    if (over) return no(stopError());
    if (sig.aborted) return no(sig.reason instanceof Error ? sig.reason : new Error('Cancelled.'));
    const id = ++next;
    const onAbort = () => {
      if (!pending.delete(id)) return;
      if (cancel) write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'cancelled' } });
      no(sig.reason instanceof Error ? sig.reason : new Error('Cancelled.'));
    };
    pending.set(id, { ok: (v) => { sig.removeEventListener('abort', onAbort); ok(v); }, no: (e) => { sig.removeEventListener('abort', onAbort); no(e); } });
    sig.addEventListener('abort', onAbort, { once: true });
    write({ jsonrpc: '2.0', id, method, params });
  });
  return (async () => {
    // The MCP spec: a client must not cancel `initialize`.
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'reins', version: '0.1.0' } }, signal, false);
    write({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const tools: Tool[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    let pages = 0;
    do {
      const page = await rpc('tools/list', cursor ? { cursor } : {}, signal);
      // A broken entry (null, no name) is left out: it must not take the good tools with it.
      if (Array.isArray(page?.tools)) for (const t of page.tools) if (typeof t?.name === 'string') tools.push(t as Tool);
      cursor = typeof page?.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined;
      if (!cursor) break;
      // A server that never ends its list would fill the memory.
      if (seen.has(cursor)) throw new ToolError('The server\'s tool list does not end: it gave the same next page twice.');
      if (++pages >= MAX_PAGES) throw new ToolError(`The server's tool list does not end: it has more than ${MAX_PAGES} pages.`);
      seen.add(cursor);
    } while (cursor);
    return {
      tools,
      serverVersion: String(init?.serverInfo?.version ?? ''),
      get stderrTail() { return tail; },
      call: (name, input, sig) => rpc('tools/call', { name, arguments: input }, sig ?? signal) as Promise<Answer>,
      close: () => { try { io.stdin.end(); } catch { /* already closed */ } },
      exited,
    };
  })();
}
